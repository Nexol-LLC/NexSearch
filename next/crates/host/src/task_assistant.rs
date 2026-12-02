use crate::{
    RequestContext, db,
    error::{ApiError, Result},
    tasks,
};
use axum::http::StatusCode;
use chrono::{DateTime, Duration as CalendarDuration, FixedOffset, NaiveDate, NaiveTime, Utc};
use regex::Regex;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    sync::{LazyLock, OnceLock},
    time::Duration,
};
use tokio::sync::Semaphore;
use uuid::Uuid;

static SLOT: Semaphore = Semaphore::const_new(1);
static HTTP: OnceLock<reqwest::Client> = OnceLock::new();
static DATE_HINT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"(?i)сегодня|завтра|послезавтра|понедельник|вторник|сред[ауые]|четверг|пятниц|суббот|воскресень|январ|феврал|март|апрел|ма[йяе]|июн|июл|август|сентябр|октябр|ноябр|декабр|\d{1,4}[.\-/]\d{1,2}|\d{1,2}\s+числ|через\s+.+(?:минут|час|дн|недел)",
).expect("date expression")
});
static TIME_HINT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"(?i)\b\d{1,2}:[0-5]\d\b|\b(?:в|к|до)\s+(?:[01]?\d|2[0-3])\b(?:[^.\d]|$)|\b\d{1,2}\s+час|полдень|полночь|через\s+.+(?:минут|час)",
).expect("time expression")
});
static CLOCK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(\d{1,2}):([0-5]\d)\b").expect("clock"));

#[derive(Deserialize)]
struct Conversation {
    request_id: Uuid,
    messages: Vec<String>,
}

#[derive(Deserialize)]
struct Interpretation {
    intent: String,
    title: Option<String>,
    date: Option<String>,
    time: Option<String>,
    date_evidence: Option<String>,
    time_evidence: Option<String>,
    description: Option<String>,
    assignee: Option<String>,
    assignee_evidence: Option<String>,
}

fn unavailable(message: &str) -> ApiError {
    ApiError(StatusCode::SERVICE_UNAVAILABLE, message.into())
}

fn question(message: &str, field: &str) -> Value {
    json!({"state":"question","question":message,"field":field})
}

