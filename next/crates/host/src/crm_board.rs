//! Единая CRM: канбан лидов, справочник контактов, компании и 12 шагов сделки.
use crate::{
    RequestContext,
    collaboration::notify,
    crm::path_id,
    db,
    db::Tx,
    error::{ApiError, Result},
    json_response,
};
use axum::response::Response;
use serde_json::{Value, json};
use uuid::Uuid;

pub const FIXED_STAGE: &str = "Новый/Неразобранное";
pub const DEFAULT_STAGES: [&str; 3] = ["Целевой", "В работе", "На рассылку"];
pub const STEP_NAMES: [&str; 12] = [
    "Документы перевозчика",
    "Проверка СБ ТЛК",
    "Договор-заявка",
    "Отправка договора клиенту",
    "Отправка договора перевозчику",
    "Ожидание поручения экспедитора",
    "ЭЗЗ",
    "Подписание ЭЗЗ",
    "ЭТРН титул 1",
    "ЭТРН титул 2",
    "Выгрузка, титул 3",
    "Титул 4 (перевозчик)",
];

pub async fn route(c: &RequestContext<'_>) -> Result<Option<Response>> {
    if c.parts.first().copied() != Some("api") {
        return Ok(None);
    }
    let value = match (c.method, c.parts.as_slice()) {
        ("GET", ["api", "lead-board"]) => lead_board(c).await?,
        ("PUT", ["api", "lead-board", "stages"]) => save_stages(c).await?,
        ("PATCH", ["api", "leads", id, "board"]) => move_lead(c, path_id(id)?).await?,
        ("GET", ["api", "crm", "contacts"]) => list_contacts(c).await?,
        ("POST", ["api", "crm", "contacts"]) => save_contact(c, None).await?,
        ("PATCH", ["api", "crm", "contacts", id]) => save_contact(c, Some(path_id(id)?)).await?,
        ("DELETE", ["api", "crm", "contacts", id]) => delete_contact(c, path_id(id)?).await?,
        ("GET", ["api", "crm", "companies"]) => list_companies(c).await?,
        ("PATCH", ["api", "crm", "companies", id]) => update_company(c, path_id(id)?).await?,
        ("GET", ["api", "deals", id, "steps"]) => steps_view(c, path_id(id)?).await?,
        ("PATCH", ["api", "deals", id, "steps", n]) => {
            save_step(c, path_id(id)?, parse_step(n)?).await?
        }
        ("POST", ["api", "deals", id, "steps", n, "notify-manager"]) => {
            notify_manager(c, path_id(id)?, parse_step(n)?).await?
        }
        ("POST", ["api", "deals", id, "archive"]) => archive(c, path_id(id)?).await?,
        ("GET", ["api", "crm", "summary"]) => summary(c).await?,
        _ => return Ok(None),
    };
    Ok(Some(json_response(value)))
}

fn parse_step(n: &str) -> Result<i16> {
    let n: i16 = n
        .parse()
        .map_err(|_| ApiError::invalid("Неизвестный шаг сделки"))?;
    if !(1..=12).contains(&n) {
        return Err(ApiError::invalid("Неизвестный шаг сделки"));
    }
    Ok(n)
}

async fn ensure_stages(tx: &mut Tx, employee: Uuid) -> Result<Vec<String>> {
    sqlx::query(
        "INSERT INTO employee_lead_stages(employee_id,name,position)
         SELECT $1, v.name, v.pos FROM (VALUES ('Целевой',0),('В работе',1),('На рассылку',2)) v(name,pos)
         WHERE NOT EXISTS (SELECT 1 FROM employee_lead_stages WHERE employee_id=$1)
         ON CONFLICT DO NOTHING",
    )
    .bind(employee)
    .execute(&mut **tx)
    .await?;
    Ok(sqlx::query_scalar(
        "SELECT name FROM employee_lead_stages WHERE employee_id=$1 ORDER BY position,name",
    )
    .bind(employee)
    .fetch_all(&mut **tx)
    .await?)
}

fn stage_list(custom: Vec<String>) -> Vec<Value> {
    let mut out = vec![json!({"key":"","name":FIXED_STAGE,"fixed":true})];
    for name in custom {
        out.push(json!({"key":name,"name":name,"fixed":false}));
    }
    out
}

async fn lead_board(c: &RequestContext<'_>) -> Result<Value> {
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let stages = ensure_stages(&mut tx, c.actor.id).await?;
    tx.commit().await?;
    Ok(
        json!({"stages":stage_list(stages),"zones":[{"key":"tlk","name":"Работает с ТЛК"},{"key":"refused","name":"Отказ"}]}),
    )
}

