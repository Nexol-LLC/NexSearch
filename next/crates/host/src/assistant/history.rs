use super::{Conversation, context, provider, work::Subject};
use crate::{
    RequestContext, db,
    error::{ApiError, Result},
};
use serde_json::{Value, json};
use uuid::Uuid;

const PAGE: usize = 30;

pub(super) async fn list(c: &RequestContext<'_>) -> Result<Value> {
    let offset = c
        .query
        .get("offset")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or_default()
        .max(0);
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    // Older clients persisted only the most recent unfinished interaction.
    // Keep that draft available once when a user starts using chat history.
    if offset == 0 {
        sqlx::query(
            "INSERT INTO assistant_chats(employee_id,id,title,state,updated_at)
         SELECT employee_id,(state->>'turn')::uuid,'Диалог с уточнением',state,updated_at
         FROM assistant_conversations
         WHERE employee_id=$1 AND updated_at>now()-interval '1 day'
           AND state#>>'{receipt,state}'='question' AND state->>'turn' IS NOT NULL
           AND NOT EXISTS(SELECT 1 FROM assistant_chats WHERE employee_id=$1)
         ON CONFLICT DO NOTHING",
        )
        .bind(c.actor.id)
        .execute(&mut *tx)
        .await?;
    }
    let mut chats = sqlx::query_scalar::<_, Value>(
        "SELECT jsonb_build_object('id',id,'title',title,'updated_at',updated_at)
       FROM assistant_chats WHERE employee_id=$1 AND deleted_at IS NULL
       ORDER BY updated_at DESC,id DESC LIMIT $2 OFFSET $3",
    )
    .bind(c.actor.id)
    .bind((PAGE + 1) as i64)
    .bind(offset)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let more = chats.len() > PAGE;
    chats.truncate(PAGE);
    Ok(json!({"enabled":provider::enabled(),"chats":chats,"has_more":more}))
}

pub(super) async fn state(c: &RequestContext<'_>, id: Uuid) -> Result<Option<Conversation>> {
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let row = sqlx::query_as::<_, (sqlx::types::Json<Conversation>, bool)>(
        "SELECT state,deleted_at IS NOT NULL FROM assistant_chats WHERE employee_id=$1 AND id=$2",
    )
    .bind(c.actor.id)
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    match row {
        Some((_, true)) => Err(ApiError::missing()),
        Some((data, false)) => Ok(Some(data.0)),
        None => Ok(None),
    }
}

pub(super) async fn read(c: &RequestContext<'_>, id: Uuid) -> Result<Value> {
    let before = c.query.get("before").and_then(|v| v.parse::<i64>().ok());
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let (title, state) = sqlx::query_as::<_, (String, sqlx::types::Json<Conversation>)>(
        "SELECT title,state FROM assistant_chats WHERE employee_id=$1 AND id=$2 AND deleted_at IS NULL",
    )
    .bind(c.actor.id)
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    let mut rows = sqlx::query_as::<_, (i64, Option<String>, Value)>(
        "SELECT position,message,answer FROM assistant_chat_turns
         WHERE employee_id=$1 AND chat_id=$2 AND ($3::bigint IS NULL OR position<$3)
         ORDER BY position DESC LIMIT $4",
    )
    .bind(c.actor.id)
    .bind(id)
    .bind(before)
    .bind((PAGE + 1) as i64)
    .fetch_all(&mut *tx)
    .await?;
    let more = rows.len() > PAGE;
    rows.truncate(PAGE);
    let cursor = rows.last().and_then(|row| more.then_some(row.0));
    let mut log = Vec::with_capacity(rows.len() * 2);
    for (_, message, answer) in rows.into_iter().rev() {
        if let Some(message) = message {
            log.push(json!({"mine":true,"text":message}));
        }
        log.push(visible(c, &mut tx, answer).await?);
    }
    let question = match state.0.receipt.filter(|v| v["state"] == "question") {
        Some(value) => {
            let value = visible(c, &mut tx, value).await?;
            (value["state"] == "question").then_some(value)
        }
        None => None,
    };
    tx.commit().await?;
    Ok(
        json!({"id":id,"title":title,"turn":state.0.turn,"question":question,"log":log,"before":cursor}),
    )
}

pub(super) async fn delete(c: &RequestContext<'_>, id: Uuid) -> Result<()> {
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let updated = sqlx::query(
        "UPDATE assistant_chats SET deleted_at=now(),title='',state='{}'
         WHERE employee_id=$1 AND id=$2 AND deleted_at IS NULL",
    )
    .bind(c.actor.id)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::missing());
    }
    sqlx::query("DELETE FROM assistant_chat_turns WHERE employee_id=$1 AND chat_id=$2")
        .bind(c.actor.id)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM assistant_conversations WHERE employee_id=$1 AND state->>'turn'=$2")
        .bind(c.actor.id)
        .bind(id.to_string())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

