use super::Pending;
use crate::{RequestContext, db, error::Result, tasks};
use chrono::{DateTime, Datelike, FixedOffset, NaiveDate, NaiveTime, Utc};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::LazyLock;
use uuid::Uuid;

static CLOCK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b([01]?\d|2[0-3]):([0-5]\d)\b").unwrap());
static HOUR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:в|на|к)\s+([01]?\d|2[0-3])(?:\s+(утра|дня|вечера|ночи))?(?:\s+час\w*)?\b")
        .unwrap()
});
static DATE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(послезавтра|завтра|сегодня)\b|\b(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?(?:\s|$)")
        .unwrap()
});

#[derive(Default, Deserialize)]
pub(super) struct Fields {
    title: Option<String>,
    description: Option<String>,
    date: Option<NaiveDate>,
    time: Option<String>,
    date_evidence: Option<String>,
    time_evidence: Option<String>,
    assignee: Option<String>,
    assignee_evidence: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Draft {
    pub id: Uuid,
    pub company: Option<Uuid>,
    pub question: String,
    title: String,
    description: String,
    date: Option<NaiveDate>,
    time: Option<NaiveTime>,
    assignee: Option<String>,
}

fn moscow_now() -> DateTime<FixedOffset> {
    Utc::now().with_timezone(&FixedOffset::east_opt(3 * 3600).expect("Moscow offset"))
}

fn date(text: &str, today: NaiveDate) -> Option<NaiveDate> {
    if let Ok(iso) = NaiveDate::parse_from_str(text.trim(), "%Y-%m-%d") {
        return Some(iso);
    }
    let parts = DATE.captures_iter(text).last()?;
    if let Some(word) = parts.get(1) {
        return match word.as_str().to_lowercase().as_str() {
            "сегодня" => Some(today),
            "завтра" => today.succ_opt(),
            "послезавтра" => today.succ_opt()?.succ_opt(),
            _ => None,
        };
    }
    let year = parts
        .get(4)
        .and_then(|v| v.as_str().parse().ok())
        .unwrap_or(today.year());
    NaiveDate::from_ymd_opt(year, parts[3].parse().ok()?, parts[2].parse().ok()?)
}

fn time(text: &str, short_answer: bool) -> Option<NaiveTime> {
    if let Some(parts) = CLOCK.captures_iter(text).last() {
        return NaiveTime::from_hms_opt(parts[1].parse().ok()?, parts[2].parse().ok()?, 0);
    }
    let lower = text.to_lowercase();
    let text = lower.trim().trim_end_matches(['.', '!']);
    if short_answer && let Ok(hour) = text.parse() {
        return NaiveTime::from_hms_opt(hour, 0, 0);
    }
    HOUR.captures_iter(text)
        .filter_map(|parts| {
            let mut hour: u32 = parts[1].parse().ok()?;
            let part = parts.get(2).map(|m| m.as_str());
            if part.is_none() && !short_answer && !parts[0].contains("час") {
                return None;
            }
            if matches!(part, Some("дня" | "вечера")) && hour < 12 {
                hour += 12
            }
            if matches!(part, Some("утра" | "ночи")) && hour == 12 {
                hour = 0
            }
            NaiveTime::from_hms_opt(hour, 0, 0)
        })
        .last()
}

fn evidence<'a>(value: Option<&'a str>, message: &str) -> Option<&'a str> {
    value.map(str::trim).filter(|value| {
        !value.is_empty()
            && value.chars().count() <= 120
            && message.to_lowercase().contains(&value.to_lowercase())
    })
}

impl Draft {
    pub fn new(id: Uuid, company: Option<Uuid>, fields: Fields, message: &str) -> Self {
        let (date, time) = fields.schedule(message);
        let assignee = fields.grounded_assignee(message).and_then(target);
        Self {
            id,
            company,
            question: String::new(),
            title: fields
                .title
                .unwrap_or_default()
                .trim()
                .chars()
                .take(300)
                .collect(),
            description: fields
                .description
                .unwrap_or_default()
                .chars()
                .take(1600)
                .collect(),
            date,
            time,
            assignee,
        }
    }

    pub fn answer(&mut self, fields: Fields, message: &str) {
        let (date, time) = fields.schedule(message);
        self.date = date.or(self.date);
        self.time = time.or(self.time);
        if self.question == "title"
            && let Some(title) = fields.title.as_deref()
        {
            self.title = title.trim().chars().take(300).collect();
        }
        if self.question == "assignee"
            && let Some(name) = fields.grounded_assignee(message)
        {
            self.assignee = target(name);
        }
    }
}