async fn save_stages(c: &RequestContext<'_>) -> Result<Value> {
    let items = c.body["stages"]
        .as_array()
        .filter(|a| a.len() <= 30)
        .ok_or_else(|| ApiError::invalid("До 30 этапов"))?;
    let mut names: Vec<String> = vec![];
    for item in items {
        let name = item
            .as_str()
            .ok_or_else(|| ApiError::invalid("Нужен текст этапа"))?
            .trim();
        if name.is_empty() || name.chars().count() > 120 || name.chars().any(char::is_control) {
            return Err(ApiError::invalid("Проверьте название этапа"));
        }
        if name == FIXED_STAGE {
            return Err(ApiError::invalid(
                "Колонка «Новый/Неразобранное» фиксирована и не переименовывается",
            ));
        }
        if !names.iter().any(|existing| existing == name) {
            names.push(name.to_owned());
        }
    }
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    sqlx::query("DELETE FROM employee_lead_stages WHERE employee_id=$1")
        .bind(c.actor.id)
        .execute(&mut *tx)
        .await?;
    for (position, name) in names.iter().enumerate() {
        sqlx::query("INSERT INTO employee_lead_stages(employee_id,name,position) VALUES($1,$2,$3)")
            .bind(c.actor.id)
            .bind(name)
            .bind(position as i32 + 1)
            .execute(&mut *tx)
            .await?;
    }
    sqlx::query(
        "UPDATE employee_leads SET stage='',revision=revision+1
         WHERE employee_id=$1 AND stage<>'' AND NOT (stage=ANY($2::text[]))",
    )
    .bind(c.actor.id)
    .bind(&names)
    .execute(&mut *tx)
    .await?;
    db::audit(
        &mut tx,
        c.actor.id,
        "lead.stages",
        "",
        json!({"stages":names}),
        c.ip,
    )
    .await?;
    tx.commit().await?;
    let mut out = stage_list(names);
    out[0]["revision"] = json!(0);
    Ok(json!({"stages":out}))
}

async fn move_lead(c: &RequestContext<'_>, company: Uuid) -> Result<Value> {
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let owner: Option<Uuid> =
        sqlx::query_scalar("SELECT employee_id FROM employee_leads WHERE company_id=$1")
            .bind(company)
            .fetch_optional(&mut *tx)
            .await?;
    if let Some(owner) = owner {
        if owner != c.actor.id && !c.actor.leader() {
            return Err(ApiError::denied(
                "Изменять контакты и статус может ответственный сотрудник",
            ));
        }
    }
    let effective = owner.unwrap_or(c.actor.id);
    if owner.is_none() {
        sqlx::query("INSERT INTO employee_leads(company_id,employee_id) VALUES($1,$2) ON CONFLICT DO NOTHING")
            .bind(company)
            .bind(effective)
            .execute(&mut *tx)
            .await?;
    }
    let row: Value = sqlx::query_scalar(
        "SELECT to_jsonb(l) FROM employee_leads l WHERE company_id=$1 AND employee_id=$2 FOR UPDATE",
    )
    .bind(company)
    .bind(effective)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(ApiError::missing)?;
    if row["revision"] != db::revision(&c.body)? {
        return Err(ApiError::conflict("Лид изменён. Обновите доску."));
    }
    let stage = if c.body.get("stage").is_some() {
        let name = c.body["stage"].as_str().unwrap_or("").trim();
        if name.chars().count() > 120 {
            return Err(ApiError::invalid("Проверьте этап"));
        }
        if !name.is_empty() {
            let exists: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM employee_lead_stages WHERE employee_id=$1 AND name=$2)",
            )
            .bind(c.actor.id)
            .bind(name)
            .fetch_one(&mut *tx)
            .await?;
            if !exists {
                return Err(ApiError::invalid("Этап не найден. Обновите доску."));
            }
        }
        name.to_owned()
    } else {
        row["stage"].as_str().unwrap_or("").to_owned()
    };
    let zone = if c.body.get("zone").is_some() {
        let z = c.body["zone"].as_str().unwrap_or("");
        if !matches!(z, "" | "tlk" | "refused") {
            return Err(ApiError::invalid("Неизвестная зона"));
        }
        z.to_owned()
    } else {
        row["zone"].as_str().unwrap_or("").to_owned()
    };
    let updated: Value = sqlx::query_scalar(
        "UPDATE employee_leads SET stage=$2,zone=$3,revision=revision+1
         WHERE company_id=$1 AND employee_id=$4 AND revision=$5
         RETURNING jsonb_build_object('company_id',company_id,'stage',stage,'zone',zone,'revision',revision)",
    )
    .bind(company)
    .bind(&stage)
    .bind(&zone)
    .bind(effective)
    .bind(db::revision(&c.body)?)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::conflict("Лид изменён. Обновите доску."))?;
    db::audit(
        &mut tx,
        c.actor.id,
        "lead.board",
        &company.to_string(),
        json!({"stage":stage,"zone":zone}),
        c.ip,
    )
    .await?;
    tx.commit().await?;
    Ok(updated)
}