pub(super) async fn append(
    c: &RequestContext<'_>,
    id: Uuid,
    turn: Uuid,
    message: Option<&str>,
    title: &str,
    answer: &Value,
    state: Option<&Conversation>,
) -> Result<()> {
    if id.get_version_num() != 4 || turn.get_version_num() != 4 {
        return Err(ApiError::invalid("Проверьте идентификатор диалога."));
    }
    let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
    let title = if title.is_empty() {
        "Новый чат"
    } else {
        &title
    };
    let title = title.chars().take(75).collect::<String>();
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    sqlx::query(
        "INSERT INTO assistant_chats(employee_id,id,title) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
    )
    .bind(c.actor.id)
    .bind(id)
    .bind(title)
    .execute(&mut *tx)
    .await?;
    // A delayed source result must not restore a deleted conversation.
    sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM assistant_chats WHERE employee_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE",
    )
    .bind(c.actor.id)
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    let inserted = sqlx::query(
        "INSERT INTO assistant_chat_turns(employee_id,chat_id,id,message,answer)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
    )
    .bind(c.actor.id)
    .bind(id)
    .bind(turn)
    .bind(message)
    .bind(answer)
    .execute(&mut *tx)
    .await?;
    if inserted.rows_affected() != 0 {
        sqlx::query("UPDATE assistant_chats SET updated_at=now(),state=coalesce($3,state) WHERE employee_id=$1 AND id=$2")
            .bind(c.actor.id).bind(id).bind(state.map(sqlx::types::Json))
            .execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(())
}

pub(super) async fn receipt(
    c: &RequestContext<'_>,
    chat: Uuid,
    turn: Uuid,
) -> Result<Option<Value>> {
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let row: Option<Value> = sqlx::query_scalar(
        "SELECT answer FROM assistant_chat_turns WHERE employee_id=$1 AND chat_id=$2 AND id=$3",
    )
    .bind(c.actor.id)
    .bind(chat)
    .bind(turn)
    .fetch_optional(&mut *tx)
    .await?;
    let row = match row {
        Some(row) => Some(visible(c, &mut tx, row).await?),
        None => None,
    };
    tx.commit().await?;
    Ok(row)
}

pub(super) async fn entry(
    c: &RequestContext<'_>,
    chat: Uuid,
    turn: Uuid,
) -> Result<(String, Value)> {
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let (message,answer)=sqlx::query_as::<_,(Option<String>,Value)>(
        "SELECT message,answer FROM assistant_chat_turns WHERE employee_id=$1 AND chat_id=$2 AND id=$3")
        .bind(c.actor.id).bind(chat).bind(turn).fetch_one(&mut *tx).await?;
    let answer = visible(c, &mut tx, answer).await?;
    tx.commit().await?;
    Ok((message.unwrap_or_default(), answer))
}

pub(super) async fn transport_dialogue(c: &RequestContext<'_>, chat: Uuid) -> Result<Vec<Value>> {
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let mut turns = sqlx::query_scalar(
        "SELECT jsonb_strip_nulls(jsonb_build_object('message',left(message,600),
                    'reply',left(answer->>'text',420),'question',answer->>'follow_up'))
         FROM assistant_chat_turns
         WHERE employee_id=$1 AND chat_id=$2
           AND answer->>'state' IN ('transport','transport-review','transport-dialogue')
         ORDER BY position DESC LIMIT 5",
    )
    .bind(c.actor.id)
    .bind(chat)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    turns.reverse();
    Ok(turns)
}

pub(super) async fn work_dialogue(
    c: &RequestContext<'_>,
    chat: Uuid,
) -> Result<(Vec<Value>, Option<Subject>)> {
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let turns = sqlx::query_as::<_, (Option<String>, Value)>(
        "SELECT message,answer FROM assistant_chat_turns
         WHERE employee_id=$1 AND chat_id=$2 AND message IS NOT NULL ORDER BY position DESC LIMIT 6",
    )
    .bind(c.actor.id).bind(chat).fetch_all(&mut *tx).await?;
    let mut dialogue = Vec::new();
    let mut external = None;
    for (question, raw) in turns {
        let answer = visible(c, &mut tx, raw).await?;
        if external.is_none()
            && answer["state"] == "registry"
            && values(&answer["actions"]).any(|action| action["kind"] == "inn")
        {
            external = Subject::from_registry(&answer["company"]);
        }
        let contains_mail = matches!(answer["state"].as_str(), Some("summary" | "mail_summary"))
            || values(&answer["access_sources"]).any(|source| source["kind"] == "mail");
        if contains_mail && !provider::mail_context_allowed() {
            continue;
        }
        dialogue.push(json!({"сотрудник":question.unwrap_or_default().chars().take(500).collect::<String>(),
            "ответ":context::excerpt(&answer,"text",1000),"уточнение":context::excerpt(&answer,"question",350),
            "компания":answer["company"]["name"],"номер_рейса":answer["deal"]["number"]}));
    }
    tx.commit().await?;
    dialogue.reverse();
    Ok((dialogue, external))
}

pub(super) async fn check(c: &RequestContext<'_>, answer: Value) -> Result<Value> {
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let answer = visible(c, &mut tx, answer).await?;
    tx.commit().await?;
    Ok(answer)
}

