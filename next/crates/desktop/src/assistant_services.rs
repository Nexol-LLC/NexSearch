use serde_json::Value;
use tauri::Manager;

const WINDOW: &str = "assistant-public-service";

#[tauri::command]
pub async fn assistant_service_open(
    app: tauri::AppHandle,
    kind: String,
    origin: Option<String>,
    destination: Option<String>,
    activate: Option<bool>,
) -> Result<(), String> {
    let activate = activate.unwrap_or(true);
    let mut url: tauri::Url = match kind.as_str() {
        "map" => "https://yandex.ru/maps/",
        "vip" => "https://tkblack.ru/calculator/",
        _ => return Err("Выберите Яндекс Карты или VIP-калькулятор.".into()),
    }
    .parse()
    .map_err(|_| "Ссылка на сервис недоступна")?;
    if kind == "map"
        && let (Some(origin), Some(destination)) = (origin, destination)
    {
        if [&origin, &destination]
            .iter()
            .any(|value| value.trim().is_empty() || value.chars().count() > 160)
        {
            return Err("Проверьте пункты маршрута.".into());
        }
        url.query_pairs_mut()
            .append_pair("rtext", &format!("{origin}~{destination}"))
            .append_pair("rtt", "auto");
    }
    if let Some(window) = app.get_webview_window(WINDOW) {
        window
            .navigate(url)
            .map_err(|_| "Не удалось открыть сервис")?;
        if activate {
            window
                .set_focus()
                .map_err(|_| "Не удалось показать окно сервиса")?;
        }
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(&app, WINDOW, tauri::WebviewUrl::External(url))
        .title("NexSearch · Сервис ассистента")
        .inner_size(960., 650.)
        .focused(activate)
        .center()
        .on_navigation(|url| {
            url.scheme() == "https"
                && matches!(
                    url.host_str(),
                    Some("yandex.ru" | "maps.yandex.ru" | "tkblack.ru" | "www.tkblack.ru")
                )
        })
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build()
        .map_err(|_| "Не удалось создать окно сервиса")?;
    Ok(())
}

#[tauri::command]
pub async fn assistant_service_read(app: tauri::AppHandle) -> Result<Value, String> {
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("Чтение окна через agent-desktop в этой сборке доступно на Windows.".into())
    }
    #[cfg(windows)]
    {
        use std::{os::windows::process::CommandExt, path::PathBuf, process::Command};
        let window = app
            .get_webview_window(WINDOW)
            .ok_or("Откройте карту или VIP-калькулятор из карточки ассистента.")?;
        let url = window
            .url()
            .map_err(|_| "Не удалось проверить страницу сервиса")?;
        if url.scheme() != "https"
            || !matches!(
                url.host_str(),
                Some("yandex.ru" | "maps.yandex.ru" | "tkblack.ru" | "www.tkblack.ru")
            )
        {
            return Err("Открытая страница не поддерживается.".into());
        }
        let window_id = format!(
            "w-{}",
            window.hwnd().map_err(|_| "Окно сервиса недоступно")?.0 as usize
        );
        let helper = std::env::var_os("NEXSEARCH_AGENT_DESKTOP_PATH")
            .map(PathBuf::from)
            .or_else(|| {
                std::env::current_exe()
                    .ok()?
                    .parent()
                    .map(|dir| dir.join("agent-desktop.exe"))
            })
            .filter(|path| path.is_absolute() && path.is_file())
            .ok_or("agent-desktop не установлен рядом с NexSearch.")?;
        tauri::async_runtime::spawn_blocking(move||{
            let state=tempfile::tempdir().map_err(|_|"Не удалось создать временное хранилище")?;
            let mut command=Command::new(helper);
            command.args(["snapshot","--window-id",&window_id,"--max-depth","30","--timeout-ms","7000"]);
            if url.query_pairs().any(|(key,_)|key=="rtext"){
                command.args(["--wait-for","option:Активный маршрут","--wait-timeout","9000"]);
            }
            let output=command
                .env("AGENT_DESKTOP_HOME",state.path())
                .creation_flags(0x08000000)
                .output().map_err(|_|"Не удалось запустить agent-desktop")?;
            if !output.status.success()||output.stdout.len()>2_000_000{return Err("agent-desktop не смог прочитать окно сервиса.".into());}
            let report:Value=serde_json::from_slice(&output.stdout).map_err(|_|"Непонятный ответ agent-desktop")?;
            let mut text=Vec::new();
            collect(&report["data"]["tree"],&mut text);
            if text.len()<3{return Err("Страница ещё загружается или не раскрывает текст. Попробуйте через несколько секунд.".into());}
            let mut relevant:Vec<String>=text.iter().filter(|line|relevant(line)).take(55).cloned().collect();
            for line in text.iter().take(45){
                if !relevant.contains(line){relevant.push(line.clone())}
            }
            let site=if url.host_str().is_some_and(|s|s.ends_with("tkblack.ru")){"VIP-калькулятор ТК Блэк"}else{"Яндекс Карты"};
            Ok(serde_json::json!({"site":site,"lines":relevant}))
        }).await.map_err(|_|"Чтение окна прервано")?
    }
}

#[cfg(windows)]
fn relevant(line: &str) -> bool {
    let lower = line.to_lowercase();
    lower.contains("активный маршрут")
        || (lower.chars().any(|ch| ch.is_ascii_digit())
            && ["км", "мин", "руб", "₽", "час", "платн", "рейс", "ставк"]
                .iter()
                .any(|needle| lower.contains(needle)))
}

#[cfg(windows)]
fn collect(node: &Value, lines: &mut Vec<String>) {
    if lines.len() >= 700 {
        return;
    }
    for key in ["name", "value"] {
        if let Some(value) = node[key].as_str() {
            let value: String = value
                .trim()
                .chars()
                .filter(|ch| !ch.is_control())
                .take(170)
                .collect();
            if !value.is_empty() && !lines.contains(&value) {
                lines.push(value)
            }
        }
    }
    for child in node["children"].as_array().into_iter().flatten() {
        collect(child, lines)
    }
}