async fn summary(c: &RequestContext<'_>) -> Result<Value> {
    let leader = c.actor.leader();
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let leads: Value = sqlx::query_scalar(
        "SELECT jsonb_build_object(
           'total',count(*),
           'new',count(*) FILTER (WHERE stage='' AND zone=''),
           'tlk',count(*) FILTER (WHERE zone='tlk'),
           'refused',count(*) FILTER (WHERE zone='refused'))
         FROM employee_leads WHERE employee_id=$1",
    )
    .bind(c.actor.id)
    .fetch_one(&mut *tx)
    .await?;
    let contacts: i64 =
        sqlx::query_scalar("SELECT count(*) FROM contacts_directory WHERE employee_id=$1")
            .bind(c.actor.id)
            .fetch_one(&mut *tx)
            .await?;
    let companies: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM employee_clients cl WHERE cl.active AND ($1::bool OR cl.employee_id=$2)",
    )
    .bind(leader)
    .bind(c.actor.id)
    .fetch_one(&mut *tx)
    .await?;
    let deals: Value = sqlx::query_scalar(
        "SELECT jsonb_build_object(
           'active',count(*) FILTER (WHERE archived_at IS NULL AND stage<>'closed' AND stage<>'cancelled'),
           'archive',count(*) FILTER (WHERE archived_at IS NOT NULL OR stage='closed'),
           'total',count(*))
         FROM deals",
    )
    .fetch_one(&mut *tx)
    .await?;
    let open_tasks: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM followup_tasks WHERE employee_id=$1 AND status='open'",
    )
    .bind(c.actor.id)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(json!({
        "leads":leads,
        "contacts":contacts,
        "companies":companies,
        "deals":deals,
        "tasks_open":open_tasks,
    }))
}

async fn list_contacts(c: &RequestContext<'_>) -> Result<Value> {
    let q = c
        .query
        .get("q")
        .map(|s| s.trim().chars().take(120).collect::<String>())
        .unwrap_or_default();
    let sort = match c.query.get("order").map(String::as_str).unwrap_or("recent") {
        "recent" => "created_at DESC,id",
        "name" => "lower(name),id",
        _ => return Err(ApiError::invalid("Неизвестная сортировка")),
    };
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let rows: Vec<Value> = sqlx::query_scalar(&format!(
        "SELECT to_jsonb(t) FROM (SELECT t.id,t.company_id,co.name AS company_name,t.name,t.position,t.phone,t.email,t.note,t.created_at,t.updated_at
         FROM contacts_directory t LEFT JOIN companies co ON co.id=t.company_id
         WHERE t.employee_id=$1 AND ($2='' OR strpos(lower(concat_ws(' ',t.name,t.position,t.phone,t.email,t.note,co.name)),lower($2))>0)
         ORDER BY {sort} LIMIT 1000) t"
    ))
    .bind(c.actor.id)
    .bind(&q)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(json!({"contacts":rows}))
}

async fn save_contact(c: &RequestContext<'_>, id: Option<Uuid>) -> Result<Value> {
    let b = &c.body;
    let name = db::text(b, "name", 200, true)?;
    let position = db::text(b, "position", 200, false)?;
    let phone = db::text(b, "phone", 120, false)?;
    let email = db::text(b, "email", 300, false)?;
    let note = db::text(b, "note", 3000, false)?;
    let company = db::optional_id(b, "company_id")?;
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    if let Some(cid) = company {
        db::owned(&mut tx, c.actor, cid, false).await?;
    }
    let row: Value = if let Some(id) = id {
        sqlx::query_scalar(
            "UPDATE contacts_directory SET name=$3,position=$4,phone=$5,email=$6,note=$7,company_id=$8,updated_at=now()
             WHERE id=$1 AND employee_id=$2
             RETURNING to_jsonb(contacts_directory)",
        )
        .bind(id)
        .bind(c.actor.id)
        .bind(&name)
        .bind(&position)
        .bind(&phone)
        .bind(&email)
        .bind(&note)
        .bind(company)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(ApiError::missing)?
    } else {
        sqlx::query_scalar(
            "INSERT INTO contacts_directory(id,employee_id,company_id,name,position,phone,email,note)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING to_jsonb(contacts_directory)",
        )
        .bind(Uuid::new_v4())
        .bind(c.actor.id)
        .bind(company)
        .bind(&name)
        .bind(&position)
        .bind(&phone)
        .bind(&email)
        .bind(&note)
        .fetch_one(&mut *tx)
        .await?
    };
    db::audit(
        &mut tx,
        c.actor.id,
        if id.is_some() {
            "contact.update"
        } else {
            "contact.create"
        },
        row["id"].as_str().unwrap_or(""),
        json!({"name":name}),
        c.ip,
    )
    .await?;
    tx.commit().await?;
    Ok(row)
}

