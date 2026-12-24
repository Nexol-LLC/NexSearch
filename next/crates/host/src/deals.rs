mod documents;
mod integration;
pub(crate) use integration::{assistant_deal, deal_by_number, is_visible, rename};

use crate::{
    RequestContext, business,
    crm::path_id,
    db,
    error::{ApiError, Result},
    json_response,
};
use axum::response::Response;
use chrono::{NaiveDate, NaiveTime};
use nexsearch_core::company::Inn;
use rust_decimal::Decimal;
use serde_json::{Value, json};
use uuid::Uuid;

const PAGE: i64 = 60;
const SELECT: &str =
    "SELECT to_jsonb(d) || jsonb_build_object('client',coalesce(d.details->>'fixed_client',co.name),'client_inn',coalesce(d.details->>'fixed_client_inn',co.inn),
    'owner',concat_ws(' ',e.first_name,e.last_name),'carrier',coalesce(d.details->>'fixed_carrier',ca.name),'carrier_inn',coalesce(d.details->>'fixed_carrier_inn',ca.inn),
    'carrier_phone',ca.phone,'carrier_email',ca.email)
    FROM deals d JOIN companies co ON co.id=d.company_id JOIN employees e ON e.id=d.employee_id
    LEFT JOIN carriers ca ON ca.id=d.carrier_id";

pub async fn route(c: &RequestContext<'_>) -> Result<Option<Response>> {
    let value = match (c.method, c.parts.as_slice()) {
        ("GET", ["api", "deals"]) => list(c).await?,
        ("GET", ["api", "deals", "clients"]) => clients(c).await?,
        ("GET", ["api", "deals", "map-config"]) => json!({
            "key":std::env::var("NEXSEARCH_YANDEX_MAPS_PUBLIC_KEY").ok().filter(|key|key.len()<=160)
        }),
        ("POST", ["api", "deals"]) => {
            create(
                c,
                db::id(&c.body, "id")?,
                db::id(&c.body, "company_id")?,
                &db::text(&c.body, "title", 160, false)?,
            )
            .await?
        }
        ("GET", ["api", "deals", id]) => read(c, path_id(id)?).await?,
        ("PATCH", ["api", "deals", id]) => update(c, path_id(id)?).await?,
        ("PATCH", ["api", "deals", id, "title"]) => {
            rename(c, path_id(id)?, &db::text(&c.body, "title", 160, true)?).await?
        }
        ("GET", ["api", "deals", id, "loading"]) => integration::loading(c, path_id(id)?).await?,
        ("PUT", ["api", "deals", id, "loading"]) => {
            integration::save_loading(c, path_id(id)?).await?
        }
        ("POST", ["api", "mcp"]) => return integration::mcp(c).await.map(Some),
        ("GET", ["api", "mcp"]) => {
            return Err(ApiError(
                axum::http::StatusCode::METHOD_NOT_ALLOWED,
                "MCP использует ответы JSON без потока SSE.".into(),
            ));
        }
        ("POST", ["api", "deals", id, "carrier"]) => carrier(c, path_id(id)?).await?,
        ("POST", ["api", "deals", id, "fix"]) => fix(c, path_id(id)?).await?,
        ("POST", ["api", "deals", id, "payments"]) => payment(c, path_id(id)?).await?,
        ("POST", ["api", "deals", id, "documents"]) => documents::upload(c, path_id(id)?).await?,
        ("POST", ["api", "deals", id, "documents", doc, "analyze"]) => {
            documents::analyze(c, path_id(id)?, path_id(doc)?).await?
        }
        ("PATCH", ["api", "deals", id, "documents", doc]) => {
            documents::classify(c, path_id(id)?, path_id(doc)?).await?
        }
        ("GET", ["api", "deals", id, "documents", doc]) => {
            return documents::download(c, path_id(id)?, path_id(doc)?)
                .await
                .map(Some);
        }
        ("GET", ["api", "carriers", id, "deal-assets"]) => {
            documents::carrier_assets(c, path_id(id)?).await?
        }
        _ => return Ok(None),
    };
    Ok(Some(json_response(value)))
}