pub async fn run(c: &RequestContext<'_>) -> Result<Value> {
    if std::env::var("NEXSEARCH_TASK_ASSISTANT").as_deref() != Ok("1") {
        return Err(unavailable("Ассистент ещё не подключён к модели на хосте."));
    }
    let input: Conversation = serde_json::from_value(c.body.clone())
        .map_err(|_| ApiError::invalid("Проверьте запрос ассистенту."))?;
    if input.request_id.get_version_num() != 4
        || input.messages.is_empty()
        || input.messages.len() > 8
        || input
            .messages
            .iter()
            .any(|s| s.trim().is_empty() || s.chars().count() > 1200)
        || input
            .messages
            .iter()
            .map(|s| s.chars().count())
            .sum::<usize>()
            > 4800
    {
        return Err(ApiError::invalid(
            "Запрос ассистенту слишком длинный или пустой.",
        ));
    }
    let mut check = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let previous: Option<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(t) FROM followup_tasks t WHERE id=$1 AND assigned_by=$2",
    )
    .bind(input.request_id)
    .bind(c.actor.id)
    .fetch_optional(&mut *check)
    .await?;
    check.commit().await?;
    if let Some(task) = previous {
        return Ok(json!({"state":"created","task":task}));
    }
    let _permit = SLOT.try_acquire().map_err(|_| {
        ApiError::conflict("Ассистент занят другим запросом. Повторите через несколько секунд.")
    })?;
    let offset = FixedOffset::east_opt(3 * 3600).expect("Moscow offset");
    let now = Utc::now().with_timezone(&offset);
    let parsed = interpret(&input.messages, now).await?;
    if parsed.intent == "other" {
        return Ok(
            json!({"state":"reply","text":"Я помогаю создавать задачи. Напишите, что нужно сделать и к какому сроку."}),
        );
    }
    if parsed.intent != "create_task" {
        return Err(unavailable(
            "Ассистент не смог разобрать запрос. Попробуйте сформулировать его короче.",
        ));
    }
    let Some(title) = parsed
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Ok(question("Что нужно сделать?", "title"));
    };
    let date = grounded_date(&parsed, &input.messages, now.date_naive());
    let time = grounded_time(&parsed, &input.messages);
    let (date, time) = match (date, time) {
        (Some(date), Some(time)) => (date, time),
        (None, None) => {
            return Ok(question(
                "На какой день и время поставить задачу?",
                "deadline",
            ));
        }
        (None, Some(_)) => return Ok(question("На какой день поставить задачу?", "date")),
        (Some(_), None) => return Ok(question("На какое время поставить задачу?", "time")),
    };
    let due = date
        .and_time(time)
        .and_local_timezone(offset)
        .single()
        .ok_or_else(|| ApiError::invalid("Укажите действительную дату и время."))?;
    if due <= now {
        return Ok(question(
            "Этот срок уже прошёл. На какой день и время поставить задачу?",
            "deadline",
        ));
    }
    let assignee = parsed
        .assignee
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty());
    let target = if let Some(name) = assignee {
        if from_messages(parsed.assignee_evidence.as_deref(), &input.messages).is_none() {
            return Ok(question(
                "Кому назначить задачу? Напишите имя и фамилию или «мне».",
                "assignee",
            ));
        }
        let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
        let candidates: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM employees WHERE active AND approved AND nexsearch_can_assign(id) AND (lower(first_name)=lower($1) OR lower(first_name||' '||last_name)=lower($1) OR lower(last_name||' '||first_name)=lower($1)) LIMIT 2")
            .bind(name).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        match candidates.as_slice() {
            [employee] => *employee,
            _ => {
                return Ok(question(
                    "Кому назначить задачу? Напишите имя и фамилию или «мне».",
                    "assignee",
                ));
            }
        }
    } else {
        c.actor.id
    };
    let body = json!({"title":title,"description":parsed.description.unwrap_or_default(),"due_at":due.to_rfc3339(),"employee_id":target});
    let task = tasks::save(c, &body, None, Some(input.request_id)).await?;
    Ok(json!({"state":"created","task":task}))
}

fn from_messages<'a>(hint: Option<&'a str>, messages: &[String]) -> Option<&'a str> {
    let hint = hint?.trim();
    if hint.is_empty() || hint.chars().count() > 120 {
        return None;
    }
    let lower = hint.to_lowercase();
    messages
        .iter()
        .any(|line| line.to_lowercase().contains(&lower))
        .then_some(hint)
}

fn grounded_date(
    parsed: &Interpretation,
    messages: &[String],
    today: NaiveDate,
) -> Option<NaiveDate> {
    let evidence = from_messages(parsed.date_evidence.as_deref(), messages)?;
    if !DATE_HINT.is_match(evidence) {
        return None;
    }
    match evidence.to_lowercase().as_str() {
        "сегодня" => Some(today),
        "завтра" => today.checked_add_signed(CalendarDuration::days(1)),
        "послезавтра" => today.checked_add_signed(CalendarDuration::days(2)),
        _ => NaiveDate::parse_from_str(parsed.date.as_deref()?, "%Y-%m-%d").ok(),
    }
}

fn grounded_time(parsed: &Interpretation, messages: &[String]) -> Option<NaiveTime> {
    let evidence = from_messages(parsed.time_evidence.as_deref(), messages)?;
    if let Some(parts) = CLOCK.captures(evidence) {
        return NaiveTime::from_hms_opt(parts[1].parse().ok()?, parts[2].parse().ok()?, 0);
    }
    if messages.last().is_some_and(|line| line.trim() == evidence)
        && let Ok(hour) = evidence.parse::<u32>()
    {
        return NaiveTime::from_hms_opt(hour, 0, 0);
    }
    if !TIME_HINT.is_match(evidence) {
        return None;
    }
    NaiveTime::parse_from_str(parsed.time.as_deref()?, "%H:%M").ok()
}

