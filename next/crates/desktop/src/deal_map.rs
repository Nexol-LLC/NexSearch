use crate::services::Bounds;
use serde_json::{Value, json};
use std::time::Duration;
use tauri::{Manager, Url, Webview};

const MAP: &str = "deal-map-picker";
const START: &str = "https://yandex.ru/maps/";

fn is_map(url: &Url) -> bool {
    url.scheme() == "https"
        && matches!(
            url.host_str(),
            Some("yandex.ru" | "maps.yandex.ru" | "www.yandex.ru")
        )
        && (url.path() == "/maps" || url.path().starts_with("/maps/"))
}

fn checked(point: [f64; 2]) -> Option<[f64; 2]> {
    ((-90.0..=90.0).contains(&point[0]) && (-180.0..=180.0).contains(&point[1])).then_some(point)
}

fn from_map(value: &str) -> Option<[f64; 2]> {
    let (lon, lat) = value.split_once(',')?;
    checked([lat.parse().ok()?, lon.parse().ok()?])
}

fn map_string(point: [f64; 2]) -> String {
    format!("{:.7},{:.7}", point[1], point[0])
}

fn start_url(query: Option<&str>, point: Option<[f64; 2]>) -> Url {
    let mut url = Url::parse(START).expect("valid map URL");
    let query = query
        .map(str::trim)
        .filter(|q| !q.is_empty() && q.chars().count() <= 200);
    if let Some(point) = point.and_then(checked) {
        url.query_pairs_mut()
            .append_pair("ll", &map_string(point))
            .append_pair("z", "16");
    } else if let Some(query) = query {
        url.query_pairs_mut().append_pair("text", query);
    } else {
        url.query_pairs_mut()
            .append_pair("ll", "37.6176,55.7558")
            .append_pair("z", "11");
    }
    url
}

fn selected(url: &Url) -> Option<[f64; 2]> {
    url.query_pairs().find_map(|(key, value)| {
        (key == "whatshere[point]")
            .then(|| from_map(&value))
            .flatten()
    })
}

const PIN: &str = r##"
(() => {
 if (window.top !== window || !['yandex.ru','maps.yandex.ru','www.yandex.ru'].includes(location.hostname)) return;
 const show = () => {
  const root = document.querySelector('.map-container') ||
    [...document.querySelectorAll('canvas')].sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
  if(!root || !document.body) return;
  let pin = document.getElementById('nexsearch-map-pin');
  if (!pin) {
   const style = document.createElement('style');
   style.textContent = '.toponym-card-title-view__coords { display: none !important; }';
   document.head.append(style);
   pin = document.createElement('div');
   pin.id = 'nexsearch-map-pin';
   pin.setAttribute('aria-hidden','true');
   pin.style.cssText='position:fixed;width:28px;height:35px;pointer-events:none;z-index:2147483000;transform:translate(-50%,-100%);filter:drop-shadow(0 2px 3px #0008)';
   pin.innerHTML='<svg viewBox="0 0 28 35" width="28" height="35"><path fill="#6554d9" stroke="#fff" stroke-width="2" d="M14 33C11 29 1 19 1 14a13 13 0 1 1 26 0c0 5-10 15-13 19Z"/><circle cx="14" cy="13.5" r="4.5" fill="#fff"/></svg>';
   document.body.append(pin);
  }
  const rect = root.getBoundingClientRect();
  pin.style.left=(rect.left+rect.width/2)+'px';
  pin.style.top=(rect.top+rect.height/2)+'px';
  pin.hidden=new URL(location.href).searchParams.has('whatshere[point]');
 };
 addEventListener('resize',show);
 addEventListener('load',show);
 setInterval(show,350);
})();
"##;

const READ_ADDRESS: &str = r#"(() => {
 const textOf=node=>node?.textContent.replace(/\s+/g,' ').trim() || '';
 const title=textOf(document.querySelector('.card-title-view__title, .toponym-card-title-view__title'));
 const address=textOf(document.querySelector('.toponym-card-title-view__description, .business-contacts-view__address-link'));
 if (!address) return title;
 if (!title || address === title || address.startsWith(title+', ')) return address;
 return title+', '+address;
})()"#;

async fn map_text(view: &Webview, script: &str) -> String {
    use std::sync::Mutex;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let sender = Mutex::new(Some(tx));
    if view
        .eval_with_callback(script, move |raw| {
            if let Ok(mut slot) = sender.lock()
                && let Some(tx) = slot.take()
            {
                let _ = tx.send(serde_json::from_str::<String>(&raw).unwrap_or_default());
            }
        })
        .is_err()
    {
        return String::new();
    }
    tokio::time::timeout(Duration::from_millis(700), rx)
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or_default()
        .trim()
        .chars()
        .filter(|ch| !ch.is_control())
        .take(190)
        .collect()
}