async fn list(c: &RequestContext<'_>) -> Result<Value> {
    let q = c
        .query
        .get("q")
        .map(|q| q.trim().chars().take(120).collect::<String>())
        .unwrap_or_default();
    let offset = c
        .query
        .get("offset")
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0)
        .clamp(0, 100_000);
    let stage = c.query.get("stage").map(String::as_str).unwrap_or("");
    if !matches!(
        stage,
        "" | "draft" | "confirmed" | "transit" | "delivered" | "closed" | "cancelled"
    ) {
        return Err(ApiError::invalid("Проверьте этап сделки."));
    }
    let mut tx = transaction(c).await?;
    let sql = format!("{SELECT}
        WHERE ($1='' OR strpos(lower(concat_ws(' ',d.title,co.name,co.inn,ca.name,ca.inn,
          d.number,d.details->>'origin',d.details->>'destination',d.details->>'truck',d.details->>'trailer',
          e.first_name,e.last_name)),lower($1))>0)
        AND ($4='' OR d.stage=$4)
        ORDER BY d.updated_at DESC,d.id DESC LIMIT $2 OFFSET $3");
    let mut rows: Vec<Value> = sqlx::query_scalar(&sql)
        .bind(q)
        .bind(PAGE + 1)
        .bind(offset)
        .bind(stage)
        .fetch_all(&mut *tx)
        .await?;
    let more = rows.len() > PAGE as usize;
    rows.truncate(PAGE as usize);
    tx.commit().await?;
    Ok(json!({"deals":rows,"has_more":more}))
}

async fn clients(c: &RequestContext<'_>) -> Result<Value> {
    let q = c
        .query
        .get("q")
        .map(|q| q.trim().chars().take(120).collect::<String>())
        .unwrap_or_default();
    let mut tx = transaction(c).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',co.id,'name',co.name,'inn',co.inn)
         FROM employee_clients x JOIN companies co ON co.id=x.company_id WHERE x.active
          AND ($1='' OR strpos(lower(co.name),lower($1))>0 OR strpos(coalesce(co.inn,''),$1)>0)
         ORDER BY lower(co.name),co.id LIMIT 50",
    )
    .bind(q)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(json!({"clients":rows}))
}

async fn create(c: &RequestContext<'_>, id: Uuid, company: Uuid, title: &str) -> Result<Value> {
    let mut tx = transaction(c).await?;
    let inserted = sqlx::query(
        "INSERT INTO deals(id,employee_id,company_id,details,title)
         SELECT $1,x.employee_id,x.company_id,jsonb_build_object('origin',x.origin,'destination',x.destination,'cargo',x.cargo),$3
         FROM employee_clients x WHERE x.company_id=$2 AND x.active AND nexsearch_can_assign(x.employee_id)
         ON CONFLICT(id) DO NOTHING",
    ).bind(id).bind(company).bind(title).execute(&mut *tx).await?;
    let row: Value = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',id,'company_id',company_id,'title',title,'number',number) FROM deals WHERE id=$1",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    if row["company_id"] != json!(company) {
        return Err(ApiError::conflict(
            "Эта сделка относится к другому клиенту.",
        ));
    }
    if inserted.rows_affected() > 0 {
        audit(c, &mut tx, "deal.create", id).await?;
    }
    tx.commit().await?;
    Ok(row)
}

async fn read(c: &RequestContext<'_>, id: Uuid) -> Result<Value> {
    let mut tx = transaction(c).await?;
    let sql = format!("{SELECT} WHERE d.id=$1");
    let mut deal: Value = sqlx::query_scalar(&sql)
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    deal["loading_revision"] = json!(
        sqlx::query_scalar::<_, i32>("SELECT revision FROM deal_loading WHERE deal_id=$1")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
    );
    deal["documents"] = json!(documents::list(&mut tx, id, c.actor.id).await?);
    let payments: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(p) FROM deal_payments p WHERE deal_id=$1 ORDER BY paid_on DESC,created_at DESC",
    ).bind(id).fetch_all(&mut *tx).await?;
    let totals: Value = sqlx::query_scalar(
        "SELECT jsonb_build_object('client',coalesce(sum(amount) FILTER (WHERE side='client'),0)::text,
           'carrier',coalesce(sum(amount) FILTER (WHERE side='carrier'),0)::text)
         FROM deal_payments WHERE deal_id=$1",
    ).bind(id).fetch_one(&mut *tx).await?;
    deal["payments"] = json!(payments);
    let mut outstanding = json!({});
    for (side, key) in [("client", "client_rate"), ("carrier", "carrier_rate")] {
        if let Ok(gross) = amount(&deal["details"][key]["gross"]) {
            outstanding[side] = json!(format!("{:.2}", gross - amount(&totals[side])?));
        }
    }
    deal["outstanding"] = outstanding;
    deal["paid"] = totals;
    tx.commit().await?;
    Ok(deal)
}

fn amount(v: &Value) -> Result<Decimal> {
    v.as_str()
        .unwrap_or("")
        .parse()
        .map_err(|_| ApiError::invalid("Проверьте сумму."))
}

