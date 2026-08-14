use serde::Serialize;
use std::{
    env, fs,
    path::{Path, PathBuf},
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DirectoryEntry {
    name: String,
    path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DirectoryListing {
    path: String,
    display_path: String,
    parent_path: Option<String>,
    directories: Vec<DirectoryEntry>,
}

fn home_directory() -> Result<PathBuf, String> {
    env::var_os("USERPROFILE")
        .or_else(|| env::var_os("HOME"))
        .map(PathBuf::from)
        .ok_or_else(|| "The home directory could not be found.".to_string())
}

fn expand_path(value: &str, home: &Path) -> PathBuf {
    let trimmed = value.trim();
    if trimmed == "~" || trimmed == "~/" || trimmed == "~\\" {
        return home.to_path_buf();
    }
    if let Some(remainder) = trimmed
        .strip_prefix("~/")
        .or_else(|| trimmed.strip_prefix("~\\"))
    {
        return home.join(remainder);
    }
    PathBuf::from(trimmed)
}

fn display_path(path: &Path, home: &Path) -> String {
    if path == home {
        return "~/".to_string();
    }
    if let Ok(remainder) = path.strip_prefix(home) {
        return format!("~/{}", remainder.to_string_lossy().replace('\\', "/"));
    }
    path.to_string_lossy().into_owned()
}

#[tauri::command]
fn list_directories(path: Option<String>) -> Result<DirectoryListing, String> {
    // Canonicalize both sides before comparing them. On Windows, canonicalizing
    // only the requested path adds the `\\?\` prefix, so the home directory no
    // longer matches and the UI displays the much longer raw path instead of `~/`.
    let home = home_directory()?;
    let canonical_home = fs::canonicalize(&home)
        .map_err(|error| format!("Could not open {}: {error}", home.display()))?;
    let requested = path
        .as_deref()
        .map(|value| expand_path(value, &canonical_home))
        .unwrap_or_else(|| canonical_home.clone());
    let current = fs::canonicalize(&requested)
        .map_err(|error| format!("Could not open {}: {error}", requested.display()))?;

    if !current.is_dir() {
        return Err(format!("{} is not a directory.", current.display()));
    }

    let mut directories = fs::read_dir(&current)
        .map_err(|error| format!("Could not read {}: {error}", current.display()))?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let file_type = entry.file_type().ok()?;
            if !file_type.is_dir() {
                return None;
            }
            Some(DirectoryEntry {
                name: entry.file_name().to_string_lossy().into_owned(),
                path: entry.path().to_string_lossy().into_owned(),
            })
        })
        .collect::<Vec<_>>();
    directories.sort_by_key(|entry| entry.name.to_lowercase());

    Ok(DirectoryListing {
        display_path: display_path(&current, &canonical_home),
        parent_path: current
            .parent()
            .map(|parent| parent.to_string_lossy().into_owned()),
        path: current.to_string_lossy().into_owned(),
        directories,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .invoke_handler(tauri::generate_handler![list_directories])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
