use crate::{RequestContext, db, error::Result, verification};
use serde_json::{Value, json};

pub(super) async fn overview(c: &RequestContext<'_>, mine: bool) -> Result<Value> {
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let clients:Vec<Value>=sqlx::query_scalar(
        "SELECT jsonb_build_object('name',co.name,'id',co.id,'stage',cl.stage,
         'owner',e.first_name||' '||e.last_name,'total',count(*) OVER())
         FROM employee_clients cl JOIN companies co ON co.id=cl.company_id JOIN employees e ON e.id=cl.employee_id
         WHERE cl.active AND (NOT $2 OR cl.employee_id=$1)
         ORDER BY cl.created_at DESC,co.id LIMIT 12",
    ).bind(c.actor.id).bind(mine).fetch_all(&mut *tx).await?;
    let stages: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('stage',cl.stage,'count',count(*))
         FROM employee_clients cl WHERE cl.active AND (NOT $2 OR cl.employee_id=$1)
         GROUP BY cl.stage ORDER BY count(*) DESC,cl.stage LIMIT 12",
    )
    .bind(c.actor.id)
    .bind(mine)
    .fetch_all(&mut *tx)
    .await?;
    let tasks:Vec<Value>=sqlx::query_scalar(
        "WITH tasks AS (
           SELECT t.id,t.title,t.due_at,e.first_name||' '||e.last_name AS owner,
           CASE WHEN t.due_at<now() THEN 'overdue' WHEN (t.due_at AT TIME ZONE 'Europe/Moscow')::date=(now() AT TIME ZONE 'Europe/Moscow')::date THEN 'today' ELSE 'upcoming' END AS period
           FROM followup_tasks t JOIN employees e ON e.id=t.employee_id
           WHERE t.status='open' AND (NOT $2 OR t.employee_id=$1)
         ), ranked AS (
           SELECT *, count(*) OVER(PARTITION BY period) AS total,
           row_number() OVER(PARTITION BY period ORDER BY due_at,id) AS rank FROM tasks
         )
         SELECT to_jsonb(ranked)-'rank' FROM ranked WHERE rank<=8 ORDER BY due_at,id",
    ).bind(c.actor.id).bind(mine).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    let scope = if mine || !c.actor.leader() {
        "Мои клиенты и задачи"
    } else if c.actor.role == "director" {
        "Клиенты и задачи компании"
    } else {
        "Клиенты и задачи отдела"
    };
    Ok(
        json!({"state":"overview","title":scope,"personal":mine||!c.actor.leader(),"client_count":clients.first().and_then(|v|v["total"].as_i64()).unwrap_or(0),
        "clients":clients,"stages":stages,"tasks":tasks,
        "actions":[{"kind":"view","id":"clients","label":"Клиентская база"},{"kind":"view","id":"tasks","label":"Все задачи"}]}),
    )
}

pub(super) async fn inn(c: &RequestContext<'_>, inn: &str) -> Result<Value> {
    let matches = super::context::find(c, inn, false).await?;
    if let Some(item) = matches.first().filter(|item| item["inn"] == inn) {
        let company = super::context::company(c, db::id(item, "id")?).await?;
        return Ok(
            json!({"state":"registry","company":company_fields(&company,"NexSearch"),
                         "actions":[{"kind":"company","id":company["id"],"label":"Открыть карточку"}]}),
        );
    }
    let item = verification::verify(c.host, inn, false).await?;
    Ok(
        json!({"state":"registry","company":company_fields(&item,"Чекко / ФНС"),
        "text":"Сведения из внешнего реестра. Для добавления откройте поиск по ИНН.",
        "actions":[{"kind":"inn","id":inn,"label":"Открыть поиск по ИНН"}]}),
    )
}

fn company_fields(value: &Value, source: &str) -> Value {
    json!({"id":value["id"],"name":value["name"],"inn":value["inn"],"ogrn":value["ogrn"],"region":value["region"],
      "address":value["legal_address"].as_str().or(value["address"].as_str()),"director":value["director"],
      "activity":value["activity"],"status":value["status"],"active":value["verification"]["active"],
      "source":source})
}