fn rate(input: &Value) -> Result<Value> {
    if input.is_null() || input["amount"].is_null() || input["amount"] == "" {
        return Ok(Value::Null);
    }
    let mut calc = business::vat(input)?;
    calc["amount"] = if calc["mode"] == "extract" {
        calc["gross"].clone()
    } else {
        calc["net"].clone()
    };
    Ok(calc)
}

fn details(input: &Value) -> Result<Value> {
    let mut result = json!({});
    for (key, max) in [
        ("origin", 200),
        ("destination", 200),
        ("cargo", 500),
        ("note", 3000),
        ("driver", 160),
        ("driver_phone", 40),
        ("truck", 25),
        ("trailer", 25),
    ] {
        result[key] = json!(db::text(input, key, max, false)?);
    }
    for key in ["edo", "power_tlk"] {
        result[key] = json!(input[key].as_bool().unwrap_or(false));
    }
    for key in ["load_on", "unload_on"] {
        let date = db::text(input, key, 10, false)?;
        if !date.is_empty() && NaiveDate::parse_from_str(&date, "%Y-%m-%d").is_err() {
            return Err(ApiError::invalid("Проверьте даты рейса."));
        }
        result[key] = json!(date);
    }
    let time = db::text(input, "load_time", 5, false)?;
    if !time.is_empty()
        && (NaiveTime::parse_from_str(&time, "%H:%M").is_err() || result["load_on"] == "")
    {
        return Err(ApiError::invalid(
            "Выберите дату погрузки и проверьте время.",
        ));
    }
    result["load_time"] = json!(time);
    for key in ["origin_point", "destination_point"] {
        if input[key].is_null() {
            continue;
        }
        let coordinates = input[key]
            .as_array()
            .filter(|point| point.len() == 2)
            .and_then(|point| Some((point.first()?.as_f64()?, point.get(1)?.as_f64()?)))
            .filter(|(lat, lon)| (-90.0..=90.0).contains(lat) && (-180.0..=180.0).contains(lon))
            .ok_or_else(|| ApiError::invalid("Проверьте координаты на карте."))?;
        result[key] = json!([coordinates.0, coordinates.1]);
    }
    if let (Some(load), Some(unload)) = (result["load_on"].as_str(), result["unload_on"].as_str())
        && !load.is_empty()
        && !unload.is_empty()
        && unload < load
    {
        return Err(ApiError::invalid("Выгрузка не может быть раньше погрузки."));
    }
    let client = rate(&input["client_rate"])?;
    let carrier = rate(&input["carrier_rate"])?;
    if client.is_object() && carrier.is_object() {
        result["delta_net"] = json!(format!(
            "{:.2}",
            amount(&client["net"])? - amount(&carrier["net"])?
        ));
        result["delta_gross"] = json!(format!(
            "{:.2}",
            amount(&client["gross"])? - amount(&carrier["gross"])?
        ));
    }
    result["client_rate"] = client;
    result["carrier_rate"] = carrier;
    Ok(result)
}

async fn update(c: &RequestContext<'_>, id: Uuid) -> Result<Value> {
    let rev = db::revision(&c.body)?;
    let mut tx = transaction(c).await?;
    let row = lock(&mut tx, id).await?;
    check_revision(&row, rev)?;
    let stage = c.body["stage"]
        .as_str()
        .unwrap_or(row["stage"].as_str().unwrap_or("draft"));
    if !(if row["fixed_at"].is_null() {
        matches!(stage, "draft" | "cancelled")
    } else {
        matches!(
            stage,
            "confirmed" | "transit" | "delivered" | "closed" | "cancelled"
        )
    }) {
        return Err(ApiError::invalid(
            "Для перехода к рейсу зафиксируйте условия сделки.",
        ));
    }
    let mut edited = row["details"].clone();
    let amend = c.body["change_conditions"] == true;
    if amend
        && (row["fixed_at"].is_null()
            || matches!(row["stage"].as_str(), Some("closed" | "cancelled"))
            || !c.body["details"].is_object())
    {
        return Err(ApiError::invalid(
            "Условия можно изменить у действующего согласованного рейса.",
        ));
    }
    if c.body["details"].is_object() {
        let given = details(&c.body["details"])?;
        if row["fixed_at"].is_null() {
            edited = given;
        } else if amend {
            validate_conditions(&given)?;
            let mut revised = given;
            for key in [
                "fixed_client",
                "fixed_client_inn",
                "fixed_carrier",
                "fixed_carrier_inn",
            ] {
                revised[key] = edited[key].clone();
            }
            edited = revised;
        } else {
            // Keep fixed commercial terms, while dispatch may still replace equipment or driver.
            for key in [
                "driver",
                "driver_phone",
                "truck",
                "trailer",
                "note",
                "edo",
                "power_tlk",
            ] {
                edited[key] = given[key].clone();
            }
        }
    }
    if stage == "closed" {
        let total: i64 = sqlx::query_scalar("SELECT count(*) FROM deal_steps WHERE deal_id=$1")
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
        if total > 0 {
            let missing: Option<i16> = sqlx::query_scalar(
                "SELECT s::smallint FROM generate_series(1,12) s WHERE NOT EXISTS (SELECT 1 FROM deal_steps st WHERE st.deal_id=$1 AND st.step=s AND st.status='completed') ORDER BY s LIMIT 1",
            )
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
            if let Some(n) = missing {
                return Err(ApiError::conflict(format!(
                    "Нельзя закрыть сделку: не заполнен шаг {n}."
                )));
            }
        }
    }
    sqlx::query(
        "UPDATE deals SET stage=$2,details=$3,revision=revision+1,updated_at=now(),
           closed_at=CASE WHEN $2='closed' THEN COALESCE(closed_at,now()) ELSE NULL END,
           archived_at=CASE WHEN $2='closed' THEN COALESCE(archived_at,now()) ELSE NULL END
         WHERE id=$1",
    )
    .bind(id)
    .bind(stage)
    .bind(edited)
    .execute(&mut *tx)
    .await?;
    let event = if amend {
        "deal.conditions.change"
    } else {
        "deal.update"
    };
    audit(c, &mut tx, event, id).await?;
    tx.commit().await?;
    read(c, id).await
}

