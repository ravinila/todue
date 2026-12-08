#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{fs, io::ErrorKind, path::PathBuf};
use tauri::Manager;

/// The app's five names, each with its dock icon. Also the allowlist for `set_state`.
const STATES: [(&str, &[u8]); 5] = [
    ("todo", include_bytes!("../icons/state/todo.png")),
    ("todue", include_bytes!("../icons/state/todue.png")),
    ("overdue", include_bytes!("../icons/state/overdue.png")),
    ("todoing", include_bytes!("../icons/state/todoing.png")),
    ("todone", include_bytes!("../icons/state/todone.png")),
];

/// The one todo file: $TODUE_FILE if set, else ~/todue.todo.
fn todo_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(p) = std::env::var_os("TODUE_FILE") {
        return Ok(p.into());
    }
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let (new, old) = (home.join("todue.todo"), home.join("bestodo.todo"));
    // One-time move from the app's old name. Never overwrites an existing todue.todo.
    if !new.exists() && old.exists() {
        fs::rename(&old, &new).map_err(|e| e.to_string())?;
    }
    Ok(new)
}

#[tauri::command]
fn file_path(app: tauri::AppHandle) -> Result<String, String> {
    Ok(todo_path(&app)?.to_string_lossy().into_owned())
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

/// The list's state becomes the window title and the dock icon.
#[tauri::command]
fn set_state(app: tauri::AppHandle, window: tauri::WebviewWindow, state: String) -> Result<(), String> {
    let &(name, png) = STATES.iter().find(|(n, _)| *n == state).ok_or("unknown state")?;
    window.set_title(name).map_err(|e| e.to_string())?;
    // ponytail: dock icon is macOS only; Windows/Linux keep the static icon until someone needs it there
    #[cfg(target_os = "macos")]
    app.run_on_main_thread(move || set_dock_icon(png)).map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "macos"))]
    let _ = (app, png);
    Ok(())
}

#[cfg(target_os = "macos")]
fn set_dock_icon(png: &[u8]) {
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;

    let Some(mtm) = MainThreadMarker::new() else { return };
    if let Some(image) = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(png)) {
        // SAFETY: called on the main thread with a valid, non-nil image.
        unsafe { NSApplication::sharedApplication(mtm).setApplicationIconImage(Some(&image)) };
    }
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![file_path, load, save, set_state])
        .run(tauri::generate_context!())
        .expect("error while running todue");
}
