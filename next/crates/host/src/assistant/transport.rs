use super::{external_rates, loading::Cargo, provider, route_evidence, vip};
use crate::{RequestContext, db, error::Result, rates};
use serde::Deserialize;
use serde_json::{Value, json};

pub(super) async fn compare(
    c: &RequestContext<'_>,
    from: &str,
    to: &str,
    params: vip::Params,
    cargo: Option<&Cargo>,
) -> Result<Value> {
    let example = cargo.and_then(Cargo::example);
    let specialized = cargo.is_some_and(|cargo| cargo.missing().is_none()) && example.is_none();
    let multimodal = route_evidence::chukotka_line(from, to);
    let (vip, saved) = tokio::join!(
        async {
            if multimodal {
                json!({"state":"not_applicable","message":"Проверяю маршрут по участкам. Сквозная автомобильная ставка здесь не подходит."})
            } else if specialized {
                json!({"state":"not_applicable","message":"Параметры груза выходят за рамки стандартных примеров погрузки. Нужна оценка под выбранную технику."})
            } else {
                vip::quote(c.host, from, to, &params).await
            }
        },
        records(c, from, to, cargo)
    );
    let (quotes, carriers) = saved?;
    Ok(
        json!({"state":"transport","origin":from,"destination":to,"quotes":quotes,
        "vip":vip,"params":params,"cargo":cargo,"example":example,"multimodal":multimodal,
        "vehicle_fit":if specialized {"special_equipment"}else if example.is_some(){"fits_standard_template"}else{"unknown"},
        "carriers":carriers,"actions":[{"kind":"view","id":"pack","label":"Открыть редактор погрузки"}]}),
    )
}

async fn records(
    c: &RequestContext<'_>,
    from: &str,
    to: &str,
    cargo: Option<&Cargo>,
) -> Result<(Vec<Value>, Vec<Value>)> {
    let mut tx = db::transaction(&c.host.pool, Some(c.actor), false).await?;
    let quotes=rates::quotes(&mut tx,c.actor.id,from,to,"").await?.into_iter().take(8).map(|q|json!({
        "origin":q["origin"],"destination":q["destination"],"amount_rub":q["amount_rub"],
        "vehicle":q["vehicle"],"vehicle_type":q["vehicle_type"],"source":q["source"],"as_of":q["as_of"],
        "valid_until":q["valid_until"],"freshness":q["freshness"]["label"],"vat":q["vat"],"vat_rate":q["vat_rate"],
        "carrier_name":q["carrier_name"],"pricing_basis":q["pricing_basis"],
    })).collect();
    let entries:Vec<Value>=sqlx::query_scalar(
       "SELECT jsonb_build_object('id',id,'label',name,'fleet',vehicles)
        FROM carriers WHERE position(lower($1) in lower(routes||' '||regions))>0
          AND position(lower($2) in lower(routes||' '||regions))>0 ORDER BY lower(name),id LIMIT 60"
    ).bind(from).bind(to).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    let carriers = entries
        .into_iter()
        .filter_map(|row| {
            let fleet = row["fleet"].as_array();
            let matches: Vec<_> = fleet
                .into_iter()
                .flatten()
                .filter(|car| {
                    cargo
                        .filter(|cargo| cargo.missing().is_none())
                        .is_none_or(|cargo| {
                            let dims = |key: &str| {
                                car[key]
                                    .as_u64()
                                    .and_then(|v| u32::try_from(v).ok())
                                    .unwrap_or_default()
                            };
                            cargo.fits(
                                dims("length_mm"),
                                dims("width_mm"),
                                dims("height_mm"),
                                car["payload_kg"].as_f64().unwrap_or_default(),
                            )
                        })
                })
                .collect();
            if matches.is_empty() && cargo.is_some_and(|cargo| cargo.missing().is_none()) {
                return None;
            }
            Some(json!({"id":row["id"],"label":row["label"],"vehicles":matches.len()}))
        })
        .take(8)
        .collect();
    Ok((quotes, carriers))
}