async fn delete_contact(c: &RequestContext<'_>, id: Uuid) -> Result<Value> {
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let deleted: Option<Uuid> = sqlx::query_scalar(
        "DELETE FROM contacts_directory WHERE id=$1 AND employee_id=$2 RETURNING id",
    )
    .bind(id)
    .bind(c.actor.id)
    .fetch_optional(&mut *tx)
    .await?;
    if deleted.is_none() {
        return Err(ApiError::missing());
    }
    db::audit(
        &mut tx,
        c.actor.id,
        "contact.delete",
        &id.to_string(),
        json!({}),
        c.ip,
    )
    .await?;
    tx.commit().await?;
    Ok(json!({"ok":true}))
}

async fn list_companies(c: &RequestContext<'_>) -> Result<Value> {
    let q = c
        .query
        .get("q")
        .map(|s| s.trim().chars().take(120).collect::<String>())
        .unwrap_or_default();
    let sort = match c.query.get("order").map(String::as_str).unwrap_or("recent") {
        "recent" => "created_at DESC,id",
        "name" => "lower(name),id",
        "deals" => "deal_count DESC,lower(name)",
        _ => return Err(ApiError::invalid("Неизвестная сортировка")),
    };
    let all = c.actor.leader();
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let filter = c
        .query
        .get("employee_id")
        .filter(|v| !v.is_empty())
        .map(|v| path_id(v))
        .transpose()?;
    if let Some(target) = filter {
        let person = db::employee(&mut tx, target).await?;
        if !c.actor.manages(&person) {
            return Err(ApiError::missing());
        }
    }
    let rows: Vec<Value> = sqlx::query_scalar(&format!(
        "SELECT to_jsonb(t) FROM (
           SELECT co.id,co.name,co.inn,co.role,co.extra_info,co.created_at,
             co.payload#>>'{{financial,revenue_rub}}' AS revenue_rub,
             co.payload#>>'{{financial,year}}' AS financial_year,
             cl.employee_id AS owner_id,concat_ws(' ',e.first_name,e.last_name) AS owner,
             l.status AS lead_status,l.stage AS lead_stage,
             (SELECT count(*) FROM deals d WHERE d.company_id=co.id) AS deal_count
           FROM employee_clients cl
           JOIN companies co ON co.id=cl.company_id
           JOIN employee_leads l ON l.company_id=cl.company_id
           JOIN employees e ON e.id=cl.employee_id
           WHERE cl.active AND ($1::bool OR cl.employee_id=$2)
             AND ($3='' OR strpos(lower(concat_ws(' ',co.name,co.inn)),lower($3))>0 OR strpos(coalesce(co.extra_info,''),lower($3))>0)
             AND ($4::uuid IS NULL OR cl.employee_id=$4)
           ORDER BY {sort} LIMIT 1000) t"
    ))
    .bind(all)
    .bind(c.actor.id)
    .bind(&q)
    .bind(filter)
    .fetch_all(&mut *tx)
    .await?;
    let owners: Vec<Value> = if all {
        sqlx::query_scalar(
            "SELECT to_jsonb(r) FROM (
               SELECT e.id,e.first_name,e.last_name,count(cl.company_id) AS client_count
               FROM employee_clients cl JOIN employees e ON e.id=cl.employee_id
               WHERE cl.active AND (e.id=$1::uuid OR $2='director'
                 OR ($2='manager' AND e.role='logist' AND e.department=$3))
               GROUP BY e.id,e.first_name,e.last_name
               ORDER BY lower(e.last_name),lower(e.first_name)) r",
        )
        .bind(c.actor.id)
        .bind(&c.actor.role)
        .bind(&c.actor.department)
        .fetch_all(&mut *tx)
        .await?
    } else {
        vec![]
    };
    tx.commit().await?;
    Ok(json!({"companies":rows,"owners":owners}))
}

async fn update_company(c: &RequestContext<'_>, company: Uuid) -> Result<Value> {
    let role = c.body["role"].as_str().unwrap_or("client");
    if !matches!(role, "client" | "carrier" | "intermediary") {
        return Err(ApiError::invalid(
            "Роль компании: клиент, перевозчик или посредник",
        ));
    }
    let extra = db::text(&c.body, "extra_info", 5000, false)?;
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    db::owned(&mut tx, c.actor, company, true).await?;
    let row: Value = sqlx::query_scalar(
        "UPDATE companies SET role=$2,extra_info=$3,updated_at=now() WHERE id=$1
         RETURNING jsonb_build_object('id',id,'name',name,'inn',inn,'role',role,'extra_info',extra_info)",
    )
    .bind(company)
    .bind(role)
    .bind(&extra)
    .fetch_one(&mut *tx)
    .await?;
    db::audit(
        &mut tx,
        c.actor.id,
        "company.profile",
        &company.to_string(),
        json!({"role":role}),
        c.ip,
    )
    .await?;
    tx.commit().await?;
    Ok(row)
}

