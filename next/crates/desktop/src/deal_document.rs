use base64::{Engine as _, engine::general_purpose::STANDARD};
use nexsearch_bridge::Bridge;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    fs::DirBuilder,
    io::Write,
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::State;
use uuid::Uuid;

const MAX_SIZE: u64 = 3_670_016;

pub struct DocumentCache(pub PathBuf);

#[derive(Deserialize)]
pub struct Document {
    id: Uuid,
    name: String,
    mime: String,
    size_bytes: u64,
}

impl Document {
    fn format(&self) -> Result<(&'static str, &'static [u8]), String> {
        match self.mime.as_str() {
            "application/pdf" => Ok(("pdf", b"%PDF-")),
            "image/jpeg" => Ok(("jpg", b"\xff\xd8\xff")),
            "image/png" => Ok(("png", b"\x89PNG\r\n\x1a\n")),
            _ => Err("Поддерживаются PDF, JPEG и PNG.".into()),
        }
    }

    fn filename(&self) -> Result<String, String> {
        let (ext, _) = self.format()?;
        let name = self.name.rsplit(['/', '\\']).next().unwrap_or_default();
        let (stem, original_ext) = name.rsplit_once('.').unwrap_or((name, ""));
        let stem: String = stem
            .chars()
            .filter(|c| !c.is_control() && !matches!(c, ':' | '*' | '?' | '<' | '>' | '|' | '"'))
            .take(80)
            .collect();
        let stem = stem.trim_matches([' ', '.']);
        let ext = if ext == "jpg" && original_ext.eq_ignore_ascii_case("jpeg") {
            "jpeg"
        } else {
            ext
        };
        if stem.is_empty() {
            return Ok(format!("Документ.{ext}"));
        }
        let base = stem
            .split('.')
            .next()
            .unwrap_or_default()
            .trim_end()
            .to_ascii_uppercase();
        let reserved = matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || ["COM", "LPT"].iter().any(|prefix| {
                base.strip_prefix(prefix).is_some_and(|number| {
                    number.len() == 1 && number.bytes().all(|value| value.is_ascii_digit())
                        || matches!(number, "¹" | "²" | "³")
                })
            });
        Ok(format!("{}{stem}.{ext}", if reserved { "_" } else { "" }))
    }
}

fn cached(path: &Path, expected_size: u64) -> bool {
    path.symlink_metadata()
        .is_ok_and(|info| info.is_file() && info.len() == expected_size)
}

fn save_copy(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let folder = path.parent().ok_or("Нет папки документов.")?;
    let mut directory = DirBuilder::new();
    directory.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        directory.mode(0o700);
    }
    directory
        .create(folder)
        .map_err(|_| "Не удалось создать папку документа.")?;
    let mut file =
        tempfile::NamedTempFile::new_in(folder).map_err(|_| "Не удалось подготовить файл.")?;
    file.write_all(bytes)
        .and_then(|_| file.as_file().sync_all())
        .map_err(|_| "Не удалось записать документ.")?;
    file.persist(path)
        .map_err(|_| "Не удалось сохранить документ.")?;
    Ok(())
}

#[tauri::command]
pub async fn deal_document(
    bridge: State<'_, Arc<Bridge>>,
    cache: State<'_, DocumentCache>,
    deal: Uuid,
    document: Document,
) -> Result<(), String> {
    if document.size_bytes == 0 || document.size_bytes > MAX_SIZE {
        return Err("Недопустимый размер документа.".into());
    }
    let (_, signature) = document.format()?;
    let employee = bridge
        .current_employee()
        .await
        .ok_or("Сначала войдите в NexSearch.")?;
    let mut key = Sha256::new();
    key.update(employee.as_bytes());
    key.update(deal.as_bytes());
    key.update(document.id.as_bytes());
    let digest = format!("{:x}", key.finalize());
    let path = cache.0.join(&digest[..32]).join(document.filename()?);
    let bytes = if cached(&path, document.size_bytes) {
        None
    } else {
        let reply = bridge
            .request(
                &format!("/api/deals/{deal}/documents/{}", document.id),
                "GET",
                None,
            )
            .await;
        if reply.status != 200 {
            return Err("Не удалось скачать документ с хоста.".into());
        }
        let bytes = STANDARD
            .decode(reply.body)
            .map_err(|_| "Не удалось прочитать документ.")?;
        if bytes.len() as u64 != document.size_bytes || !bytes.starts_with(signature) {
            return Err("Полученный файл не совпадает с документом рейса.".into());
        }
        Some(bytes)
    };
    if bridge.current_employee().await != Some(employee) {
        return Err("Учётная запись изменилась. Откройте карточку рейса заново.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(bytes) = bytes {
            save_copy(&path, &bytes)?;
        }
        tauri_plugin_opener::reveal_item_in_dir(&path)
            .map_err(|_| "Не удалось показать документ в файловом менеджере.".into())
    })
    .await
    .map_err(|_| "Открытие документа прервано.".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cached_copy_uses_a_safe_filename_and_survives_another_open() {
        let document = Document {
            id: Uuid::nil(),
            name: "../Акт перевозчика.pdf.exe".into(),
            mime: "application/pdf".into(),
            size_bytes: 7,
        };
        assert_eq!(document.filename().unwrap(), "Акт перевозчика.pdf.pdf");
        let root = tempfile::tempdir().unwrap();
        let file = root
            .path()
            .join("document")
            .join(document.filename().unwrap());
        assert!(!cached(&file, document.size_bytes));
        save_copy(&file, b"%PDF-11").unwrap();
        assert!(cached(&file, document.size_bytes));
        assert_eq!(std::fs::read(file).unwrap(), b"%PDF-11");
    }
}
