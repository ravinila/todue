#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{fs, io::ErrorKind, path::PathBuf};
use tauri::Manager;

/// The one todo file: $BESTODO_FILE if set, else ~/bestodo.todo.
fn todo_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(p) = std::env::var_os("BESTODO_FILE") {
        return Ok(p.into());
    }
    app.path().home_dir().map(|h| h.join("bestodo.todo")).map_err(|e| e.to_string())
}

/// None = file does not exist yet (first run). Any other read error is surfaced, never treated as empty.
#[tauri::command]
fn load(app: tauri::AppHandle) -> Result<Option<String>, String> {
    match fs::read_to_string(todo_path(&app)?) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Write to a sibling temp file then rename, so a crash mid-write cannot truncate the todo file.
#[tauri::command]
fn save(app: tauri::AppHandle, text: String) -> Result<(), String> {
    let path = todo_path(&app)?;
    let mut tmp = path.clone().into_os_string();
    tmp.push(".tmp");
    fs::write(&tmp, text).and_then(|_| fs::rename(&tmp, &path)).map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![load, save])
        .run(tauri::generate_context!())
        .expect("error while running bestodo");
}