fn target(name: &str) -> Option<String> {
    let name = name.trim();
    (!name.is_empty() && !matches!(name.to_lowercase().as_str(), "мне" | "я" | "себе" | "self"))
        .then(|| name.chars().take(150).collect())
}

impl Fields {
    fn grounded_assignee(&self, message: &str) -> Option<&str> {
        evidence(self.assignee_evidence.as_deref(), message).and(self.assignee.as_deref())
    }

    fn schedule(&self, message: &str) -> (Option<NaiveDate>, Option<NaiveTime>) {
        let today = moscow_now().date_naive();
        let date = evidence(self.date_evidence.as_deref(), message)
            .and_then(|hint| date(hint, today).or(self.date));
        let time = evidence(self.time_evidence.as_deref(), message).and_then(|hint| {
            time(hint, true)
                .or_else(|| NaiveTime::parse_from_str(self.time.as_deref()?, "%H:%M").ok())
        });
        (date, time)
    }
}

pub(super) async fn finish(
    c: &RequestContext<'_>,
    mut draft: Draft,
) -> Result<(Value, Option<Pending>)> {
    if draft.title.is_empty() {
        return Ok(ask(draft, "title", "Что нужно сделать?"));
    }
    let (day, time) = match (draft.date, draft.time) {
        (Some(day), Some(time)) => (day, time),
        (None, None) => {
            return Ok(ask(
                draft,
                "deadline",
                "На какой день и время поставить задачу?",
            ));
        }
        (None, Some(_)) => return Ok(ask(draft, "date", "На какой день поставить задачу?")),
        (Some(_), None) => return Ok(ask(draft, "time", "На какое время поставить задачу?")),
    };
    let now = moscow_now();
    let due = day
        .and_time(time)
        .and_local_timezone(*now.offset())
        .single()
        .expect("fixed offset");
    if due <= now {
        draft.date = None;
        draft.time = None;
        return Ok(ask(
            draft,
            "deadline",
            "Этот срок уже прошёл. Укажите новый день и время.",
        ));
    }
    let target = if let Some(name) = &draft.assignee {
        let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
        let ids: Vec<Uuid> = sqlx::query_scalar(
            "SELECT id FROM employees WHERE active AND approved AND nexsearch_can_assign(id)
             AND (lower(first_name)=lower($1) OR lower(first_name||' '||last_name)=lower($1)
             OR lower(last_name||' '||first_name)=lower($1)) LIMIT 2",
        )
        .bind(name.trim())
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        match ids.as_slice() {
            [id] => *id,
            _ => {
                return Ok(ask(
                    draft,
                    "assignee",
                    "Укажите имя и фамилию доступного исполнителя или напишите «мне».",
                ));
            }
        }
    } else {
        c.actor.id
    };
    let body = json!({"title":draft.title,"description":draft.description,"due_at":due.to_rfc3339(),
        "company_id":draft.company,"employee_id":target});
    let task = tasks::save(c, &body, None, Some(draft.id)).await?;
    Ok((json!({"state":"created","task":task}), None))
}

fn ask(mut draft: Draft, field: &str, text: &str) -> (Value, Option<Pending>) {
    draft.question = field.into();
    let answer =
        json!({"state":"question","field":field,"question":text,"company_id":draft.company});
    (answer, Some(Pending::Task(draft)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_time_is_grounded_in_user_answer() {
        assert_eq!(time("на 10 утра", true), NaiveTime::from_hms_opt(10, 0, 0));
        assert_eq!(time("в 7 вечера", true), NaiveTime::from_hms_opt(19, 0, 0));
        assert_eq!(time("После обеда", true), None);
        assert_eq!(time("позвонить в 2 компании", false), None);
    }

    #[test]
    fn accepts_normalized_spoken_time_only_with_evidence_in_message() {
        let fields: Fields = serde_json::from_value(json!({
            "time":"09:00",
            "time_evidence":"к девяти утра",
        }))
        .unwrap();
        assert_eq!(
            fields.schedule("Давай к девяти утра").1,
            NaiveTime::from_hms_opt(9, 0, 0)
        );
        assert_eq!(fields.schedule("Время уточним потом").1, None);
    }
}
