//! Personal immutable snapshots in the existing JSONB column; no schema reset.
use crate::{
    RequestContext,
    crm::path_id,
    db,
    error::{ApiError, Result},
    json_response,
};
use axum::response::Response;
use serde_json::{Value, json};
use uuid::Uuid;
const META: &str = "__nexsearch_plan";
fn describe(mut row: Value, full: bool) -> Value {
    let meta = row["project"][META].clone();
    row["series_id"] = meta["series_id"]
        .as_str()
        .and_then(|s| Uuid::parse_str(s).ok())
        .map(|v| json!(v))
        .unwrap_or_else(|| row["id"].clone());
    row["version_number"] = json!(
        meta["version"]
            .as_u64()
            .filter(|v| *v > 0 && *v < 1_000_000)
            .unwrap_or(1)
    );
    if full {
        if let Some(project) = row["project"].as_object_mut() {
            project.remove(META);
        }
    } else {
        row["vehicles"] = json!(
            row["project"]["trucks"]
                .as_array()
                .map(|v| v
                    .iter()
                    .map(|t| t["vehicle"]["name"].clone())
                    .collect::<Vec<_>>())
                .unwrap_or_default()
        );
        row["cargo_names"] = json!(
            row["project"]["cargo"]
                .as_array()
                .map(|v| v.iter().map(|t| t["name"].clone()).collect::<Vec<_>>())
                .unwrap_or_default()
        );
        row.as_object_mut().unwrap().remove("project");
    }
    row
}
pub async fn route(c: &RequestContext<'_>) -> Result<Option<Response>> {
    if c.parts.get(1) != Some(&"plans") {
        return Ok(None);
    }
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let value = match (c.method, c.parts.as_slice()) {
        ("GET", ["api", "plans"]) => {
            let rows:Vec<Value>=sqlx::query_scalar("SELECT to_jsonb(p) FROM loading_plans p WHERE employee_id=$1 ORDER BY updated_at DESC,id").bind(c.actor.id).fetch_all(&mut *tx).await?;
            json!({"plans":rows.into_iter().map(|r|describe(r,false)).collect::<Vec<_>>()})
        }
        ("GET", ["api", "plans", id]) => {
            let row: Value = sqlx::query_scalar(
                "SELECT to_jsonb(p) FROM loading_plans p WHERE p.id=$1 AND (p.employee_id=$2 OR EXISTS(SELECT 1 FROM shipment_orders o WHERE o.loading_plan_id=p.id))",
            )
            .bind(path_id(id)?)
            .bind(c.actor.id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(ApiError::missing)?;
            describe(row, true)
        }
        ("DELETE", ["api", "plans", id]) => {
            // Retired order screens may still reference an old plan. Never
            // delete another employee's record or their linked order.
            let row: Value = sqlx::query_scalar(
                "SELECT to_jsonb(p) FROM loading_plans p WHERE id=$1 AND employee_id=$2 FOR UPDATE",
            )
            .bind(path_id(id)?)
            .bind(c.actor.id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(ApiError::missing)?;
            if row["revision"].as_i64() != Some(i64::from(db::revision(&c.body)?)) {
                return Err(ApiError::conflict("Версия изменена. Обновите список."));
            }
            sqlx::query("UPDATE shipment_orders SET loading_plan_id=NULL,revision=revision+1 WHERE loading_plan_id=$1 AND employee_id=$2").bind(path_id(id)?).bind(c.actor.id).execute(&mut *tx).await?;
            sqlx::query("DELETE FROM loading_plans WHERE id=$1 AND employee_id=$2")
                .bind(path_id(id)?)
                .bind(c.actor.id)
                .execute(&mut *tx)
                .await?;
            db::audit(
                &mut tx,
                c.actor.id,
                "plan.delete",
                id,
                json!({"name":row["name"]}),
                c.ip,
            )
            .await?;
            json!({"deleted":true,"id":id})
        }
        ("POST", ["api", "plans"]) | ("PUT", ["api", "plans", _]) => {
            let name = db::text(&c.body, "name", 200, true)?;
            let mut project = c.body["project"].clone();
            if !project.is_object() {
                return Err(ApiError::invalid("Проверьте схему погрузки"));
            }
            let id = Uuid::new_v4();
            let base = if c.method == "PUT" {
                Some(path_id(c.parts[2])?)
            } else {
                c.body["base_id"].as_str().map(path_id).transpose()?
            };
            let (series, mut version) = if let Some(base) = base {
                let old:Value=sqlx::query_scalar("SELECT to_jsonb(p) FROM loading_plans p WHERE id=$1 AND employee_id=$2 FOR UPDATE").bind(base).bind(c.actor.id).fetch_optional(&mut *tx).await?.ok_or_else(ApiError::missing)?;
                if old["revision"].as_i64() != Some(i64::from(db::revision(&c.body)?)) {
                    return Err(ApiError::conflict(
                        "Схема изменена. Откройте нужную версию заново.",
                    ));
                }
                let old = describe(old, true);
                sqlx::query("UPDATE loading_plans SET revision=revision+1 WHERE id=$1")
                    .bind(base)
                    .execute(&mut *tx)
                    .await?;
                (
                    path_id(old["series_id"].as_str().unwrap())?,
                    old["version_number"].as_u64().unwrap_or(1) + 1,
                )
            } else {
                (id, 1)
            };
            sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,73142021))")
                .bind(format!("{}:{series}", c.actor.id))
                .execute(&mut *tx)
                .await?;
            let latest:Option<Value>=sqlx::query_scalar("SELECT details FROM audit_events WHERE employee_id=$1 AND kind='plan.version' AND details->>'series_id'=$2 ORDER BY id DESC LIMIT 1").bind(c.actor.id).bind(series.to_string()).fetch_optional(&mut *tx).await?;
            if let Some(latest) = latest {
                version = version.max(latest["version"].as_u64().unwrap_or(0) + 1)
            }
            project[META] = json!({"series_id":series,"version":version});
            let row:Value=sqlx::query_scalar("INSERT INTO loading_plans(id,employee_id,name,project) VALUES($1,$2,$3,$4) RETURNING to_jsonb(loading_plans)").bind(id).bind(c.actor.id).bind(&name).bind(project).fetch_one(&mut *tx).await?;
            db::audit(
                &mut tx,
                c.actor.id,
                "plan.version",
                &id.to_string(),
                json!({"name":name,"series_id":series,"version":version}),
                c.ip,
            )
            .await?;
            describe(row, true)
        }
        _ => return Ok(None),
    };
    tx.commit().await?;
    Ok(Some(json_response(value)))
}
