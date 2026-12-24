#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use nexsearch_bridge::{Bridge, Reply, Trust};
use nexsearch_core::preferences::PersonalService;
use std::{io::Write, sync::Arc};
use tauri::{Manager, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
mod services;
use services::*;
mod printing;
use printing::export_pdf;
mod notifications;
mod workspace;
use workspace::*;
mod assistant_services;
use assistant_services::*;
mod deal_document;
mod deal_map;
#[derive(serde::Deserialize)]
struct RuntimeConnection {
    endpoint: String,
    trust: Trust,
    import_session: Option<std::path::PathBuf>,
}
struct AppInstance {
    _file: std::fs::File,
}

#[tauri::command]
async fn legacy_request(
    state: State<'_, Arc<Bridge>>,
    updates: State<'_, Arc<nexsearch_updates::client::Client>>,
    path: String,
    method: String,
    body: Option<String>,
) -> Result<Reply, String> {
    if path == "/api/client/update/status" && method == "GET" {
        return Ok(Reply::json(200, updates.status()));
    }
    if path == "/api/client/update/check" && method == "POST" {
        return Ok(Reply::json(
            200,
            serde_json::json!({"queued":updates.start(true)}),
        ));
    }
    if path == "/api/client/update/install" && method == "POST" {
        updates.request_install()?;
        return Ok(Reply::json(
            200,
            serde_json::json!({"restart_scheduled":true}),
        ));
    }
    Ok(state.request(&path, &method, body).await)
}
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let link = PersonalService::new("Внешняя ссылка", &url).map_err(String::from)?;
    open::that(link.url.as_str()).map_err(|_| "Не удалось открыть ссылку".into())
}
#[tauri::command]
async fn save_file(app: tauri::AppHandle, bytes: Vec<u8>, name: String) -> Result<bool, String> {
    if bytes.len() > 50 * 1024 * 1024 {
        return Err("Файл больше допустимых 50 МБ".into());
    }
    let name = name
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or("NexSearch.xlsx")
        .chars()
        .filter(|c| !c.is_control())
        .take(120)
        .collect::<String>();
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app
            .dialog()
            .file()
            .set_file_name(&name)
            .set_title("Сохранить файл");
        if let Some(window) = app.get_window("main") {
            dialog = dialog.set_parent(&window);
        }
        let Some(file) = dialog.blocking_save_file() else {
            return Ok(false);
        };
        let path = file
            .into_path()
            .map_err(|_| "Недоступный путь сохранения".to_owned())?;
        let parent = path.parent().ok_or("Недоступная папка сохранения")?;
        let mut temp =
            tempfile::NamedTempFile::new_in(parent).map_err(|_| "Не удалось подготовить файл")?;
        temp.write_all(&bytes)
            .and_then(|_| temp.as_file().sync_all())
            .map_err(|_| "Не удалось записать файл")?;
        temp.persist(&path).map_err(
            |_| "Не удалось сохранить файл. Проверьте, не открыт ли он в другом приложении.",
        )?;
        Ok(true)
    })
    .await
    .map_err(|_| "Сохранение прервано".to_owned())?
}
#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0)
}
#[tauri::command]
fn copy_text(app: tauri::AppHandle, text: String) -> Result<(), String> {
    if text.len() > 1024 * 1024 {
        return Err("Слишком большой текст для копирования".into());
    }
    app.clipboard()
        .write_text(text)
        .map_err(|_| "Не удалось скопировать текст".into())
}
#[tauri::command]
fn system_info() -> serde_json::Value {
    serde_json::json!({"version":env!("CARGO_PKG_VERSION"),"interface_baseline":"1.6.7","cpu_kernel":nexsearch_compute::Kernel::detect(),"migration_complete":false})
}
fn main() {
    if std::env::args().any(|v| v == "--self-check") {
        println!(
            "{}",
            serde_json::json!({"version":env!("CARGO_PKG_VERSION"),"runtime":"rust","interface":"tauri"})
        );
        return;
    }
    let handoff = if std::env::var("NEXSEARCH_LEGACY_HANDOFF").as_deref() == Ok("1") {
        use std::io::Read;
        let mut data = Vec::new();
        let _ = std::io::stdin().take(8192).read_to_end(&mut data);
        serde_json::from_slice::<serde_json::Value>(&data).ok()
    } else {
        None
    };
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(move |app| {
            let program = std::env::current_exe()?
                .parent()
                .ok_or("Нет папки программы")?
                .to_owned();
            let config = std::env::var_os("NEXSEARCH_NEXT_CONFIG")
                .map(std::path::PathBuf::from)
                .and_then(|p| std::fs::read(p).ok())
                .and_then(|b| serde_json::from_slice::<RuntimeConnection>(&b).ok());
            let trust: Trust = config.as_ref().map(|c| c.trust.clone()).unwrap_or(
                std::fs::read(program.join("client-trust.json"))
                    .ok()
                    .and_then(|v| serde_json::from_slice(&v).ok())
                    .unwrap_or(serde_json::from_str(include_str!(
                        "../../../../network/client-trust.json"
                    ))?),
            );
            let bridge = Arc::new(Bridge::new(trust).map_err(std::io::Error::other)?);
            let store = nexsearch_updates::client::native_store(&bridge)
                .ok_or("Недоступна папка сеанса")?;
            tauri::async_runtime::block_on(async {
                let _ = bridge.load_internet_profile(&program).await;
                let _ = bridge.configure_store(store).await;
                if let Some(saved)=handoff.clone(){bridge.prepare_legacy_value(saved).await;}
                if config.is_none() {
                    bridge.prepare_legacy_session().await;
                }
                if let Some(config) = &config
                    && bridge.connect(&config.endpoint).await.is_ok()
                    && !bridge.has_session().await
                    && let Some(path) = &config.import_session
                {
                    let _ = bridge.import_session(path).await;
                }
            });
            app.manage(bridge.clone());
            app.manage(notifications::Notifications::default());
            notifications::bind(app.handle()).map_err(std::io::Error::other)?;
            let home = nexsearch_updates::client::employee_home(bridge.host_id())
                .unwrap_or(app.path().app_data_dir()?.join("employee"));
            std::fs::create_dir_all(&home)?;
            app.manage(deal_document::DocumentCache(home.join("docs")));
            let instance = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(home.join("instance.lock"))?;
            instance
                .try_lock()
                .map_err(|_| std::io::Error::other("Программа сотрудника уже запущена"))?;
            app.manage(AppInstance { _file: instance });
            let appearance=nexsearch_updates::appearance::read(&home);
            let appearance_script=format!("try{{for(const [key,value] of Object.entries({})){{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value));}}}}catch{{}}",serde_json::to_string(&appearance)?);
            let updater = nexsearch_updates::client::Client::new(program, home, bridge.clone());
            app.manage(updater.clone());
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                    updater.start(false);
                }
            });
            // Offline is used by UI verification. No office/VPS probe is needed to inspect the preserved interface.
            if std::env::var("NEXSEARCH_NEXT_OFFLINE").as_deref() != Ok("1") {
                tauri::async_runtime::spawn(bridge.discover());
            }
            tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("NexSearch")
            .initialization_script(&appearance_script)
            .disable_drag_drop_handler()
            .inner_size(1280., 850.)
            .min_inner_size(1000., 680.)
            .on_navigation(|url| {
                (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                    || (matches!(url.scheme(), "http" | "https")
                        && url.host_str() == Some("tauri.localhost"))
            })
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            .build()?;
            Ok(())
        })
        .manage(services::ActiveService::default())
        .invoke_handler(tauri::generate_handler![
            legacy_request,
            open_external,
            save_file,
            export_pdf,
            quit_app,
            system_info,
            copy_text,
            service_show,
            service_hide,
            service_bounds,
            service_reload,
            service_back,
            assistant_service_open,
            assistant_service_read,
            deal_map::deal_map,
            deal_document::deal_document,
            workspace_get,
            workspace_save,
            custom_service_show,
            notifications::notify_employee,
            notifications::notifications_clear
        ])
        .build(tauri::generate_context!())
        .expect("Не удалось открыть NexSearch")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested { .. } = event {
                let updater = app.state::<Arc<nexsearch_updates::client::Client>>();
                if let Err(error) = updater.launch_pending() {
                    eprintln!("Установка обновления не началась: {error}");
                }
            }
        });
}
