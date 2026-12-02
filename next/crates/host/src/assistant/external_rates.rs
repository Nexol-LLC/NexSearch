use super::loading::Cargo;
use crate::Host;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;

const OPEN_ORDERS: &str = "https://loads.cargorun.ru/openOrders";
const OPEN_ORDERS_API: &str = "https://loads.cargorun.ru/api/PublicOrders/GetList";
const PEC: &str = "https://pecom.ru/services-are/shipping-request/";
const PEC_TOWNS: &str = "https://calc.pecom.ru/ru/calc/towns.php";
const PEC_CALC: &str = "https://calc.pecom.ru/bitrix/components/pecom/calc/ajax.php";

async fn get(host: &Host, url: &str, params: &[(String, String)]) -> Option<Value> {
    host.client
        .get(url)
        .query(params)
        .timeout(Duration::from_secs(9))
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .json()
        .await
        .ok()
}

fn result(source: &str, url: &str, state: &str, message: &str) -> Value {
    json!({"source":source,"url":url,"state":state,"message":message,"checked_at":Utc::now()})
}

fn norm(value: &str) -> String {
    let value = value.trim().to_lowercase().replace('ё', "е");
    ["г. ", "г ", "город "]
        .iter()
        .find_map(|prefix| value.strip_prefix(prefix))
        .unwrap_or(&value)
        .to_owned()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PublicOrder {
    id: u64,
    order_cost: Option<f64>,
    access_type: u32,
    visible_for_organizations_ids: Vec<Value>,
    address_from: String,
    address_to: String,
    load_start: DateTime<Utc>,
    load_finish: Option<DateTime<Utc>>,
    offers_fix_at: Option<DateTime<Utc>>,
    #[serde(default)]
    trailer_type_names: Vec<String>,
}

fn public_rows(data: Vec<Value>, from: &str, to: &str, now: DateTime<Utc>) -> Vec<Value> {
    let matches_city =
        |address: &str, city: &str| address.split(',').any(|part| norm(part) == city);
    data.into_iter()
        .filter_map(|row| serde_json::from_value::<PublicOrder>(row).ok())
        .filter_map(|row| {
            let amount = row.order_cost.filter(|&amount| amount > 0. && amount < 1e9)?;
            if row.id == 0
                || row.access_type != 10
                || !row.visible_for_organizations_ids.is_empty()
                || row.load_finish.unwrap_or(row.load_start) < now
                || row.offers_fix_at.is_some_and(|date| date < now)
                || !matches_city(&row.address_from, from)
                || !matches_city(&row.address_to, to)
            {
                return None;
            }
            Some(json!({"amount":amount,"loading_at":row.load_start,"url":format!("{OPEN_ORDERS}/{}",row.id),
              "vehicle":row.trailer_type_names.into_iter().take(3).collect::<Vec<_>>().join(", ")}))
        }).take(6).collect()
}

pub(super) async fn public_orders(host: &Host, from: &str, to: &str) -> Value {
    const SOURCE: &str = "CARGO.RUN";
    if !host.config.source_access {
        return result(
            SOURCE,
            OPEN_ORDERS,
            "disabled",
            "Внешние источники отключены на хосте.",
        );
    }
    let from = norm(from);
    let to = norm(to);
    let from_query = from.replace('\'', "''");
    let to_query = to.replace('\'', "''");
    let query = [
        ("$top".into(), "45".into()),
        (
            "$filter".into(),
            format!(
                "contains(tolower(addressFrom),'{from_query}') and contains(tolower(addressTo),'{to_query}')"
            ),
        ),
    ];
    let Some(data) = get(host, OPEN_ORDERS_API, &query)
        .await
        .and_then(|mut value| serde_json::from_value::<Vec<Value>>(value["data"].take()).ok())
    else {
        return result(
            SOURCE,
            OPEN_ORDERS,
            "unavailable",
            "Не удалось проверить открытые заявки.",
        );
    };
    let orders = public_rows(data, &from, &to, Utc::now());
    if orders.is_empty() {
        return result(
            SOURCE,
            OPEN_ORDERS,
            "no_data",
            "Действующих заявок с бюджетом для этой пары городов в выдаче нет.",
        );
    }
    let mut found = result(
        SOURCE,
        OPEN_ORDERS,
        "available",
        "Бюджеты открытых заявок на этом направлении, с НДС.",
    );
    found["orders"] = json!(orders);
    found
}

fn pec_town(towns: &Value, name: &str) -> Option<i64> {
    let name = norm(name);
    let mut matches = towns
        .as_object()?
        .values()
        .filter_map(Value::as_object)
        .flat_map(|region| region.iter())
        .filter(|(_, city)| city.as_str().is_some_and(|city| norm(city) == name))
        .filter_map(|(id, _)| id.parse().ok());
    let first = matches.next()?;
    matches.all(|id: i64| id == first).then_some(first)
}

fn amount(value: &Value) -> Option<f64> {
    let value = value.as_f64().or_else(|| value.as_str()?.parse().ok())?;
    (value.is_finite() && (0. ..1e9).contains(&value)).then_some(value)
}

fn kopecks(value: f64) -> f64 {
    (value * 100.).round() / 100.
}

pub(super) async fn pecom(
    host: &Host,
    from: &str,
    to: &str,
    cargo: Option<&Cargo>,
    direct: bool,
    multimodal: bool,
) -> Value {
    const SOURCE: &str = "ПЭК";
    let status = |state, message| result(SOURCE, PEC, state, message);
    if !host.config.source_access {
        return status("disabled", "Внешние источники отключены на хосте.");
    }
    if multimodal {
        return status(
            "not_applicable",
            "Автомобильный расчёт не покрывает морской участок.",
        );
    }
    if direct {
        return status(
            "not_applicable",
            "Сборный тариф не подходит при запрете перегрузок.",
        );
    }
    let Some(cargo) = cargo else {
        return status(
            "needs_cargo",
            "Для расчёта сборной доставки нужны габариты, количество и масса мест.",
        );
    };
    let (Some(n), Some(l), Some(w), Some(h)) = (
        cargo.quantity,
        cargo.length_mm,
        cargo.width_mm,
        cargo.height_mm,
    ) else {
        return status(
            "needs_cargo",
            "Для расчёта сборной доставки нужны габариты и количество мест.",
        );
    };
    let Some(kg) = cargo.weight_kg else {
        return status(
            "needs_weight",
            "ПЭК рассчитает доставку после уточнения массы одного места.",
        );
    };
    if !(1..=30).contains(&n) {
        return status(
            "not_applicable",
            "Для расчёта партии более 30 мест укажите груз непосредственно в калькуляторе ПЭК.",
        );
    }
    let Some(towns) = get(host, PEC_TOWNS, &[]).await else {
        return status(
            "unavailable",
            "Не удалось загрузить справочник городов ПЭК.",
        );
    };
    let (Some(from), Some(to)) = (pec_town(&towns, from), pec_town(&towns, to)) else {
        return status("needs_city", "ПЭК не определил пару городов однозначно.");
    };
    let [l, w, h] = [l, w, h].map(|mm| f64::from(mm) / 1000.);
    // Request protective packing as a separate component. Use the carrier's
    // oversized tariff when applicable, rather than assuming a standard rate.
    let fields = [
        w.to_string(),
        l.to_string(),
        h.to_string(),
        (l * w * h).to_string(),
        kg.to_string(),
        "1".into(),
        "1".into(),
    ];
    let mut params = vec![
        ("take[town]".into(), from.to_string()),
        ("deliver[town]".into(), to.to_string()),
    ];
    for index in 0..n {
        let key = format!("places[{index}][]");
        params.extend(fields.iter().map(|value| (key.clone(), value.clone())));
    }
    let Some(quote) = get(host, PEC_CALC, &params).await else {
        return status("unavailable", "Калькулятор ПЭК не ответил.");
    };
    if !quote.is_object() {
        return status("unavailable", "Калькулятор ПЭК вернул неизвестный формат.");
    }
    let Some(linehaul) = amount(&quote["autonegabarit"][2])
        .or_else(|| amount(&quote["auto"][2]))
        .filter(|&n| n > 0.)
    else {
        return status(
            "no_data",
            "ПЭК не вернул расчёт для указанных параметров и направления.",
        );
    };
    let packing = amount(&quote["ADD"]["3"]).or_else(|| amount(&quote["ADD"][2]));
    let terminal = kopecks(linehaul + packing.unwrap_or_default());
    let door = amount(&quote["take"][2])
        .zip(amount(&quote["deliver"][2]))
        .map(|(pickup, delivery)| kopecks(terminal + pickup + delivery));
    let mut found = status(
        "available",
        "Предварительный расчёт сборной доставки по указанному грузу.",
    );
    found["terminal_amount"] = json!(terminal);
    found["door_amount"] = json!(door);
    found["packing_amount"] = json!(packing);
    found["delivery_days"] = json!(quote["periods_days"].as_str().filter(|s| {
        s.len() <= 25
            && s.chars()
                .all(|ch| ch.is_ascii_digit() || matches!(ch, ' ' | '-' | '–'))
    }));
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn public_rates_exclude_expired_private_and_nearby_destinations() {
        let row = json!({"id":5,"orderCost":42000,"accessType":10,
            "visibleForOrganizationsIds":[],"addressFrom":"Россия, г Москва",
            "addressTo":"Россия, г Новосибирск, ул. Ленина","loadStart":"2032-11-20T10:00:00+03:00"});
        let mut nearby = row.clone();
        nearby["addressTo"] = json!("посёлок Садовый, Новосибирская область");
        let mut private = row.clone();
        private["visibleForOrganizationsIds"] = json!([37]);
        let mut expired = row.clone();
        expired["offersFixAt"] = json!("2032-11-19T09:30:00+03:00");
        let now = "2032-11-19T08:00:00Z".parse().unwrap();
        let selected = public_rows(
            vec![nearby, private, expired, row],
            "москва",
            "новосибирск",
            now,
        );
        assert_eq!(selected.len(), 1);
        assert_eq!(selected[0]["amount"], 42000.);
    }

    #[test]
    fn pec_city_lookup_preserves_signed_ids_and_rejects_ambiguity() {
        let towns = json!({"Первый":{"-446":"Москва","45":"Лесной"},
                          "Второй":{"-461":"Новосибирск","49":"Лесной"}});
        assert_eq!(pec_town(&towns, "г. Москва"), Some(-446));
        assert_eq!(pec_town(&towns, "Лесной"), None);
    }
}