async fn interpret(messages: &[String], now: DateTime<FixedOffset>) -> Result<Interpretation> {
    let client = if let Some(client) = HTTP.get() {
        client
    } else {
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(2))
            .timeout(Duration::from_secs(25))
            .build()
            .map_err(|_| unavailable("Не удалось подключить локального ассистента."))?;
        HTTP.get_or_init(|| client)
    };
    let system = format!(
        "Сегодня {} ({}), сейчас {} МСК. Ты преобразуешь сообщения одного сотрудника в одну задачу NexSearch. Последнее сообщение может уточнять предыдущие. Верни только JSON: {{\"intent\":\"create_task\" или \"other\",\"title\":строка или null,\"description\":строка или null,\"date\":\"YYYY-MM-DD\" или null,\"time\":\"HH:MM\" или null,\"date_evidence\":строка или null,\"time_evidence\":строка или null,\"assignee\":строка или null}}. Не угадывай день и время: если в сообщениях не указан день или время, поставь null. В evidence процитируй дословно короткий фрагмент сообщения с датой или временем, например «завтра» и «16:30». Если пользователь написал относительный срок «через 20 минут», рассчитай день и время МСК и процитируй фразу в обоих полях. Имя и фамилию другого исполнителя возвращай в именительном падеже и отдельно добавь assignee_evidence с дословной фразой о назначении. Человек, которому надо позвонить, сам по себе не исполнитель. Для «я», «мне» или отсутствия имени верни assignee: null. Если пользователь просит операцию кроме создания задачи или напоминания, верни other. Не добавляй детали от себя.",
        now.format("%Y-%m-%d"),
        now.format("%A"),
        now.format("%H:%M")
    );
    let prompt = json!({"model":"strata","temperature":0,"max_tokens":400,"stream":false,"chat_template_kwargs":{"enable_thinking":false},"messages":[{"role":"system","content":system},{"role":"user","content":serde_json::to_string(messages).unwrap_or_default()}]});
    let response: Value = client
        .post("http://127.0.0.1:8080/v1/chat/completions")
        .json(&prompt)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| unavailable("Локальная модель не ответила. Проверьте, что Strata запущена."))?
        .json()
        .await
        .map_err(|_| unavailable("Локальная модель вернула неполный ответ."))?;
    let text = response["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or_default()
        .trim();
    let json = text
        .strip_prefix("```json")
        .or_else(|| text.strip_prefix("```"))
        .and_then(|s| s.trim().strip_suffix("```"))
        .unwrap_or(text)
        .trim();
    serde_json::from_str(json).map_err(|_| unavailable("Ассистент не смог разобрать запрос. Попробуйте написать задачу и срок одним сообщением."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_evidence_cannot_create_a_made_up_time() {
        let mut parsed: Interpretation = serde_json::from_value(json!({"intent":"create_task","date":"2026-11-20","time":"15:00","date_evidence":"завтра","time_evidence":"15:00"})).unwrap();
        let today = NaiveDate::from_ymd_opt(2026, 11, 19).unwrap();
        let mut messages = vec!["Завтра позвонить клиенту".into()];
        assert_eq!(grounded_date(&parsed, &messages, today), today.succ_opt());
        assert_eq!(grounded_time(&parsed, &messages), None);
        messages.push("В 16:30".into());
        parsed.time_evidence = Some("16:30".into());
        assert_eq!(
            grounded_time(&parsed, &messages),
            NaiveTime::from_hms_opt(16, 30, 0)
        );
    }
}