#[derive(Deserialize)]
struct Advice {
    reply: String,
    question: Option<String>,
    question_field: Option<String>,
}

impl Advice {
    fn follow_up(&self, cargo: &Value, details: &Value) -> Option<&str> {
        let missing = match self.question_field.as_deref()? {
            "weight" => cargo["weight_kg"].is_null(),
            "transshipment" => details["allow_transshipment"].is_null(),
            "deadline" => details["deliver_by"].is_null(),
            "packing" | "loading_access" | "delivery_address" => true,
            _ => false,
        };
        self.question.as_deref().filter(|_| missing)
    }
}

async fn compact_quote(c: &RequestContext<'_>, trip: &Value, from: &str, to: &str) -> Value {
    if trip["multimodal"] == true {
        return Value::Null;
    }
    let example = &trip["example"];
    let requested =
        serde_json::from_value::<vip::Params>(trip["params"].clone()).unwrap_or_default();
    if let Some(tonnage) = example["tonnage"].as_f64() {
        let params = vip::Params {
            vehicle: "close".into(),
            tonnage,
            with_vat: requested.with_vat,
        };
        let rate = if tonnage == requested.tonnage && requested.vehicle == "close" {
            trip["vip"].clone()
        } else {
            vip::quote(c.host, from, to, &params).await
        };
        json!({"tonnage":tonnage,"rate":rate})
    } else {
        Value::Null
    }
}

pub(super) async fn review(
    c: &RequestContext<'_>,
    question: &str,
    trip: &Value,
    dialogue: &[Value],
) -> Result<Value> {
    let from = trip["origin"].as_str().unwrap_or_default();
    let to = trip["destination"].as_str().unwrap_or_default();
    let example = &trip["example"];
    let cargo: Option<Cargo> = serde_json::from_value(trip["cargo"].clone()).ok();
    let weight_missing = trip["cargo"].is_object() && trip["cargo"]["weight_kg"].is_null();
    let transfers = trip["details"]["allow_transshipment"].as_bool();
    let recommend = trip["recommend"].as_bool().unwrap_or(cargo.is_some());
    let multimodal = trip["multimodal"] == true;
    let special_equipment = trip["vehicle_fit"] == "special_equipment";
    let (compact, pecom, orders, shipping) = tokio::join!(
        compact_quote(c, trip, from, to),
        external_rates::pecom(
            c.host,
            from,
            to,
            cargo.as_ref(),
            transfers == Some(false),
            multimodal
        ),
        external_rates::public_orders(c.host, from, to),
        route_evidence::shipping(c.host, from, to),
    );
    let sources = json!({
        "откуда":trip["origin"],"куда":trip["destination"],"груз":trip["cargo"],
        "вместимость_типовой_машины":trip["vehicle_fit"],
        "запрошенный_класс_машины":trip["params"],"рыночный_ориентир_VIP":trip["vip"]["state"],
        "рыночный_ориентир_на_фургон":compact["rate"]["state"],
        "сборный_тариф_ПЭК":pecom["state"], "срок_ПЭК_дней":pecom["delivery_days"],
        "открытые_заявки_на_маршруте":orders["state"],
        "есть_совпадения_по_перевозчикам":trip["carriers"].as_array().is_some_and(|rows|!rows.is_empty()),
        "тип_техники_по_примеру":example["vehicle_label"],
        "условия_рейса":trip["details"],"морское_плечо":shipping["note"],
    });
    let advice = if recommend {
        let history = if dialogue.last().and_then(|v| v["message"].as_str()) == Some(question) {
            &dialogue[..dialogue.len() - 1]
        } else {
            dialogue
        };
        let input = json!({"запрос":question,"источники":sources,"диалог":history});
        match advise(&input).await {
            Ok(answer) => Some(answer),
            Err(error) => {
                tracing::warn!(reason=%error, "Пояснение к маршруту не получено");
                None
            }
        }
    } else {
        None
    };
    let question = if weight_missing && transfers != Some(false) && !multimodal {
        Some("Сколько весит одно грузовое место в упаковке?")
    } else {
        advice
            .as_ref()
            .and_then(|a| a.follow_up(&trip["cargo"], &trip["details"]))
    };
    Ok(
        json!({"state":"transport-review","text":advice.as_ref().map(|a| a.reply.as_str()),
        "follow_up":question,"shipping":shipping,"transfer_conflict":multimodal && transfers == Some(false),
        "reply_unavailable":recommend && advice.is_none(),
        "special_equipment":special_equipment,
        "compact":compact,"example":example,"weight_missing":weight_missing,
        "market":{"pecom":pecom,"orders":orders},
        "packing_note":if example.is_object(){"Ставьте места по маркировке упаковки. В примере они стоят в один ярус; условия крепления согласуйте до подачи машины."}else{""}}),
    )
}