async fn steps_payload(tx: &mut Tx, deal: &Value, viewer: &db::Employee) -> Result<Value> {
    let deal_id = path_id(deal["id"].as_str().unwrap_or(""))?;
    let rows: Vec<Value> =
        sqlx::query_scalar("SELECT to_jsonb(s) FROM deal_steps s WHERE deal_id=$1 ORDER BY step")
            .bind(deal_id)
            .fetch_all(&mut **tx)
            .await?;
    let doc_rows: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',id,'deal_id',deal_id,'name',name,'mime',mime,'size_bytes',size_bytes,
           'kind',kind,'side',side,'status',status,'question',question,'extracted',extracted,'created_at',created_at,
           'step',step,'visibility',visibility,'created_by',created_by)
         FROM deal_documents WHERE deal_id=$1 ORDER BY created_at,id",
    )
    .bind(deal_id)
    .fetch_all(&mut **tx)
    .await?;
    let can_sb: bool = sqlx::query_scalar("SELECT can_sb_check FROM employees WHERE id=$1")
        .bind(viewer.id)
        .fetch_optional(&mut **tx)
        .await?
        .unwrap_or(false);
    let mut steps = vec![];
    for n in 1..=12i16 {
        let row = rows.iter().find(|r| r["step"] == json!(n));
        let mut step = match row {
            Some(row) => {
                let author = row["author_id"]
                    .as_str()
                    .unwrap_or_else(|| row["completed_by"].as_str().unwrap_or(""));
                let mine = author == viewer.id.to_string();
                let private = row["visibility"] == "private";
                let mut value = json!({
                    "step": n,
                    "name": STEP_NAMES[(n - 1) as usize],
                    "note": if private && !mine { "" } else { row["note"].as_str().unwrap_or("") },
                    "visibility": row["visibility"],
                    "status": row["status"],
                    "completed_at": row["completed_at"],
                    "completed_by": row["completed_by"],
                    "notified_at": row["notified_at"],
                    "author_id": row["author_id"],
                    "mine": mine,
                    "hidden": private && !mine,
                    "revision": row["revision"],
                });
                if private && !mine {
                    value["hidden_note"] = json!(true);
                }
                value
            }
            None => json!({
                "step": n,
                "name": STEP_NAMES[(n - 1) as usize],
                "note": "",
                "visibility": "private",
                "status": "pending",
                "completed_at": null,
                "completed_by": null,
                "notified_at": null,
                "author_id": null,
                "mine": true,
                "hidden": false,
                "revision": 0,
            }),
        };
        let docs: Vec<Value> = doc_rows
            .iter()
            .filter(|d| d["step"] == json!(n))
            .filter(|d| {
                d["visibility"] != "private"
                    || d["created_by"].as_str() == Some(&viewer.id.to_string())
            })
            .cloned()
            .collect();
        step["documents"] = json!(docs);
        steps.push(step);
    }
    let all_completed = steps.iter().all(|s| s["status"] == "completed");
    let owner = deal["employee_id"].as_str() == Some(&viewer.id.to_string());
    let first_incomplete = steps
        .iter()
        .find(|s| s["status"] != "completed")
        .map(|s| s["step"].clone());
    Ok(json!({
        "deal": {
            "id": deal["id"], "number": deal["number"], "title": deal["title"],
            "stage": deal["stage"], "step": deal["step"], "revision": deal["revision"],
            "employee_id": deal["employee_id"], "fixed_at": deal["fixed_at"],
            "opened_at": deal["opened_at"], "closed_at": deal["closed_at"],
            "archived_at": deal["archived_at"],
            "company_id": deal["company_id"], "carrier_id": deal["carrier_id"],
        },
        "steps": steps,
        "all_completed": all_completed,
        "first_incomplete": first_incomplete,
        "archived": !deal["archived_at"].is_null(),
        "can_manage": owner || viewer.leader(),
        "can_sb_check": can_sb,
    }))
}

