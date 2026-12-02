use crate::Host;
use chrono::{Duration, Utc};
use serde_json::{Value, json};
use std::time::Duration as Timeout;

const CITY_URL: &str =
    "https://srv02.tkblack.ru/bitrix/tkblack/api/ATI/autocompleteCities/index.php";
const QUOTE_URL: &str =
    "https://srv02.tkblack.ru/bitrix/tkblack/api/ATI/directionsAti/getDirectionInfo.php";

#[derive(Clone, serde::Deserialize, serde::Serialize)]
#[serde(default)]
pub(super) struct Params {
    pub vehicle: String,
    pub tonnage: f64,
    pub with_vat: bool,
}

impl Default for Params {
    fn default() -> Self {
        Self {
            vehicle: "tent".into(),
            tonnage: 20.,
            with_vat: true,
        }
    }
}

impl Params {
    pub fn validated(self) -> crate::error::Result<Self> {
        if !matches!(
            self.vehicle.as_str(),
            "tent" | "close" | "ref" | "iso" | "open"
        ) || !self.tonnage.is_finite()
            || !(0.5..=40.).contains(&self.tonnage)
        {
            return Err(crate::error::ApiError::invalid(
                "Укажите тип машины и грузоподъёмность от 0,5 до 40 т.",
            ));
        }
        Ok(self)
    }
}

fn norm(value: &str) -> String {
    value
        .trim()
        .trim_start_matches("г. ")
        .to_lowercase()
        .replace('ё', "е")
}

async fn city(host: &Host, name: &str) -> std::result::Result<Value, &'static str> {
    let value: Value = host
        .client
        .get(CITY_URL)
        .timeout(Timeout::from_secs(8))
        .query(&[("prefix", name), ("region", "1")])
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| "VIP-калькулятор не ответил.")?
        .json()
        .await
        .map_err(|_| "VIP-калькулятор вернул неизвестный формат.")?;
    select_city(&value, name)
}

fn select_city(value: &Value, name: &str) -> std::result::Result<Value, &'static str> {
    let name = norm(name);
    let matches: Vec<_> = value["suggestions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|option| {
            option["city"]["id"].as_i64().is_some_and(|id| id > 0)
                && option["country"]["id"] == 1
                && (option["city"]["name"]
                    .as_str()
                    .is_some_and(|s| norm(s) == name)
                    || option["address"]
                        .as_str()
                        .is_some_and(|s| norm(s.trim_end_matches(", Россия")) == name))
        })
        .collect();
    let exact: Vec<_> = matches
        .iter()
        .copied()
        .filter(|option| {
            option["address"]
                .as_str()
                .is_some_and(|address| norm(address.trim_end_matches(", Россия")) == name)
        })
        .collect();
    if let [city] = exact.as_slice() {
        return Ok((*city).clone());
    }
    match matches.as_slice() {
        [city] => Ok((*city).clone()),
        [] => Err("VIP-калькулятор не нашёл точного совпадения. Уточните город."),
        _ => Err("Найдено несколько городов. Уточните город и регион через запятую."),
    }
}

pub(super) async fn quote(host: &Host, from: &str, to: &str, params: &Params) -> Value {
    if !host.config.source_access {
        return json!({"state":"unavailable","message":"Внешние расчёты отключены на этом хосте."});
    }
    let (from, to) = tokio::join!(city(host, from), city(host, to));
    let (from, to) = match (from, to) {
        (Ok(f), Ok(t)) => (f, t),
        (Err(error), _) | (_, Err(error)) => return json!({"state":"unavailable","message":error}),
    };
    let points = json!([from["geo_point"], to["geo_point"]]);
    let today = (Utc::now() + Duration::hours(3)).date_naive();
    let query = json!({"CarType":params.vehicle,"DateFrom":today-Duration::days(14),"DateTo":today,
        "From":{"CityId":from["city"]["id"]},"To":{"CityId":to["city"]["id"]},"RoundTrip":false,
        "Tonnage":params.tonnage,"WithNds":params.with_vat,"Frequency":"day"});
    let response = host
        .client
        .post(QUOTE_URL)
        .timeout(Timeout::from_secs(12))
        .form(&[("postFields", query.to_string())])
        .send()
        .await;
    let response = match response.and_then(reqwest::Response::error_for_status) {
        Ok(v) => v.json::<Value>().await.ok(),
        Err(_) => None,
    };
    let Some(response) = response else {
        return json!({"state":"unavailable","message":"Ответ от VIP-калькулятора не получен.","points":points});
    };
    let sample = response["Data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| {
            let date =
                chrono::NaiveDate::parse_from_str(row["DateTo"].as_str()?, "%Y-%m-%d").ok()?;
            let amount = row["PricesInRub"]["AveragePrice"].as_f64()?;
            if date > today || amount <= 0. {
                return None;
            }
            Some((date, row))
        })
        .max_by_key(|(date, _)| *date);
    let Some((date, row)) = sample else {
        return json!({"state":"no_data","message":"На выбранные параметры пока нет ставки в VIP-калькуляторе.","points":points});
    };
    json!({"state":"available","source":"VIP-калькулятор ТК Блэк","url":"https://tkblack.ru/calculator/",
        "date":date,"age_days":(today-date).num_days(),"updated_at":Utc::now(),"with_vat":response["WithNDS"].as_bool().unwrap_or(params.with_vat),
        "amount":row["PricesInRub"]["AveragePrice"],"min":row["PricesInRub"]["BottomPrice"],
        "max":row["PricesInRub"]["UpperPrice"],"samples":row["LoadsCount"],"distance_km":response["Distance"],
        "points":points})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_address_distinguishes_city_from_namesake_villages() {
        let options = json!({"suggestions":[
            {"country":{"id":1},"city":{"id":1,"name":"Москва"},"address":"Москва, Россия"},
            {"country":{"id":1},"city":{"id":2,"name":"Москва"},"address":"Москва д., Тверская область, Россия"},
        ]});
        assert_eq!(select_city(&options, "Москва").unwrap()["city"]["id"], 1);
    }
}
