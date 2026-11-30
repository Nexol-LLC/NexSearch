use super::{audit, create, lock, transaction};
use crate::{
    RequestContext, db,
    error::{ApiError, Result},
    json_response,
};
use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};
use uuid::Uuid;

pub(crate) async fn assistant_deal(
    c: &RequestContext<'_>,
    id: Uuid,
    company: Uuid,
    title: &str,
) -> Result<Value> {
    let deal = create(c, id, company, title).await?;
    Ok(
        json!({"state":"deal_ready","deal":deal,"text":"Какие документы есть для рейса? Перетащите их сюда и отправьте ассистенту."}),
    )
}

pub(crate) async fn rename(c: &RequestContext<'_>, id: Uuid, title: &str) -> Result<Value> {
    let mut tx = transaction(c).await?;
    let row:Value=sqlx::query_scalar("UPDATE deals SET title=$2,updated_at=now(),revision=revision+1
        WHERE id=$1 RETURNING jsonb_build_object('id',id,'number',number,'title',title,'revision',revision)")
        .bind(id).bind(title).fetch_one(&mut *tx).await?;
    audit(c, &mut tx, "deal.rename", id).await?;
    tx.commit().await?;
    Ok(row)
}

pub(crate) async fn deal_by_number(c: &RequestContext<'_>, number: i64) -> Result<Uuid> {
    let mut tx = transaction(c).await?;
    let id = sqlx::query_scalar("SELECT id FROM deals WHERE number=$1")
        .bind(number)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(id)
}

pub(crate) async fn is_visible(tx: &mut db::Tx, id: Uuid) -> Result<bool> {
    Ok(
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM deals WHERE id=$1)")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?,
    )
}

pub(super) async fn loading(c: &RequestContext<'_>, id: Uuid) -> Result<Value> {
    let mut tx = transaction(c).await?;
    let result: Value = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',d.id,'number',d.number,'title',d.title,
        'cargo',d.details->>'cargo','project',l.project,'revision',coalesce(l.revision,0))
        FROM deals d LEFT JOIN deal_loading l ON l.deal_id=d.id WHERE d.id=$1",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(result)
}

pub(super) async fn save_loading(c: &RequestContext<'_>, id: Uuid) -> Result<Value> {
    let revision = db::revision(&c.body)?;
    let project = &c.body["project"];
    if !matches!(project["version"].as_u64(), Some(1 | 2))
        || [("trucks", 50), ("cargo", 2000), ("boxes", 20000)]
            .into_iter()
            .any(|(key, limit)| {
                project[key]
                    .as_array()
                    .is_none_or(|values| values.len() > limit)
            })
    {
        return Err(ApiError::invalid("Проверьте формат схемы погрузки."));
    }
    let mut tx = transaction(c).await?;
    lock(&mut tx, id).await?;
    let current =
        sqlx::query_scalar::<_, i32>("SELECT revision FROM deal_loading WHERE deal_id=$1")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .unwrap_or(0);
    if current != revision {
        return Err(ApiError::conflict(
            "Схема рейса уже обновлена. Откройте её заново.",
        ));
    }
    let revision:i32=sqlx::query_scalar("INSERT INTO deal_loading(deal_id,project,employee_id) VALUES($1,$2,$3)
        ON CONFLICT(deal_id) DO UPDATE SET project=excluded.project,employee_id=excluded.employee_id,
        updated_at=now(),revision=deal_loading.revision+1 RETURNING revision")
        .bind(id).bind(project).bind(c.actor.id).fetch_one(&mut *tx).await?;
    audit(c, &mut tx, "deal.loading.save", id).await?;
    tx.commit().await?;
    Ok(json!({"revision":revision}))
}

pub(super) async fn mcp(c: &RequestContext<'_>) -> Result<Response> {
    let req = &c.body;
    let id = &req["id"];
    let version = "2025-11-25";
    let err = |code, text| {
        Ok(json_response(
            json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":text}}),
        ))
    };
    if req["jsonrpc"] != "2.0" || !req["method"].is_string() {
        return err(-32600, "Invalid Request");
    }
    let method = req["method"].as_str().unwrap_or_default();
    if id.is_null() {
        return if method.starts_with("notifications/") {
            Ok(StatusCode::ACCEPTED.into_response())
        } else {
            err(-32600, "Request ID is required")
        };
    }
    if !id.is_string() && !id.is_number() {
        return err(-32600, "Invalid Request ID");
    }
    let params = &req["params"];
    let result = match method {
        "initialize" => {
            json!({"protocolVersion":version,"capabilities":{"tools":{}},"serverInfo":{"name":"NexSearch","version":env!("CARGO_PKG_VERSION")}})
        }
        "ping" => json!({}),
        "tools/list" => json!({"tools":[{
            "name":"Deal","title":"Рейсы NexSearch","description":"Создать черновик рейса для клиента или переименовать доступный рейс.",
            "inputSchema":{"type":"object","required":["action"],"additionalProperties":false,"properties":{
                "action":{"enum":["create","rename"]},"company_id":{"type":"string","format":"uuid"},
                "request_id":{"type":"string","format":"uuid"},"deal_id":{"type":"string","format":"uuid"},
                "title":{"type":"string","maxLength":160}}}
        }]}),
        "tools/call" if params["name"] == "Deal" => {
            match execute_tool(c, &params["arguments"]).await {
                Ok(value) => {
                    json!({"content":[{"type":"text","text":value.to_string()}],"structuredContent":value})
                }
                Err(error) => json!({"content":[{"type":"text","text":error.1}],"isError":true}),
            }
        }
        "tools/call" => return err(-32602, "Unknown tool"),
        _ => return err(-32601, "Method not found"),
    };
    Ok(json_response(
        json!({"jsonrpc":"2.0","id":id,"result":result}),
    ))
}

async fn execute_tool(c: &RequestContext<'_>, args: &Value) -> Result<Value> {
    match args["action"].as_str() {
        Some("create") => {
            assistant_deal(
                c,
                db::id(args, "request_id")?,
                db::id(args, "company_id")?,
                &db::text(args, "title", 160, false)?,
            )
            .await
        }
        Some("rename") => {
            rename(
                c,
                db::id(args, "deal_id")?,
                &db::text(args, "title", 160, true)?,
            )
            .await
        }
        _ => Err(ApiError::invalid(
            "Выберите создание или переименование рейса.",
        )),
    }
}