pub(super) async fn transport_evidence(
    c: &RequestContext<'_>,
    chat: Uuid,
    turn: Uuid,
) -> Result<Value> {
    let (_, trip) = entry(c, chat, turn).await?;
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let review: Option<Value> = sqlx::query_scalar(
        "SELECT answer FROM assistant_chat_turns WHERE employee_id=$1 AND chat_id=$2
         AND answer->>'state'='transport-review' AND answer->>'source_turn'=$3
         ORDER BY position DESC LIMIT 1",
    )
    .bind(c.actor.id)
    .bind(chat)
    .bind(turn.to_string())
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    let review = review.unwrap_or_default();
    let budgets: Vec<_> = values(&review["market"]["orders"]["orders"])
        .map(|row| row["amount"].clone())
        .collect();
    Ok(json!({
        "vip":{"class":trip["params"],"state":trip["vip"]["state"],"amount":trip["vip"]["amount"],"date":trip["vip"]["date"]},
        "pecom":review["market"]["pecom"],"public_budgets":budgets,
        "compact":review["compact"],"sea_leg":review["shipping"]["note"],"vehicle_fit":trip["vehicle_fit"],
        "packing_vehicle":trip["example"]["vehicle_label"]
    }))
}

async fn visible(c: &RequestContext<'_>, tx: &mut db::Tx, answer: Value) -> Result<Value> {
    if matches!(
        answer["state"].as_str(),
        Some("deal_ready" | "deal_renamed")
    ) && !crate::deals::is_visible(tx, db::id(&answer["deal"], "id")?).await?
    {
        return Ok(
            json!({"state":"reply","text":"Этот рейс больше недоступен для вашей учётной записи."}),
        );
    }
    // Reapply access when restoring archives, including archived mail excerpts.
    // An old aggregate for a team can reflect records not visible to the viewer anymore.
    if answer["state"] == "overview" && answer["personal"] != true {
        return Ok(
            json!({"state":"reply","text":"В этом чате была сформирована командная сводка.",
            "prompts":[{"label":"Обновить сводку","text":"Покажи актуальную сводку по команде"}]}),
        );
    }
    let (mut companies, mut tasks, mut mail, mut deals) =
        (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let mut collect = |value: &Value, kind: &str| {
        if let Some(id) = value.as_str().and_then(|v| Uuid::parse_str(v).ok()) {
            match kind {
                "company" | "history" => companies.push(id),
                "task" => tasks.push(id),
                "mail" => mail.push(id),
                "deal" => deals.push(id),
                _ => {}
            }
        }
    };
    match answer["state"].as_str() {
        Some("summary" | "mail_summary") => {
            collect(&answer["company"]["id"], "company");
            for link in values(&answer["points"])
                .flat_map(|v| values(&v["sources"]))
                .chain(values(&answer["actions"]))
            {
                collect(&link["id"], link["kind"].as_str().unwrap_or_default());
            }
        }
        Some("work_reply") => {
            for link in values(&answer["access_sources"]) {
                collect(&link["id"], link["kind"].as_str().unwrap_or_default());
            }
        }
        Some("registry" | "client_saved") => collect(&answer["company"]["id"], "company"),
        Some("question") => {
            collect(&answer["company_id"], "company");
            for company in values(&answer["choices"]) {
                collect(&company["id"], "company");
            }
        }
        Some("created") => collect(&answer["task"]["id"], "task"),
        Some("overview") => {
            for company in values(&answer["clients"]) {
                collect(&company["id"], "company");
            }
            for task in values(&answer["tasks"]) {
                collect(&task["id"], "task");
            }
        }
        _ => {}
    }
    if companies.is_empty() && tasks.is_empty() && mail.is_empty() && deals.is_empty() {
        return Ok(answer);
    }
    let visible=sqlx::query_scalar::<_,bool>("SELECT
      NOT EXISTS(SELECT FROM unnest($1::uuid[]) x(id) WHERE NOT EXISTS(SELECT FROM employee_leads WHERE company_id=x.id)) AND
      NOT EXISTS(SELECT FROM unnest($2::uuid[]) x(id) WHERE NOT EXISTS(SELECT FROM followup_tasks WHERE id=x.id)) AND
      NOT EXISTS(SELECT FROM unnest($3::uuid[]) x(id) WHERE NOT EXISTS(SELECT FROM mail_messages m
        JOIN mail_accounts a ON a.id=m.account_id WHERE m.id=x.id AND m.employee_id=$4 AND a.enabled)) AND
      NOT EXISTS(SELECT FROM unnest($5::uuid[]) x(id) WHERE NOT EXISTS(SELECT FROM deals WHERE id=x.id))")
        .bind(&companies).bind(&tasks).bind(&mail).bind(c.actor.id).bind(&deals).fetch_one(&mut **tx).await?;
    if visible {
        Ok(answer)
    } else {
        Ok(
            json!({"state":"reply","turn":answer["turn"],"text":"Источники этого ответа больше не доступны для вашей учётной записи."}),
        )
    }
}

fn values(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}