async fn carrier(c: &RequestContext<'_>, id: Uuid) -> Result<Value> {
    let rev = db::revision(&c.body)?;
    let inn = Inn::try_from(db::text(&c.body, "inn", 12, true)?).map_err(ApiError::invalid)?;
    let inn = inn.as_str();
    let mut tx = transaction(c).await?;
    let row = lock(&mut tx, id).await?;
    check_revision(&row, rev)?;
    let known = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM carriers WHERE inn=$1 ORDER BY created_at,id LIMIT 2",
    )
    .bind(inn)
    .fetch_all(&mut *tx)
    .await?;
    if known.len() > 1 {
        return Err(ApiError::conflict(
            "В базе несколько перевозчиков с таким ИНН. Объедините дубли перед привязкой.",
        ));
    }
    if !row["fixed_at"].is_null() {
        return Err(ApiError::conflict("Условия сделки зафиксированы."));
    }
    tx.commit().await?;
    let verified = if known.is_empty() {
        Some(crate::verification::carrier_record(c.host, inn).await?)
    } else {
        None
    };
    let mut tx = transaction(c).await?;
    let row = lock(&mut tx, id).await?;
    check_revision(&row, rev)?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('deal-carrier:' || $1,0))")
        .bind(inn)
        .execute(&mut *tx)
        .await?;
    let carrier = match sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM carriers WHERE inn=$1 ORDER BY created_at,id LIMIT 1",
    )
    .bind(inn)
    .fetch_optional(&mut *tx)
    .await?
    {
        Some(found) => found,
        None => {
            let verified = verified.ok_or_else(ApiError::missing)?;
            let name = db::text(&verified, "name", 400, true)?;
            let new = Uuid::new_v4();
            let contact = |key: &str| {
                verified[key]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .find(|s| !s.trim().is_empty() && s.chars().count() <= 200)
                    .unwrap_or_default()
            };
            sqlx::query("INSERT INTO carriers(id,name,inn,phone,email,description,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$7)")
                .bind(new).bind(name).bind(inn).bind(contact("phones")).bind(contact("emails"))
                .bind(verified["legal_address"].as_str().unwrap_or_default()).bind(c.actor.id)
                .execute(&mut *tx).await?;
            audit(c, &mut tx, "carrier.create", new).await?;
            new
        }
    };
    if row["carrier_id"] != json!(carrier) {
        let filed: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM deal_documents WHERE deal_id=$1 AND side='carrier' AND status='filed')")
            .bind(id).fetch_one(&mut *tx).await?;
        if !row["carrier_id"].is_null() && filed {
            return Err(ApiError::conflict(
                "В сделке уже есть документы другого перевозчика. Переназначьте их перед сменой перевозчика.",
            ));
        }
        sqlx::query("UPDATE deals SET carrier_id=$2,details=CASE WHEN carrier_id IS NULL THEN details ELSE details-ARRAY['truck','trailer','driver','driver_phone','power_tlk'] END,
           revision=revision+1,updated_at=now() WHERE id=$1")
            .bind(id).bind(carrier).execute(&mut *tx).await?;
        audit(c, &mut tx, "deal.carrier", id).await?;
    }
    tx.commit().await?;
    read(c, id).await
}

