mod ai;
mod kokoro;
mod voice;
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

const LIBRARY_FOLDER: &str = "Book Library";

// Where the library lives is kept in the app's config folder; until it's changed it's the
// "Book Library" folder on the Desktop (where Lectio 1.0 kept it).
fn location_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("library.json"))
}

fn default_root(app: &AppHandle) -> Result<PathBuf, String> {
    let desktop = app.path().desktop_dir().map_err(|e| e.to_string())?;
    Ok(desktop.join(LIBRARY_FOLDER))
}

fn library_root(app: &AppHandle) -> Result<PathBuf, String> {
    let saved = location_file(app)
        .ok()
        .and_then(|f| fs::read_to_string(f).ok())
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|v| v["root"].as_str().map(PathBuf::from))
        .filter(|p| p.is_absolute());
    match saved {
        Some(root) => Ok(root),
        None => default_root(app),
    }
}

// Books open through the asset protocol, which may only read inside the library.
fn allow_library(app: &AppHandle, root: &Path) {
    let _ = app.asset_protocol_scope().allow_directory(root, true);
}

// The library folder for a place you picked: that folder if it's already called "Book Library"
// (or already holds books in category folders), otherwise a "Book Library" folder inside it.
fn target_for(folder: &Path) -> PathBuf {
    let named = folder.file_name().and_then(|n| n.to_str()).map(|n| n.eq_ignore_ascii_case(LIBRARY_FOLDER)).unwrap_or(false);
    if named {
        folder.to_path_buf()
    } else {
        folder.join(LIBRARY_FOLDER)
    }
}

#[tauri::command]
fn library_target(folder: String) -> Result<String, String> {
    let folder = PathBuf::from(folder);
    if !folder.is_absolute() {
        return Err("Choose a folder on this computer.".into());
    }
    Ok(target_for(&folder).to_string_lossy().into_owned())
}

#[derive(Serialize)]
struct Location {
    root: String,
}

