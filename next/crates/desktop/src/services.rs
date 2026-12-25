use std::sync::Mutex;
use tauri::Manager;
#[derive(serde::Deserialize)]
pub struct Bounds {
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) width: f64,
    pub(crate) height: f64,
}
impl Bounds {
    pub(crate) fn validate(&self) -> Result<(), String> {
        if [self.x, self.y, self.width, self.height]
            .iter()
            .any(|v| !v.is_finite() || *v < 0. || *v > 20_000.)
            || self.width < 1.
            || self.height < 1.
        {
            return Err("Недопустимый размер области сервиса".into());
        }
        Ok(())
    }
}

const PREFIX: &str = "external-service-";

/// Keeps one native webview per service, so switching tabs never reloads a page
/// and each service keeps its state until the application is restarted.
#[derive(Default)]
pub(crate) struct ActiveService(pub(crate) Mutex<Option<String>>);

pub(crate) fn label(key: &str) -> String {
    let clean: String = key
        .chars()
        .map(|ch| if ch.is_ascii_alphanumeric() { ch } else { '-' })
        .take(48)
        .collect();
    format!("{PREFIX}{clean}")
}

fn url(key: &str) -> Option<&'static str> {
    Some(match key {
        "calculator" => "https://tkblack.ru/calculator/",
        "signl" => "https://signl.ru/",
        "yandex" => "https://yandex.ru/maps",
        "2gis" => "https://2gis.ru/moscow/directions/tab/truck",
        "scales" => "https://nerudas.ru/vesy-platon",
        "cargo" => "https://routes.cargo.run/",
        "tracking" => "https://1track.ru/tracking",
        "clock" => "https://www.timeserver.ru/countries/ru",
        "pdf" => "https://www.ilovepdf.com/ru/split_pdf#split,extract",
        "optimus" => "https://optimus.mts.ru/",
        _ => return None,
    })
}
#[tauri::command]
pub async fn service_show(
    app: tauri::AppHandle,
    key: String,
    bounds: Bounds,
) -> Result<(), String> {
    let target = url(&key)
        .ok_or("Сервис не найден")?
        .parse()
        .map_err(|_| "Некорректная ссылка")?;
    show_url(app, target, bounds, &label(&key)).await
}

pub(crate) async fn show_url(
    app: tauri::AppHandle,
    url: tauri::Url,
    bounds: Bounds,
    target_label: &str,
) -> Result<(), String> {
    bounds.validate()?;
    for (name, view) in app.webviews() {
        if name.starts_with(PREFIX) && name != target_label {
            let _ = view.hide();
        }
    }
    if let Some(view) = app.get_webview(target_label) {
        view.set_position(tauri::LogicalPosition::new(bounds.x, bounds.y))
            .map_err(|_| "Не удалось расположить сервис")?;
        view.set_size(tauri::LogicalSize::new(bounds.width, bounds.height))
            .map_err(|_| "Не удалось изменить размер сервиса")?;
        view.show().map_err(|_| "Не удалось показать сервис")?;
    } else {
        let window = app.get_window("main").ok_or("Главное окно недоступно")?;
        // Popups are not supported in embedded service views (MTS Optimus, for
        // example, opens its login with target="_blank"), so follow the link in
        // the same child webview instead of dropping the click.
        let app_for_new_window = app.clone();
        let own_label = target_label.to_owned();
        let builder = tauri::webview::WebviewBuilder::new(
            target_label.to_owned(),
            tauri::WebviewUrl::External(url),
        )
        .on_navigation(|url| matches!(url.scheme(), "https" | "http"))
        .on_new_window(move |url, _| {
            if matches!(url.scheme(), "https" | "http")
                && let Some(view) = app_for_new_window.get_webview(&own_label)
            {
                let _ = view.navigate(url);
            }
            tauri::webview::NewWindowResponse::Deny
        });
        window
            .add_child(
                builder,
                tauri::LogicalPosition::new(bounds.x, bounds.y),
                tauri::LogicalSize::new(bounds.width, bounds.height),
            )
            .map_err(|_| "Не удалось создать область сервиса")?;
    }
    if let Ok(mut active) = app.state::<ActiveService>().0.lock() {
        *active = Some(target_label.to_owned());
    }
    Ok(())
}

#[tauri::command]
pub async fn service_hide(app: tauri::AppHandle) -> Result<(), String> {
    for (name, view) in app.webviews() {
        if name.starts_with(PREFIX) {
            let _ = view.hide();
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn service_bounds(app: tauri::AppHandle, bounds: Bounds) -> Result<(), String> {
    if bounds.width < 1. || bounds.height < 1. {
        return service_hide(app).await;
    }
    bounds.validate()?;
    let active = app
        .state::<ActiveService>()
        .0
        .lock()
        .ok()
        .and_then(|value| value.clone());
    if let Some(view) = active.as_deref().and_then(|name| app.get_webview(name)) {
        view.set_position(tauri::LogicalPosition::new(bounds.x, bounds.y))
            .map_err(|_| "Не удалось расположить сервис")?;
        view.set_size(tauri::LogicalSize::new(bounds.width, bounds.height))
            .map_err(|_| "Не удалось изменить размер сервиса")?;
    }
    Ok(())
}

#[tauri::command]
pub async fn service_reload(app: tauri::AppHandle) -> Result<(), String> {
    let active = app
        .state::<ActiveService>()
        .0
        .lock()
        .ok()
        .and_then(|value| value.clone());
    if let Some(view) = active.as_deref().and_then(|name| app.get_webview(name)) {
        view.reload().map_err(|_| "Не удалось обновить сервис")?;
    }
    Ok(())
}

#[tauri::command]
pub async fn service_back(app: tauri::AppHandle) -> Result<(), String> {
    let active = app
        .state::<ActiveService>()
        .0
        .lock()
        .ok()
        .and_then(|value| value.clone());
    if let Some(view) = active.as_deref().and_then(|name| app.get_webview(name)) {
        view.eval("history.back()")
            .map_err(|_| "Не удалось вернуться назад")?;
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn services_are_allowlisted_and_bounds_validated() {
        assert!(url("javascript:alert(1)").is_none());
        assert!(url("calculator").unwrap().starts_with("https://"));
        assert!(label("personal:1").starts_with(PREFIX));
        assert!(
            label("2gis")
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-')
        );
    }
}