#[tauri::command]
pub async fn deal_map(
    app: tauri::AppHandle,
    action: String,
    bounds: Option<Bounds>,
    query: Option<String>,
    point: Option<[f64; 2]>,
) -> Result<Value, String> {
    match action.as_str() {
        "open" => {
            let bounds = bounds.ok_or("Карта ещё не готова.")?;
            bounds.validate()?;
            if let Some(view) = app.get_webview(MAP) {
                let _ = view.close();
            }
            let url = start_url(query.as_deref(), point);
            let window = app.get_window("main").ok_or("Главное окно недоступно.")?;
            let builder =
                tauri::webview::WebviewBuilder::new(MAP, tauri::WebviewUrl::External(url))
                    .initialization_script(PIN)
                    .on_navigation(is_map)
                    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
            window
                .add_child(
                    builder,
                    tauri::LogicalPosition::new(bounds.x, bounds.y),
                    tauri::LogicalSize::new(bounds.width, bounds.height),
                )
                .map_err(|_| "Не удалось открыть карту в NexSearch.")?;
            Ok(json!({}))
        }
        "bounds" => {
            let bounds = bounds.ok_or("Карта ещё не готова.")?;
            bounds.validate()?;
            if let Some(view) = app.get_webview(MAP) {
                view.set_position(tauri::LogicalPosition::new(bounds.x, bounds.y))
                    .map_err(|_| "Карта недоступна.")?;
                view.set_size(tauri::LogicalSize::new(bounds.width, bounds.height))
                    .map_err(|_| "Карта недоступна.")?;
            }
            Ok(json!({}))
        }
        "close" => {
            if let Some(view) = app.get_webview(MAP) {
                let _ = view.close();
            }
            Ok(json!({}))
        }
        "select" => {
            let view = app.get_webview(MAP).ok_or("Сначала откройте карту.")?;
            if map_text(
                &view,
                "document.querySelector('.map-container') ? 'loaded' : ''",
            )
            .await
                != "loaded"
            {
                return Err("Подождите, пока карта загрузится.".into());
            }
            let current = view.url().map_err(|_| "Яндекс Карты недоступны.")?;
            if !is_map(&current) {
                return Err("Яндекс Карты недоступны.".into());
            }
            let exact = selected(&current);
            let point = exact
                .or_else(|| {
                    current
                        .query_pairs()
                        .find_map(|(key, value)| (key == "ll").then(|| from_map(&value)).flatten())
                })
                .ok_or("Подождите, пока карта загрузится.")?;
            let mut target = Url::parse(START).map_err(|_| "Яндекс Карты недоступны.")?;
            let coords = map_string(point);
            let zoom = current
                .query_pairs()
                .find_map(|(key, value)| (key == "z").then(|| value.into_owned()))
                .unwrap_or("16".into());
            target
                .query_pairs_mut()
                .append_pair("ll", &coords)
                .append_pair("z", &zoom)
                .append_pair("mode", "whatshere")
                .append_pair("whatshere[point]", &coords)
                .append_pair("whatshere[zoom]", &zoom);
            if exact.is_none() {
                view.navigate(target)
                    .map_err(|_| "Не удалось проверить выбранную точку.")?;
            }
            let mut label = String::new();
            for _ in 0..11 {
                if view
                    .url()
                    .is_ok_and(|u| is_map(&u) && selected(&u).is_some())
                {
                    label = map_text(&view, READ_ADDRESS).await;
                    if !label.is_empty()
                        && !label.starts_with("Яндекс")
                        && !label.starts_with("Карты")
                    {
                        break;
                    }
                    label.clear();
                }
                tokio::time::sleep(Duration::from_millis(220)).await;
            }
            Ok(json!({"point":point,"label":label}))
        }
        _ => Err("Действие карты недоступно.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_map_urls_and_valid_coordinates() {
        assert!(is_map(&Url::parse(START).unwrap()));
        assert!(!is_map(
            &Url::parse("https://yandex.ru.evil.example/maps").unwrap()
        ));
        assert!(!is_map(&Url::parse("https://yandex.ru/mapstest").unwrap()));
        assert_eq!(from_map("37.61,55.76"), Some([55.76, 37.61]));
        assert_eq!(from_map("90,91"), None);
    }

    #[test]
    fn typed_city_is_not_anchored_to_the_default_viewport() {
        let query: std::collections::BTreeMap<_, _> = start_url(Some("  Тула "), None)
            .query_pairs()
            .into_owned()
            .collect();
        assert_eq!(query, [("text".into(), "Тула".into())].into());
        let saved = start_url(Some("Тула"), Some([54.1931, 37.6173]));
        assert!(
            saved
                .query_pairs()
                .any(|(key, val)| key == "ll" && val == "37.6173000,54.1931000")
        );
    }
}
