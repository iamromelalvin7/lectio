mod ai;
mod dictionary;

use serde::Serialize;
use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager};
use walkdir::WalkDir;

const FORMATS: &[&str] = &["pdf", "epub", "mobi", "azw", "azw3", "fb2", "fbz", "cbz", "txt"];

// Folders are the taxonomy: Book Library/<Category>/<Subcategory>/<book>.
// Files sitting directly in Book Library have no category yet and get auto-sorted.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Book {
    id: String,
    title: String,
    category: Option<String>,
    subcategory: Option<String>,
    path: String,
    format: String,
    size: u64,
    cover: Option<String>,
}

#[derive(Serialize)]
struct Library {
    root: String,
    exists: bool,
    books: Vec<Book>,
}

fn library_root(app: &AppHandle) -> Result<PathBuf, String> {
    let desktop = app.path().desktop_dir().map_err(|e| e.to_string())?;
    Ok(desktop.join("Book Library"))
}

fn covers_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    Ok(cache.join("covers"))
}

fn is_hidden(name: &str) -> bool {
    name.starts_with('.') || name.starts_with('~')
}

// The id changes when the file is replaced or moved, so a stale cover is never reused.
fn book_id(path: &Path, meta: &fs::Metadata) -> String {
    let mut h = DefaultHasher::new();
    path.hash(&mut h);
    meta.len().hash(&mut h);
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .hash(&mut h);
    format!("{:016x}", h.finish())
}

fn folder_names(relative: &Path) -> Vec<String> {
    let mut parts: Vec<String> = relative
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => s.to_str().map(str::to_string),
            _ => None,
        })
        .collect();
    parts.pop(); // the file name itself
    parts
}

#[tauri::command]
fn list_books(app: AppHandle) -> Result<Library, String> {
    let root = library_root(&app)?;
    let covers = covers_dir(&app)?;
    let mut books = Vec::new();

    if root.is_dir() {
        let walker = WalkDir::new(&root).min_depth(1).into_iter().filter_entry(|e| {
            !e.file_name().to_str().map(is_hidden).unwrap_or(true)
        });

        for entry in walker.flatten() {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let format = match path.extension().and_then(|e| e.to_str()) {
                Some(ext) => ext.to_lowercase(),
                None => continue,
            };
            if !FORMATS.contains(&format.as_str()) {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };

            let folders = folder_names(path.strip_prefix(&root).unwrap_or(path));
            let id = book_id(path, &meta);
            let cover_file = covers.join(format!("{id}.jpg"));

            books.push(Book {
                title: path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("Untitled")
                    .to_string(),
                category: folders.first().cloned(),
                subcategory: folders.get(1).cloned(),
                path: path.to_string_lossy().into_owned(),
                format,
                size: meta.len(),
                cover: cover_file
                    .is_file()
                    .then(|| cover_file.to_string_lossy().into_owned()),
                id,
            });
        }
    }

    books.sort_by_cached_key(|b| b.title.to_lowercase());

    Ok(Library {
        root: root.to_string_lossy().into_owned(),
        exists: root.is_dir(),
        books,
    })
}

fn clean_folder_name(name: &str) -> Result<String, String> {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    let invalid = name.is_empty()
        || name == "."
        || name == ".."
        || name.len() > 80
        || name.chars().any(|c| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control())
        || name.ends_with('.');
    if invalid {
        return Err(format!("“{name}” can't be used as a folder name"));
    }
    Ok(name)
}

// Reuses an existing folder that differs only in letter case, so "circuit analysis" never forks "Circuit Analysis".
fn child_dir(parent: &Path, name: &str) -> PathBuf {
    if let Ok(entries) = fs::read_dir(parent) {
        for entry in entries.flatten() {
            if entry.path().is_dir()
                && entry.file_name().to_string_lossy().to_lowercase() == name.to_lowercase()
            {
                return entry.path();
            }
        }
    }
    parent.join(name)
}

fn remove_empty_dirs(dir: &Path, root: &Path) {
    let mut current = dir.to_path_buf();
    while current != root && current.starts_with(root) {
        if fs::remove_dir(&current).is_err() {
            break;
        }
        match current.parent() {
            Some(parent) => current = parent.to_path_buf(),
            None => break,
        }
    }
}

// Moves a book within the library to <Category>/<Subcategory>. Never overwrites: clashes get " (2)".
#[tauri::command]
fn move_book(
    app: AppHandle,
    path: String,
    category: String,
    subcategory: Option<String>,
) -> Result<String, String> {
    let root = library_root(&app)?;
    let source = PathBuf::from(&path);
    let source_canon = fs::canonicalize(&source).map_err(|e| e.to_string())?;
    let root_canon = fs::canonicalize(&root).map_err(|e| e.to_string())?;
    if !source_canon.starts_with(&root_canon) || !source.is_file() {
        return Err("That file is not in the Book Library".into());
    }

    let mut target_dir = child_dir(&root, &clean_folder_name(&category)?);
    if let Some(sub) = subcategory.filter(|s| !s.trim().is_empty()) {
        target_dir = child_dir(&target_dir, &clean_folder_name(&sub)?);
    }
    fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;

    let file_name = source.file_name().ok_or("Missing file name")?;
    let mut target = target_dir.join(file_name);
    if target == source {
        return Ok(path);
    }
    let stem = source.file_stem().and_then(|s| s.to_str()).unwrap_or("book").to_string();
    let ext = source.extension().and_then(|s| s.to_str()).unwrap_or("").to_string();
    let mut n = 2;
    while target.exists() {
        target = target_dir.join(format!("{stem} ({n}).{ext}"));
        n += 1;
    }

    fs::rename(&source, &target).map_err(|e| e.to_string())?;
    if let Some(parent) = source.parent() {
        remove_empty_dirs(parent, &root);
    }
    Ok(target.to_string_lossy().into_owned())
}

// Receives the JPEG as a raw IPC body; the book id comes in a header.
#[tauri::command]
fn save_cover(app: AppHandle, request: Request<'_>) -> Result<String, String> {
    let id = request
        .headers()
        .get("x-book-id")
        .and_then(|v| v.to_str().ok())
        .filter(|id| id.len() == 16 && id.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("missing or invalid book id")?
        .to_string();

    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw image bytes".into());
    };

    let dir = covers_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(format!("{id}.jpg"));
    fs::write(&file, bytes).map_err(|e| e.to_string())?;
    Ok(file.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            app.manage(dictionary::init(app.handle()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_books,
            move_book,
            save_cover,
            dictionary::define,
            ai::ai_key_status,
            ai::ai_set_key,
            ai::ai_clear_key,
            ai::explain
        ])
        .run(tauri::generate_context!())
        .expect("error while running Lectio");
}
