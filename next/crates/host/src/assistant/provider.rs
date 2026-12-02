use crate::error::{ApiError, Result};
use axum::http::StatusCode;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::{env, sync::LazyLock, time::Duration};
use url::{Host, Url};

const DEFAULT_URL: &str = "http://127.0.0.1:8080/v1";

fn local_url(url: &Url) -> bool {
    match url.host() {
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        _ => false,
    }
}

struct Provider {
    client: reqwest::Client,
    endpoint: Url,
    model: String,
    token: Option<String>,
    strata: bool,
}

static PROVIDER: LazyLock<std::result::Result<Provider, &'static str>> =
    LazyLock::new(Provider::from_environment);

pub(super) fn unavailable(message: &str) -> ApiError {
    ApiError(StatusCode::SERVICE_UNAVAILABLE, message.into())
}

pub(crate) fn enabled() -> bool {
    env::var("NEXSEARCH_ASSISTANT").as_deref() == Ok("1")
        || env::var("NEXSEARCH_TASK_ASSISTANT").as_deref() == Ok("1")
}

impl Provider {
    fn from_environment() -> std::result::Result<Self, &'static str> {
        let base = env::var("NEXSEARCH_ASSISTANT_URL").unwrap_or_else(|_| DEFAULT_URL.into());
        let mut endpoint = Url::parse(&base).map_err(|_| "Проверьте адрес модели на хосте.")?;
        let local = local_url(&endpoint);
        if !matches!(endpoint.scheme(), "http" | "https")
            || endpoint.host().is_none()
            || !endpoint.username().is_empty()
            || endpoint.password().is_some()
            || endpoint.query().is_some()
            || endpoint.fragment().is_some()
        {
            return Err("Проверьте адрес модели на хосте.");
        }
        if !local
            && (endpoint.scheme() != "https"
                || env::var("NEXSEARCH_ASSISTANT_ALLOW_REMOTE").as_deref() != Ok("1"))
        {
            return Err("Для внешней модели нужны HTTPS и разрешение администратора хоста.");
        }
        let path = format!("{}/chat/completions", endpoint.path().trim_end_matches('/'));
        endpoint.set_path(&path);
        let model = env::var("NEXSEARCH_ASSISTANT_MODEL").unwrap_or_else(|_| "strata".into());
        if model.trim().is_empty() {
            return Err("Укажите модель в настройках хоста.");
        }
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(4))
            .timeout(Duration::from_secs(40))
            .build()
            .map_err(|_| "Не удалось настроить подключение к модели.")?;
        Ok(Self {
            client,
            endpoint,
            model,
            token: env::var("NEXSEARCH_ASSISTANT_API_KEY")
                .ok()
                .filter(|v| !v.is_empty()),
            strata: env::var("NEXSEARCH_ASSISTANT_STRATA").is_ok_and(|v| v == "1")
                || base == DEFAULT_URL,
        })
    }
}

pub(super) async fn ask<T: DeserializeOwned>(
    system: &str,
    input: &Value,
    max_tokens: u32,
) -> Result<T> {
    complete(system, json!(input.to_string()), max_tokens, false).await
}

pub(super) fn mail_context_allowed() -> bool {
    PROVIDER.as_ref().is_ok_and(|provider| {
        local_url(&provider.endpoint)
            || env::var("NEXSEARCH_ASSISTANT_ALLOW_REMOTE_MAIL").as_deref() == Ok("1")
    })
}

pub(crate) async fn inspect_document<T: DeserializeOwned>(
    system: &str,
    data_url: &str,
) -> Result<T> {
    if !enabled() {
        return Err(unavailable(
            "На хосте не включено распознавание документов.",
        ));
    }
    complete(
        system,
        json!([
            {"type":"text","text":"Определи вид по содержимому документа. Верни только JSON."},
            {"type":"image_url","image_url":{"url":data_url}}
        ]),
        360,
        true,
    )
    .await
}

async fn complete<T: DeserializeOwned>(
    system: &str,
    input: Value,
    max_tokens: u32,
    local_only: bool,
) -> Result<T> {
    let provider = PROVIDER.as_ref().map_err(|message| unavailable(message))?;
    if local_only && !local_url(&provider.endpoint) {
        return Err(unavailable(
            "Для документов нужен локальный провайдер модели на хосте.",
        ));
    }
    let mut body = json!({
        "model":provider.model,"temperature":0,"max_tokens":max_tokens,"stream":false,
        "messages":[{"role":"system","content":system},{"role":"user","content":input}],
    });
    if provider.strata {
        body["chat_template_kwargs"] = json!({"enable_thinking":false});
    }
    let mut request = provider.client.post(provider.endpoint.clone()).json(&body);
    if let Some(token) = &provider.token {
        request = request.bearer_auth(token);
    }
    let response = request.send().await.map_err(|error| {
        if error.is_timeout() {
            unavailable("Модель не успела ответить. Повторите запрос.")
        } else {
            unavailable("Подключение к модели не удалось. Проверьте настройки хоста.")
        }
    })?;
    if !response.status().is_success() {
        return Err(unavailable(&format!(
            "Сервис модели вернул HTTP {}. Проверьте подключение на хосте.",
            response.status().as_u16()
        )));
    }
    let response: Value = response
        .json()
        .await
        .map_err(|_| unavailable("Модель вернула неполный ответ."))?;
    let text = response["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or_default()
        .trim();
    let json = text
        .strip_prefix("```json")
        .or_else(|| text.strip_prefix("```"))
        .and_then(|s| s.trim().strip_suffix("```"))
        .unwrap_or(text)
        .trim();
    serde_json::from_str(json)
        .map_err(|_| unavailable("Модель вернула некорректный ответ. Попробуйте ещё раз."))
}
