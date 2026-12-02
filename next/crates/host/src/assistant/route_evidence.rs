use crate::Host;
use chrono::Utc;
use serde_json::{Value, json};
use std::time::Duration;

const ANADYR_PORT: &str = "https://morport-anadyr.ru/terminals/anadyr";
const CHUKOTKA_LINE: &str = "https://www.fesco.ru/ru/clients/container/line/fadl/";

pub(super) fn chukotka_line(from: &str, to: &str) -> bool {
    fn city(value: &str) -> String {
        let value = value
            .split(',')
            .next()
            .unwrap_or_default()
            .trim()
            .to_lowercase();
        value.trim_start_matches("г. ").to_owned()
    }
    let from = city(from);
    let to = city(to);
    let port = |city: &str| matches!(city, "анадырь" | "эгвекинот");
    // A local leg within Chukotka requires its own feasibility check.
    !port(&from) && port(&to)
}

async fn page_contains(host: &Host, url: &str, terms: &[&str]) -> Option<()> {
    let response = host
        .client
        .get(url)
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?;
    let page = response.text().await.ok()?.to_lowercase();
    terms.iter().all(|term| page.contains(term)).then_some(())
}

pub(super) async fn shipping(host: &Host, from: &str, to: &str) -> Value {
    if !chukotka_line(from, to) {
        return Value::Null;
    }
    let (port_checked, carrier_checked) = if host.config.source_access {
        tokio::join!(
            page_contains(host, ANADYR_PORT, &["анадыр", "навигац"]),
            page_contains(host, CHUKOTKA_LINE, &["владивосток", "анадыр", "эгвекинот"])
        )
    } else {
        (None, None)
    };
    json!({
        "via":"Владивосток",
        "note":"Для магистральной доставки на Чукотку проверьте морское плечо через Владивосток и местную доставку после выгрузки. Уточните навигацию, ближайший рейс и приём генерального груза по его размерам.",
        "sources":[
            {"label":"Прямая Чукотская линия FESCO","url":CHUKOTKA_LINE,
             "checked_at":carrier_checked.map(|()| Utc::now())},
            {"label":"Анадырский морской порт","url":ANADYR_PORT,
             "checked_at":port_checked.map(|()| Utc::now())}
        ]
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mainland_to_anadyr_has_an_intermodal_candidate() {
        assert!(chukotka_line("Симферополь", "Анадырь"));
        assert!(!chukotka_line("Москва", "Новосибирск"));
        assert!(!chukotka_line("Анадырь", "Эгвекинот"));
    }
}
