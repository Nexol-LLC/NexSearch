use base64::{Engine as _, engine::general_purpose::STANDARD};
use nexsearch_bridge::Bridge;
use nexsearch_core::preferences::{Preferences, WorkProfile};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{io::Write, path::Path};
use tauri::{Manager, State};
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct PersonalWorkspace {
    pub preferences: Preferences,
    pub profile: WorkProfile,
}
impl Default for PersonalWorkspace {
    fn default() -> Self {
        Self {
            preferences: Preferences::default(),
            profile: WorkProfile {
                available_capacity: 30,
                ..Default::default()
            },
        }
    }
}
async fn get(bridge: &Bridge, path: &str) -> Result<Value, String> {
    let reply = bridge.request(path, "GET", None).await;
    let bytes = STANDARD
        .decode(reply.body)
        .map_err(|_| "Некорректный ответ хоста")?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "Некорректный ответ хоста")?;
    if reply.status != 200 {
        return Err(value["error"]
            .as_str()
            .unwrap_or("Данные недоступны")
            .into());
    }
    Ok(value)
}
fn id_of(me: &Value) -> Result<Uuid, String> {
    Uuid::parse_str(me["id"].as_str().ok_or("Не выполнен вход")?)
        .map_err(|_| "Некорректная учётная запись".into())
}
fn load(path: &Path, owner: Uuid) -> Result<PersonalWorkspace, String> {
    let mut saved = if path.exists() {
        let bytes = std::fs::read(path).map_err(|_| "Не удалось прочитать настройки")?;
        if bytes.len() > 1024 * 1024 {
            return Err("Настройки слишком велики".into());
        }
        serde_json::from_slice(&bytes).map_err(|_| "Повреждены личные настройки")?
    } else {
        PersonalWorkspace::default()
    };
    if saved.preferences.employee_id != Uuid::nil() && saved.preferences.employee_id != owner {
        return Err("Настройки относятся к другому сотруднику".into());
    }
    saved.preferences.employee_id = owner;
    Ok(saved)
}
fn path(app: &tauri::AppHandle, bridge: &Bridge, id: Uuid) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|_| "Папка настроек недоступна")?
        .join(bridge.storage_scope())
        .join(format!("personal-{id}.json")))
}
fn validate(p: &PersonalWorkspace, owner: Uuid) -> Result<(), String> {
    if p.preferences.employee_id != owner {
        return Err("Нельзя менять настройки другого сотрудника".into());
    }
    if p.profile.available_capacity > 1000 {
        return Err("Нагрузка должна быть от 0 до 1000 клиентов".into());
    }
    for values in [&p.profile.industries, &p.profile.regions, &p.profile.routes] {
        if values.len() > 100
            || values
                .iter()
                .any(|v| v.is_empty() || v.len() > 800 || v.chars().any(char::is_control))
        {
            return Err("Проверьте рабочий профиль: до 100 записей в каждой группе".into());
        }
    }
    let mut prefs = Preferences {
        services: vec![],
        ..p.preferences.clone()
    };
    for service in &p.preferences.services {
        prefs.add_service(service.clone()).map_err(String::from)?;
    }
    Ok(())
}
#[tauri::command]
pub async fn custom_service_show(
    app: tauri::AppHandle,
    bridge: State<'_, std::sync::Arc<Bridge>>,
    id: Uuid,
    bounds: crate::services::Bounds,
) -> Result<(), String> {
    let me = get(&bridge, "/api/me").await?["employee"].clone();
    let owner = id_of(&me)?;
    let saved = load(&path(&app, &bridge, owner)?, owner)?;
    let service = saved
        .preferences
        .services
        .iter()
        .find(|s| s.id == id)
        .ok_or("Личный сервис не найден")?;
    crate::services::show_url(
        app,
        service.url.clone(),
        bounds,
        &crate::services::label(&format!("personal-{id}")),
    )
    .await
}
#[tauri::command]
pub async fn workspace_get(
    app: tauri::AppHandle,
    bridge: State<'_, std::sync::Arc<Bridge>>,
) -> Result<Value, String> {
    let me = get(&bridge, "/api/me").await?["employee"].clone();
    let id = id_of(&me)?;
    let file = path(&app, &bridge, id)?;
    let mut saved = load(&file, id)?;
    if !file.exists() {
        let mut imported = false;
        if let Ok(config) = app.path().app_config_dir()
            && let Some(base) = config.parent()
        {
            let earlier = base
                .join("ru.nexol.nexsearch.preview2")
                .join(bridge.storage_scope())
                .join(format!("personal-{id}.json"));
            if earlier.is_file() {
                saved = load(&earlier, id)?;
                imported = true;
            }
        }
        if !imported && let Some(home) = nexsearch_updates::client::employee_home(bridge.host_id())
        {
            let prefs = nexsearch_updates::appearance::read(&home);
            if let Some(value) = prefs
                .get(&format!("nexsearch.appearance.{id}"))
                .or_else(|| prefs.get("nexsearch.appearance.default"))
            {
                saved.preferences.theme = serde_json::from_value(value["theme"].clone())
                    .map_err(|_| "Некорректная сохранённая тема")?;
                saved.preferences.density = serde_json::from_value(value["density"].clone())
                    .map_err(|_| "Некорректная плотность интерфейса")?;
                saved.preferences.reduced_motion = value["motion"] == false;
                imported = true;
            }
        }
        if imported {
            nexsearch_updates::atomic_json(&file, &saved)
                .map_err(|_| "Не удалось перенести оформление")?;
        }
    }
    Ok(json!({"workspace":saved,"employee":me}))
}
#[tauri::command]
pub async fn workspace_save(
    app: tauri::AppHandle,
    bridge: State<'_, std::sync::Arc<Bridge>>,
    workspace: PersonalWorkspace,
) -> Result<(), String> {
    let me = get(&bridge, "/api/me").await?["employee"].clone();
    let id = id_of(&me)?;
    validate(&workspace, id)?;
    let path = path(&app, &bridge, id)?;
    let parent = path.parent().ok_or("Папка настроек недоступна")?;
    std::fs::create_dir_all(parent).map_err(|_| "Не удалось создать настройки")?;
    let mut temp =
        tempfile::NamedTempFile::new_in(parent).map_err(|_| "Не удалось сохранить настройки")?;
    temp.write_all(
        &serde_json::to_vec_pretty(&workspace).map_err(|_| "Не удалось подготовить настройки")?,
    )
    .and_then(|_| temp.as_file().sync_all())
    .map_err(|_| "Не удалось записать настройки")?;
    temp.persist(path)
        .map_err(|_| "Не удалось сохранить настройки")?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn settings_reject_other_employee_and_duplicate_services() {
        let mut p = PersonalWorkspace::default();
        let id = Uuid::new_v4();
        assert!(validate(&p, id).is_err());
        p.preferences.employee_id = id;
        assert!(validate(&p, id).is_ok());
        p.profile.available_capacity = 1001;
        assert!(validate(&p, id).is_err());
        p.profile.available_capacity = 30;
        let service = nexsearch_core::preferences::PersonalService::new(
            "Тестовый сервис",
            "https://example.org",
        )
        .unwrap();
        p.preferences.services = vec![service.clone(), service];
        assert!(validate(&p, id).is_err());
    }
    #[test]
    fn personal_preferences_roundtrip_and_accounts_are_separate() {
        let home = tempfile::tempdir().unwrap();
        let one = Uuid::new_v4();
        let two = Uuid::new_v4();
        let mut saved = PersonalWorkspace::default();
        saved.preferences.employee_id = one;
        saved.profile.industries = vec!["Техника".into()];
        saved.preferences.services.push(
            nexsearch_core::preferences::PersonalService::new(
                "Личный сервис",
                "https://example.org",
            )
            .unwrap(),
        );
        let file = home.path().join("one.json");
        std::fs::write(&file, serde_json::to_vec(&saved).unwrap()).unwrap();
        let restored = load(&file, one).unwrap();
        assert_eq!(restored.profile.industries, vec!["Техника"]);
        assert_eq!(restored.preferences.services.len(), 1);
        assert!(load(&file, two).is_err());
        assert!(
            load(&home.path().join("two.json"), two)
                .unwrap()
                .preferences
                .services
                .is_empty()
        );
    }
}