/// Moves everything in `from` into `to`, merging folders and never overwriting a file.
fn move_tree(from: &Path, to: &Path) -> Result<(), String> {
    fs::create_dir_all(to).map_err(|e| format!("Couldn't create {}: {e}", to.display()))?;
    for entry in fs::read_dir(from).map_err(|e| e.to_string())?.flatten() {
        let source = entry.path();
        let mut target = to.join(entry.file_name());
        if source.is_dir() {
            if target.exists() || fs::rename(&source, &target).is_err() {
                // Merge into the folder that's there, or copy across drives.
                move_tree(&source, &target)?;
                let _ = fs::remove_dir(&source);
            }
            continue;
        }
        target = unique_path(&target);
        if fs::rename(&source, &target).is_err() {
            fs::copy(&source, &target).map_err(|e| format!("Couldn't move {}: {e}", source.display()))?;
            fs::remove_file(&source).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// "name.ext", or "name (2).ext" and so on when that's taken.
fn unique_path(target: &Path) -> PathBuf {
    if !target.exists() {
        return target.to_path_buf();
    }
    let dir = target.parent().map(Path::to_path_buf).unwrap_or_default();
    let stem = target.file_stem().and_then(|s| s.to_str()).unwrap_or("book").to_string();
    let ext = target.extension().and_then(|s| s.to_str()).map(|e| format!(".{e}")).unwrap_or_default();
    (2..).map(|n| dir.join(format!("{stem} ({n}){ext}"))).find(|p| !p.exists()).unwrap()
}

fn same_place(a: &Path, b: &Path) -> bool {
    let a = fs::canonicalize(a).unwrap_or_else(|_| a.to_path_buf());
    let b = fs::canonicalize(b).unwrap_or_else(|_| b.to_path_buf());
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

fn inside(child: &Path, parent: &Path) -> bool {
    let c = fs::canonicalize(child).unwrap_or_else(|_| child.to_path_buf()).to_string_lossy().to_lowercase();
    let p = fs::canonicalize(parent).unwrap_or_else(|_| parent.to_path_buf()).to_string_lossy().to_lowercase();
    c.starts_with(&format!("{}\\", p.trim_end_matches('\\')))
}

#[tauri::command]
async fn set_library_location(app: AppHandle, folder: String, move_books: bool) -> Result<Location, String> {
    let folder = PathBuf::from(folder);
    if !folder.is_absolute() || !folder.is_dir() {
        return Err("Choose a folder on this computer.".into());
    }
    let target = target_for(&folder);
    let old = library_root(&app)?;
    if same_place(&old, &target) {
        return Ok(Location { root: old.to_string_lossy().into_owned() });
    }
    if move_books && old.is_dir() {
        if inside(&target, &old) {
            return Err("The new location can't be inside the current library.".into());
        }
        let (from, to) = (old.clone(), target.clone());
        tauri::async_runtime::spawn_blocking(move || {
            move_tree(&from, &to)?;
            let _ = fs::remove_dir(&from);
            Ok::<(), String>(())
        })
        .await
        .map_err(|e| e.to_string())??;
    }
    fs::create_dir_all(&target).map_err(|e| format!("Couldn't create the library folder: {e}"))?;
    let file = location_file(&app)?;
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let root = target.to_string_lossy().into_owned();
    fs::write(&file, serde_json::json!({ "root": root }).to_string()).map_err(|e| format!("Couldn't save the location: {e}"))?;
    allow_library(&app, &target);
    Ok(Location { root })
}

#[tauri::command]
fn open_library_folder(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let root = library_root(&app)?;
    fs::create_dir_all(&root).map_err(|e| format!("Couldn't create the library folder: {e}"))?;
    app.opener().open_path(root.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct Imported {
    added: Vec<String>,
    skipped: usize,
}

/// Copies books from anywhere into the top of the library, where they're sorted into folders.
/// The originals stay where they are; a book that's already in the library is skipped.
#[tauri::command]
async fn import_books(app: AppHandle, paths: Vec<String>) -> Result<Imported, String> {
    let root = library_root(&app)?;
    fs::create_dir_all(&root).map_err(|e| format!("Couldn't create the library folder: {e}"))?;
    allow_library(&app, &root);
    tauri::async_runtime::spawn_blocking(move || {
        // What's there already, by file name and size.
        let mut have = std::collections::HashSet::new();
        for entry in WalkDir::new(&root).into_iter().flatten() {
            if entry.file_type().is_file() {
                if let Ok(meta) = entry.metadata() {
                    have.insert((entry.file_name().to_string_lossy().to_lowercase(), meta.len()));
                }
            }
        }
        let mut added = Vec::new();
        let mut skipped = 0;
        for path in paths {
            let source = PathBuf::from(&path);
            let ext = source.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
            let Ok(meta) = fs::metadata(&source) else { continue };
            if !meta.is_file() || !FORMATS.contains(&ext.as_str()) {
                continue;
            }
            let Some(name) = source.file_name() else { continue };
            if inside(&source, &root) || !have.insert((name.to_string_lossy().to_lowercase(), meta.len())) {
                skipped += 1;
                continue;
            }
            let target = unique_path(&root.join(name));
            fs::copy(&source, &target).map_err(|e| format!("Couldn't copy {}: {e}", source.display()))?;
            added.push(target.to_string_lossy().into_owned());
        }
        Ok(Imported { added, skipped })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn covers_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    Ok(cache.join("covers"))
}

fn text_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    Ok(cache.join("text"))
}

fn valid_id(id: &str) -> bool {
    id.len() == 16 && id.bytes().all(|b| b.is_ascii_hexdigit())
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
/// Removes a book from the library by moving its file to the Recycle Bin, so it can be restored.
#[tauri::command]
fn remove_book(app: AppHandle, path: String) -> Result<(), String> {
    let root = library_root(&app)?;
    let file = PathBuf::from(&path);
    if !file.is_file() || !inside(&file, &root) {
        return Err("That file is not in your library".into());
    }
    trash::delete(&file).map_err(|e| e.to_string())
}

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
        return Err("That file is not in your library".into());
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

// Exports (highlights and notes) are written only as Markdown or text files you chose in the
// Save dialog.
#[tauri::command]
fn save_text(path: String, text: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    let ext = target.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if !matches!(ext.as_str(), "md" | "txt") {
        return Err("Exports are saved as .md or .txt files".into());
    }
    fs::write(&target, text).map_err(|e| format!("Couldn't save the file: {e}"))
}

// Library-wide search. The page extracts each book's text once (pdf.js and foliate already read
// every format) and stores it here, one file per book id, with parts (PDF pages, ebook sections)
// separated by form feeds. Searching then reads these files in Rust.
#[tauri::command]
fn index_sync(app: AppHandle, ids: Vec<String>) -> Result<Vec<String>, String> {
    let dir = text_dir(&app)?;
    let keep: std::collections::HashSet<&str> = ids.iter().map(String::as_str).collect();
    let mut indexed = Vec::new();
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(id) = name.strip_suffix(".txt") else { continue };
            if keep.contains(id) {
                indexed.push(id.to_string());
            } else {
                // The book was removed, moved or replaced.
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    Ok(indexed)
}

#[tauri::command]
fn save_index(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let id = request
        .headers()
        .get("x-book-id")
        .and_then(|v| v.to_str().ok())
        .filter(|id| valid_id(id))
        .ok_or("missing or invalid book id")?
        .to_string();
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw text".into());
    };
    let dir = text_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(dir.join(format!("{id}.txt")), bytes).map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct TextMatch {
    part: usize,
    before: String,
    found: String,
    after: String,
}

#[derive(Serialize)]
struct TextHit {
    id: String,
    count: usize,
    matches: Vec<TextMatch>,
}

fn floor_char(s: &str, mut i: usize) -> usize {
    while i > 0 && !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

fn ceil_char(s: &str, mut i: usize) -> usize {
    while i < s.len() && !s.is_char_boundary(i) {
        i += 1;
    }
    i.min(s.len())
}

fn snippet(s: &str) -> String {
    s.replace('\u{c}', " ").split_whitespace().collect::<Vec<_>>().join(" ")
}

fn search_file(text: &str, needle: &str) -> (usize, Vec<TextMatch>) {
    let lower = text.to_lowercase();
    // Lower-casing can change byte lengths in rare scripts; then snippets come from the lower-case copy.
    let source = if lower.len() == text.len() { text } else { lower.as_str() };
    let mut count = 0;
    let mut matches = Vec::new();
    let mut part = 0;
    let mut scanned = 0;
    for (at, _) in lower.match_indices(needle) {
        count += 1;
        if matches.len() >= 3 {
            if count >= 999 {
                break;
            }
            continue;
        }
        part += lower.as_bytes()[scanned..at].iter().filter(|&&b| b == 0x0c).count();
        scanned = at;
        let end = at + needle.len();
        let from = floor_char(source, at.saturating_sub(70));
        let to = ceil_char(source, end + 90);
        matches.push(TextMatch {
            part,
            before: snippet(&source[from..floor_char(source, at)]),
            found: snippet(&source[floor_char(source, at)..ceil_char(source, end)]),
            after: snippet(&source[ceil_char(source, end)..to]),
        });
    }
    (count, matches)
}

#[tauri::command]
async fn search_index(app: AppHandle, query: String, ids: Vec<String>) -> Result<Vec<TextHit>, String> {
    let dir = text_dir(&app)?;
    let needle = query.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
    if needle.chars().count() < 3 {
        return Ok(Vec::new());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut hits = Vec::new();
        for id in ids.into_iter().filter(|id| valid_id(id)) {
            let Ok(text) = fs::read_to_string(dir.join(format!("{id}.txt"))) else { continue };
            let (count, matches) = search_file(&text, &needle);
            if count > 0 {
                hits.push(TextHit { id, count, matches });
            }
        }
        hits.sort_by(|a, b| b.count.cmp(&a.count));
        hits
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            app.manage(dictionary::init(app.handle()));
            if let Ok(root) = library_root(app.handle()) {
                allow_library(app.handle(), &root);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_books,
            library_target,
            set_library_location,
            open_library_folder,
            import_books,
            ai::ai_sort_books,
            move_book,
            remove_book,
            save_cover,
            save_text,
            index_sync,
            save_index,
            search_index,
            dictionary::define,
            ai::ai_key_status,
            ai::ai_set_key,
            ai::ai_clear_key,
            ai::explain,
            ai::ask_book,
            voice::eleven_key_status,
            voice::eleven_set_key,
            voice::eleven_clear_key,
            voice::eleven_voices,
            voice::eleven_speak,
            kokoro::kokoro_status,
            kokoro::kokoro_voices,
            kokoro::kokoro_download_voice,
            kokoro::kokoro_remove_voice,
            kokoro::kokoro_prepare,
            kokoro::kokoro_speak,
            kokoro::kokoro_cancel
        ])
        .run(tauri::generate_context!())
        .expect("error while running Lectio");
}