async fn fix(c: &RequestContext<'_>, id: Uuid) -> Result<Value> {
    let mut tx = transaction(c).await?;
    let row = lock(&mut tx, id).await?;
    if row["fixed_at"].is_null() {
        check_revision(&row, db::revision(&c.body)?)?;
        if row["stage"] != "draft" || row["carrier_id"].is_null() {
            return Err(ApiError::invalid(
                "Для фиксации черновика укажите перевозчика.",
            ));
        }
        validate_conditions(&row["details"])?;
        sqlx::query("UPDATE deals d SET fixed_at=now(),fixed_by=$2,stage='confirmed',revision=d.revision+1,updated_at=now(),
            details=d.details || jsonb_build_object('fixed_client',co.name,'fixed_client_inn',co.inn,'fixed_carrier',ca.name,'fixed_carrier_inn',ca.inn)
            FROM companies co, carriers ca WHERE d.id=$1 AND co.id=d.company_id AND ca.id=d.carrier_id")
            .bind(id).bind(c.actor.id).execute(&mut *tx).await?;
        audit(c, &mut tx, "deal.fix", id).await?;
    }
    tx.commit().await?;
    read(c, id).await
}

fn validate_conditions(d: &Value) -> Result<()> {
    if ["client_rate", "carrier_rate"]
        .into_iter()
        .all(|key| amount(&d[key]["gross"]).is_ok_and(|n| n > Decimal::ZERO))
        && ["origin", "destination"]
            .into_iter()
            .all(|key| !d[key].as_str().unwrap_or_default().is_empty())
    {
        Ok(())
    } else {
        Err(ApiError::invalid("Заполните маршрут и обе ставки."))
    }
}

async fn payment(c: &RequestContext<'_>, id: Uuid) -> Result<Value> {
    let p = &c.body;
    let payment = db::id(p, "id")?;
    let side = db::text(p, "side", 10, true)?;
    if !matches!(side.as_str(), "client" | "carrier") {
        return Err(ApiError::invalid("Укажите сторону оплаты."));
    }
    let sum =
        amount(&business::vat(&json!({"amount":p["amount"],"mode":"without","rate":0}))?["gross"])?;
    if sum <= Decimal::ZERO {
        return Err(ApiError::invalid("Сумма оплаты должна быть больше нуля."));
    }
    let date = NaiveDate::parse_from_str(&db::text(p, "paid_on", 10, true)?, "%Y-%m-%d")
        .map_err(|_| ApiError::invalid("Проверьте дату оплаты."))?;
    let reference = db::text(p, "reference", 200, false)?;
    let mut tx = transaction(c).await?;
    let row = lock(&mut tx, id).await?;
    if row["fixed_at"].is_null() {
        return Err(ApiError::conflict("Сначала зафиксируйте сделку."));
    }
    let inserted = sqlx::query(
        "INSERT INTO deal_payments(id,deal_id,side,amount,paid_on,reference,recorded_by)
        VALUES($1,$2,$3,$4::numeric,$5,$6,$7) ON CONFLICT(id) DO NOTHING",
    )
    .bind(payment)
    .bind(id)
    .bind(side)
    .bind(sum.to_string())
    .bind(date)
    .bind(reference)
    .bind(c.actor.id)
    .execute(&mut *tx)
    .await?;
    if inserted.rows_affected() > 0 {
        audit(c, &mut tx, "deal.payment", id).await?;
        sqlx::query("UPDATE deals SET updated_at=now() WHERE id=$1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    read(c, id).await
}

async fn transaction(c: &RequestContext<'_>) -> Result<db::Tx> {
    db::transaction(&c.host.pool, Some(c.actor), false).await
}
async fn lock(tx: &mut db::Tx, id: Uuid) -> Result<Value> {
    Ok(
        sqlx::query_scalar("SELECT to_jsonb(d) FROM deals d WHERE id=$1 FOR UPDATE")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?,
    )
}
fn check_revision(row: &Value, revision: i32) -> Result<()> {
    if row["revision"] == revision {
        Ok(())
    } else {
        Err(ApiError::conflict("Сделка изменилась. Откройте её заново."))
    }
}
async fn audit(c: &RequestContext<'_>, tx: &mut db::Tx, kind: &str, id: Uuid) -> Result<()> {
    db::audit(tx, c.actor.id, kind, &id.to_string(), json!({}), c.ip).await
}