async fn deal_for_update(tx: &mut Tx, id: Uuid) -> Result<Value> {
    sqlx::query_scalar("SELECT to_jsonb(d) FROM deals d WHERE id=$1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(ApiError::missing)
}

async fn load_steps(c: &RequestContext<'_>, id: Uuid) -> Result<Value> {
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let deal: Value = sqlx::query_scalar("SELECT to_jsonb(d) FROM deals d WHERE id=$1")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(ApiError::missing)?;
    let payload = steps_payload(&mut tx, &deal, c.actor).await?;
    tx.commit().await?;
    Ok(payload)
}

async fn steps_view(c: &RequestContext<'_>, id: Uuid) -> Result<Value> {
    load_steps(c, id).await
}

async fn ensure_step(tx: &mut Tx, deal: Uuid, step: i16, author: Uuid) -> Result<()> {
    sqlx::query(
        "INSERT INTO deal_steps(deal_id,step,author_id,visibility) VALUES($1,$2,$3,'private')
         ON CONFLICT(deal_id,step) DO NOTHING",
    )
    .bind(deal)
    .bind(step)
    .bind(author)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn step_row(tx: &mut Tx, deal: Uuid, step: i16) -> Result<Value> {
    sqlx::query_scalar(
        "SELECT to_jsonb(s) FROM deal_steps s WHERE deal_id=$1 AND step=$2 FOR UPDATE",
    )
    .bind(deal)
    .bind(step)
    .fetch_one(&mut **tx)
    .await
    .map_err(Into::into)
}

/// Пропущенный шаг — автоматическая задача ответственному по сделке.
async fn skip_task(tx: &mut Tx, actor: Uuid, deal: &Value, step: i16) -> Result<()> {
    let deal_id = path_id(deal["id"].as_str().unwrap_or(""))?;
    let owner = path_id(deal["employee_id"].as_str().unwrap_or(""))?;
    let company = deal["company_id"].as_str().map(path_id).transpose()?;
    let title = format!(
        "Закрыть пропущенный шаг {}: {}",
        step,
        STEP_NAMES[(step - 1) as usize]
    );
    let description = format!(
        "Сделка №{} «{}». Шаг {} «{}» был пропущен — вернитесь к нему и заполните данные.",
        deal["number"],
        deal["title"].as_str().unwrap_or(""),
        step,
        STEP_NAMES[(step - 1) as usize],
    );
    sqlx::query(
        "INSERT INTO followup_tasks(id,employee_id,company_id,title,description,due_at,status,priority,assigned_by,deal_id,deal_step)
         SELECT $1,$2,$3,$4,$5,now()+interval '1 day','open','high',$6,$7,$8
         WHERE NOT EXISTS (SELECT 1 FROM followup_tasks WHERE deal_id=$7 AND deal_step=$8 AND status='open')",
    )
    .bind(Uuid::new_v4())
    .bind(owner)
    .bind(company)
    .bind(&title)
    .bind(&description)
    .bind(actor)
    .bind(deal_id)
    .bind(step)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn complete_skip_task(tx: &mut Tx, deal: Uuid, step: i16) -> Result<()> {
    sqlx::query(
        "UPDATE followup_tasks SET status='done',completed_at=now(),revision=revision+1
         WHERE deal_id=$1 AND deal_step=$2 AND status='open'",
    )
    .bind(deal)
    .bind(step)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn save_step(c: &RequestContext<'_>, deal_id: Uuid, n: i16) -> Result<Value> {
    let b = &c.body;
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let deal = deal_for_update(&mut tx, deal_id).await?;
    if !deal["archived_at"].is_null() {
        return Err(ApiError::invalid("Сделка в архиве — изменения недоступны"));
    }
    ensure_step(&mut tx, deal_id, n, c.actor.id).await?;
    let row = step_row(&mut tx, deal_id, n).await?;
    let author = row["author_id"]
        .as_str()
        .or_else(|| row["completed_by"].as_str())
        .map(path_id)
        .transpose()?;
    let mine = author == Some(c.actor.id);
    if row["visibility"] == "private" && !mine {
        return Err(ApiError::denied(
            "Приватная заметка и документы шага доступны только автору",
        ));
    }
    if let Some(rev) = b.get("revision").and_then(Value::as_i64) {
        if row["revision"].as_i64() != Some(rev) {
            return Err(ApiError::conflict(
                "Шаг изменён в другом окне. Обновите сделку.",
            ));
        }
    }
    let note = if b.get("note").is_some() {
        db::text(b, "note", 5000, false)?
    } else {
        row["note"].as_str().unwrap_or("").to_owned()
    };
    let visibility = if let Some(v) = b.get("visibility") {
        let v = v.as_str().unwrap_or("");
        if !matches!(v, "public" | "private") {
            return Err(ApiError::invalid("Видимость: публичная или приватная"));
        }
        if !mine {
            return Err(ApiError::denied("Менять видимость шага может только автор"));
        }
        v.to_owned()
    } else {
        row["visibility"].as_str().unwrap_or("private").to_owned()
    };
    let mut status = if let Some(s) = b.get("status") {
        let s = s.as_str().unwrap_or("");
        if !matches!(s, "pending" | "completed" | "skipped") {
            return Err(ApiError::invalid("Неизвестный статус шага"));
        }
        s.to_owned()
    } else {
        row["status"].as_str().unwrap_or("pending").to_owned()
    };
    if n == 2 && status == "completed" && row["status"] != "completed" {
        let can_sb: bool = sqlx::query_scalar("SELECT can_sb_check FROM employees WHERE id=$1")
            .bind(c.actor.id)
            .fetch_optional(&mut *tx)
            .await?
            .unwrap_or(false);
        if !can_sb {
            return Err(ApiError::denied(
                "Завершить шаг проверки СБ ТЛК может только сотрудник с соответствующим правом",
            ));
        }
    }
    let skip_previous = b["skip_previous"] == true;
    let mut new_author = row["author_id"].clone();
    if new_author.is_null() {
        new_author = json!(c.actor.id);
    }
    sqlx::query(
        "UPDATE deal_steps SET note=$3,visibility=$4,status=$5,
           completed_at=CASE WHEN $5='completed' THEN COALESCE(completed_at,now()) ELSE NULL END,
           completed_by=CASE WHEN $5='completed' THEN COALESCE(completed_by,$6) ELSE NULL END,
           author_id=$7,revised_by=$6,revision=revision+1,updated_at=now()
         WHERE deal_id=$1 AND step=$2",
    )
    .bind(deal_id)
    .bind(n)
    .bind(&note)
    .bind(&visibility)
    .bind(&status)
    .bind(c.actor.id)
    .bind(
        new_author
            .as_str()
            .map(path_id)
            .transpose()?
            .unwrap_or(c.actor.id),
    )
    .execute(&mut *tx)
    .await?;
    if status == "completed" {
        complete_skip_task(&mut tx, deal_id, n).await?;
    }
    if status == "skipped" {
        skip_task(&mut tx, c.actor.id, &deal, n).await?;
    }
    if skip_previous && matches!(status.as_str(), "completed" | "skipped") {
        let previous: Vec<i16> = sqlx::query_scalar(
            "SELECT step FROM deal_steps WHERE deal_id=$1 AND step<$2 AND status='pending' ORDER BY step",
        )
        .bind(deal_id)
        .bind(n)
        .fetch_all(&mut *tx)
        .await?;
        for s in previous {
            sqlx::query(
                "UPDATE deal_steps SET status='skipped',completed_at=NULL,completed_by=NULL,revised_by=$3,revision=revision+1,updated_at=now()
                 WHERE deal_id=$1 AND step=$2",
            )
            .bind(deal_id)
            .bind(s)
            .bind(c.actor.id)
            .execute(&mut *tx)
            .await?;
            skip_task(&mut tx, c.actor.id, &deal, s).await?;
        }
        // Шаги, для которых ещё нет записи, тоже считаются пропущенными.
        let existing: Vec<i16> = sqlx::query_scalar(
            "SELECT step FROM deal_steps WHERE deal_id=$1 AND step<$2 ORDER BY step",
        )
        .bind(deal_id)
        .bind(n)
        .fetch_all(&mut *tx)
        .await?;
        for s in 1..n {
            if !existing.contains(&s) {
                ensure_step(&mut tx, deal_id, s, c.actor.id).await?;
                sqlx::query(
                    "UPDATE deal_steps SET status='skipped',revised_by=$3,revision=revision+1,updated_at=now()
                     WHERE deal_id=$1 AND step=$2",
                )
                .bind(deal_id)
                .bind(s)
                .bind(c.actor.id)
                .execute(&mut *tx)
                .await?;
                skip_task(&mut tx, c.actor.id, &deal, s).await?;
            }
        }
    }
    let _ = &mut status;
    if matches!(status.as_str(), "completed" | "skipped") {
        sqlx::query("UPDATE deals SET step=GREATEST(step,$2),updated_at=now() WHERE id=$1")
            .bind(deal_id)
            .bind(n)
            .execute(&mut *tx)
            .await?;
    } else {
        sqlx::query("UPDATE deals SET updated_at=now() WHERE id=$1")
            .bind(deal_id)
            .execute(&mut *tx)
            .await?;
    }
    db::audit(
        &mut tx,
        c.actor.id,
        "deal.step",
        &deal_id.to_string(),
        json!({"step":n,"status":status}),
        c.ip,
    )
    .await?;
    tx.commit().await?;
    load_steps(c, deal_id).await
}

async fn notify_manager(c: &RequestContext<'_>, deal_id: Uuid, n: i16) -> Result<Value> {
    if !matches!(n, 3 | 8) {
        return Err(ApiError::invalid(
            "Уведомление руководителя предусмотрено для шагов 3 и 8",
        ));
    }
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let deal = deal_for_update(&mut tx, deal_id).await?;
    if !deal["archived_at"].is_null() {
        return Err(ApiError::invalid("Сделка в архиве"));
    }
    ensure_step(&mut tx, deal_id, n, c.actor.id).await?;
    let row = step_row(&mut tx, deal_id, n).await?;
    let author = row["author_id"]
        .as_str()
        .or_else(|| row["completed_by"].as_str())
        .map(path_id)
        .transpose()?;
    if row["visibility"] == "private" && author != Some(c.actor.id) {
        return Err(ApiError::denied("Шаг доступен только автору"));
    }
    let recipients: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',id,'first_name',first_name,'last_name',last_name,'role',role)
         FROM employees
         WHERE active AND approved AND id<>$1 AND (
           role='director' OR (role='manager' AND department=(SELECT department FROM employees WHERE id=$2))
         )
         ORDER BY CASE WHEN role='manager' THEN 0 ELSE 1 END, last_name, first_name",
    )
    .bind(c.actor.id)
    .bind(c.actor.id)
    .fetch_all(&mut *tx)
    .await?;
    let mut recipients = recipients;
    if recipients.is_empty() {
        recipients.push(json!({"id":c.actor.id,"first_name":c.actor.first_name,"last_name":c.actor.last_name,"role":c.actor.role}));
    }
    let client: String = sqlx::query_scalar("SELECT name FROM companies WHERE id=$1")
        .bind(path_id(deal["company_id"].as_str().unwrap_or(""))?)
        .fetch_optional(&mut *tx)
        .await?
        .unwrap_or_default();
    let what = if n == 3 {
        "договор-заявка ждёт подписи руководителя отдела"
    } else {
        "ЭЗЗ ждёт подписания руководителем отдела"
    };
    let title = format!("Сделка №{}: {}", deal["number"], what);
    let description = format!(
        "{} {} направил(а) на согласование шаг {} «{}» по сделке «{}» (клиент: {}).",
        c.actor.first_name,
        c.actor.last_name,
        n,
        STEP_NAMES[(n - 1) as usize],
        deal["title"].as_str().unwrap_or(""),
        if client.is_empty() { "—" } else { &client },
    );
    let mut notified = vec![];
    for person in &recipients {
        let rid = path_id(person["id"].as_str().unwrap_or(""))?;
        notify(
            &mut tx,
            rid,
            "deal.sign",
            &title,
            &description,
            &deal_id.to_string(),
            Some(Uuid::new_v4().to_string()),
        )
        .await?;
        notified.push(json!({
            "id": rid,
            "name": format!("{} {}", person["first_name"].as_str().unwrap_or(""), person["last_name"].as_str().unwrap_or("")).trim().to_owned(),
            "role": person["role"],
        }));
    }
    sqlx::query(
        "UPDATE deal_steps SET notified_at=now(),revision=revision+1,updated_at=now() WHERE deal_id=$1 AND step=$2",
    )
    .bind(deal_id)
    .bind(n)
    .execute(&mut *tx)
    .await?;
    db::audit(
        &mut tx,
        c.actor.id,
        "deal.step.notify",
        &deal_id.to_string(),
        json!({"step":n,"recipients":notified}),
        c.ip,
    )
    .await?;
    tx.commit().await?;
    let mut payload = load_steps(c, deal_id).await?;
    payload["notified"] = json!(notified);
    Ok(payload)
}

async fn archive(c: &RequestContext<'_>, deal_id: Uuid) -> Result<Value> {
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let deal = deal_for_update(&mut tx, deal_id).await?;
    if !deal["archived_at"].is_null() {
        return Err(ApiError::invalid("Сделка уже в архиве"));
    }
    let missing: Option<i16> = sqlx::query_scalar(
        "SELECT s::smallint FROM generate_series(1,12) s
         WHERE NOT EXISTS (
           SELECT 1 FROM deal_steps st WHERE st.deal_id=$1 AND st.step=s AND st.status='completed'
         ) ORDER BY s LIMIT 1",
    )
    .bind(deal_id)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(n) = missing {
        return Err(ApiError::conflict(format!(
            "Нельзя закрыть сделку: не заполнен шаг {} «{}». Пропущенные шаги нужно закрыть.",
            n,
            STEP_NAMES[(n - 1) as usize]
        )));
    }
    sqlx::query(
        "UPDATE deals SET stage='closed',closed_at=COALESCE(closed_at,now()),archived_at=now(),updated_at=now(),revision=revision+1
         WHERE id=$1",
    )
    .bind(deal_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE followup_tasks SET status='done',completed_at=now(),revision=revision+1 WHERE deal_id=$1 AND status='open'",
    )
    .bind(deal_id)
    .execute(&mut *tx)
    .await?;
    db::audit(
        &mut tx,
        c.actor.id,
        "deal.archive",
        &deal_id.to_string(),
        json!({}),
        c.ip,
    )
    .await?;
    tx.commit().await?;
    load_steps(c, deal_id).await
}
