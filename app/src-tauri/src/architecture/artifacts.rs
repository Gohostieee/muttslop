use std::{
    fs::{self, File},
    io::Write,
    path::{Path, PathBuf},
};

use chrono::Utc;
use serde::Serialize;

use super::{
    scanner::FileEntry,
    tracker::{self, Diagram, Generator, Tracker},
};

pub const ARTIFACT_DIRECTORY: &str = ".muttslop/architecture";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactRead {
    pub id: String,
    pub source: String,
    pub generated_at: String,
    pub label: String,
    pub stale: bool,
}

pub fn paths(root: &Path) -> (PathBuf, PathBuf, PathBuf) {
    let directory = root.join(ARTIFACT_DIRECTORY);
    (
        directory.join("architecture.mmd"),
        directory.join("tracker.json"),
        directory,
    )
}

pub fn read(root: &Path) -> Result<(Option<ArtifactRead>, Option<Tracker>), String> {
    let (diagram_path, tracker_path, directory) = paths(root);
    cleanup_temps(&directory);
    let bytes = match fs::read(&diagram_path) {
        Ok(bytes) if !bytes.is_empty() => bytes,
        Ok(_) => return Ok((None, None)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok((None, None)),
        Err(error) => return Err(format!("Saved architecture could not be read: {error}")),
    };
    let source = String::from_utf8(bytes.clone())
        .map_err(|_| "Saved architecture is not UTF-8.".to_string())?;
    let tracker = fs::read(&tracker_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Tracker>(&bytes).ok())
        .and_then(|value| tracker::validate(value, &bytes_for_hash(&diagram_path)).ok());
    let stale = tracker.is_none();
    let generated_at = tracker
        .as_ref()
        .map(|value| value.synced_at.clone())
        .or_else(|| {
            fs::metadata(&diagram_path)
                .ok()
                .and_then(|m| m.modified().ok())
                .map(chrono::DateTime::<Utc>::from)
                .map(|date| date.to_rfc3339())
        })
        .unwrap_or_else(|| Utc::now().to_rfc3339());
    let id = blake3::hash(source.as_bytes()).to_hex()[..16].to_string();
    Ok((
        Some(ArtifactRead {
            id,
            source,
            generated_at,
            label: "Codebase architecture".into(),
            stale,
        }),
        tracker,
    ))
}

fn bytes_for_hash(path: &Path) -> Vec<u8> {
    fs::read(path).unwrap_or_default()
}

pub fn commit(
    root: &Path,
    source: &str,
    files: std::collections::BTreeMap<String, FileEntry>,
    provider_version: String,
    model: Option<String>,
) -> Result<ArtifactRead, String> {
    let (diagram_path, tracker_path, directory) = paths(root);
    fs::create_dir_all(&directory)
        .map_err(|e| format!("Architecture directory could not be created: {e}"))?;
    let diagram_temp = directory.join("architecture.mmd.tmp");
    let tracker_temp = directory.join("tracker.json.tmp");
    write_flush(&diagram_temp, source.as_bytes())?;
    let diagram_hash = blake3::hash(source.as_bytes()).to_hex().to_string();
    let synced_at = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let tracker = Tracker {
        schema_version: tracker::TRACKER_SCHEMA_VERSION,
        hash_algorithm: tracker::HASH_ALGORITHM.into(),
        synced_at: synced_at.clone(),
        generator: Generator {
            provider: "codex".into(),
            provider_version,
            sdk_version: crate::providers::worker::SDK_VERSION.into(),
            model,
        },
        diagram: Diagram {
            path: tracker::DIAGRAM_PATH.into(),
            hash: diagram_hash,
        },
        files,
    };
    write_flush(
        &tracker_temp,
        &serde_json::to_vec_pretty(&tracker).map_err(|e| e.to_string())?,
    )?;
    replace(&diagram_temp, &diagram_path)?;
    replace(&tracker_temp, &tracker_path)?;
    Ok(ArtifactRead {
        id: blake3::hash(source.as_bytes()).to_hex()[..16].to_string(),
        source: source.into(),
        generated_at: synced_at,
        label: "Codebase architecture".into(),
        stale: false,
    })
}

fn write_flush(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file =
        File::create(path).map_err(|e| format!("Cannot write {}: {e}", path.display()))?;
    file.write_all(bytes)
        .and_then(|_| file.flush())
        .and_then(|_| file.sync_all())
        .map_err(|e| format!("Cannot flush {}: {e}", path.display()))
}

fn replace(from: &Path, to: &Path) -> Result<(), String> {
    match fs::rename(from, to) {
        Ok(()) => Ok(()),
        Err(_) if to.exists() => {
            fs::remove_file(to).map_err(|e| e.to_string())?;
            fs::rename(from, to).map_err(|e| format!("Cannot replace {}: {e}", to.display()))
        }
        Err(error) => Err(format!("Cannot replace {}: {error}", to.display())),
    }
}

fn cleanup_temps(directory: &Path) {
    let Ok(entries) = fs::read_dir(directory) else {
        return;
    };
    for entry in entries.flatten() {
        if entry.file_name().to_string_lossy().ends_with(".tmp") {
            let _ = fs::remove_file(entry.path());
        }
    }
}