async fn advise(input: &Value) -> Result<Advice> {
    let mut answer = provider::ask::<Advice>(
        concat!(
            "Ответь коллеге-логисту на последний вопрос по-русски в одном-двух абзацах до 650 знаков. ",
            "Обоснуй решение для конкретного груза и маршрута и предложи следующий шаг. ",
            "Не повторяй уже отвеченное и не спрашивай повторно известные параметры. ",
            "Если маршрут требует морского плеча, не предлагай сквозную автоперевозку; раздели участки и не обещай принятия груза. ",
            "special_equipment означает, что типовые схемы не подходят. fits_standard_template означает, что груз помещается в типовой кузов по проверенной схеме. ",
            "Не придумывай ограничения по высоте, объёму и массе и не утверждай, что груз не помещается, если есть подходящая схема. ",
            "Без подтверждения от сотрудника или источника не объявляй обязательным прямой рейс, запрет перегрузки или невозможность сборной доставки по одному объёму. ",
            "Если сборный тариф пока требует массы, предложи уточнить массу и условия обращения с грузом. Успешный расчёт тарифа не подтверждает приём груза и наличие машины. ",
            "Запрет перегрузок и срок учитывай как ограничения, не изменяй их самостоятельно. ",
            "Суммы приложение покажет отдельно. Не придумывай цены, расписание, наличие техники или гарантии. ",
            "Называй конкретные порты, дороги и участки только если они есть в фактах. Запасной вариант без проверенного маршрута формулируй как запрос перевозчику о выполнимости. ",
            "Верни JSON: reply (русский текст без Markdown), question (null или один вопрос о недостающих данных), ",
            "question_field (null, weight, deadline, transshipment, packing, loading_access, delivery_address). ",
            "Вопрос касается ровно одного неизвестного параметра и заканчивается вопросительным знаком."
        ),
        input, 360,
    ).await?;
    answer.reply = answer.reply.trim().chars().take(1500).collect();
    if answer.reply.is_empty() {
        return Err(provider::unavailable("Модель вернула пустой ответ."));
    }
    answer.question = answer
        .question
        .filter(|text| text.trim_end().ends_with('?') && text.chars().count() <= 225);
    Ok(answer)
}

pub(super) async fn discuss(
    message: &str,
    route: &Value,
    dialogue: &[Value],
    evidence: &Value,
) -> Result<Value> {
    let answer = advise(&json!({
        "запрос":message, "рейс":route, "диалог":dialogue, "ранее_проверенные_источники":evidence,
        "запрос_о_прошлом_расчёте":true,
    }))
    .await?;
    Ok(json!({"state":"transport-dialogue","text":answer.reply,
        "follow_up":answer.follow_up(&route["cargo"],&route["details"])}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follow_up_respects_confirmed_cargo_details() {
        let advice = Advice {
            reply: "Данные получены.".into(),
            question: Some("Какова масса в упаковке?".into()),
            question_field: Some("weight".into()),
        };
        assert!(
            advice
                .follow_up(&json!({"weight_kg":2000}), &Value::Null)
                .is_none()
        );
        assert!(
            advice
                .follow_up(&json!({"weight_kg":null}), &Value::Null)
                .is_some()
        );
    }
}
