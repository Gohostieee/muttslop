use std::{
    collections::BTreeMap,
    fs::File,
    io::Read,
    path::{Component, Path},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::SystemTime,
};

use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileEntry {
    pub hash: String,
    pub size: u64,
}

#[derive(Debug, Clone)]
pub struct FileIdentity {
    pub size: u64,
    pub modified: Option<SystemTime>,
}

#[derive(Debug, Clone)]
pub struct ScanSnapshot {
    pub files: BTreeMap<String, FileEntry>,
    pub warnings: Vec<String>,
}

pub fn scan(root: &Path, cancelled: Arc<AtomicBool>) -> Result<ScanSnapshot, String> {
    let mut builder = WalkBuilder::new(root);
    builder
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .require_git(false)
        .follow_links(false);
    let mut files = BTreeMap::new();
    let mut warnings = Vec::new();

    for result in builder.build() {
        if cancelled.load(Ordering::Relaxed) {
            return Err("cancelled".into());
        }
        let entry = match result {
            Ok(entry) => entry,
            Err(error) => return Err(format!("Project scan failed: {error}")),
        };
        let path = entry.path();
        if path == root {
            continue;
        }
        let relative = path
            .strip_prefix(root)
            .map_err(|_| "A scanned path escaped the project root.".to_string())?;
        if excluded(relative) {
            if entry.file_type().is_some_and(|kind| kind.is_dir()) { /* ignore walker may still descend; entries are filtered below */
            }
            continue;
        }
        let Some(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() || file_type.is_symlink() {
            continue;
        }
        let normalized = match normalize_relative(relative) {
            Ok(path) => path,
            Err(message) => {
                warnings.push(message);
                continue;
            }
        };
        let file = hash_stable(path, &cancelled)?;
        files.insert(normalized, file);
    }
    Ok(ScanSnapshot { files, warnings })
}

fn excluded(relative: &Path) -> bool {
    let mut components = relative.components();
    let first = components.next().and_then(|part| match part {
        Component::Normal(value) => value.to_str(),
        _ => None,
    });
    if matches!(first, Some(".git" | ".hg" | ".svn")) {
        return true;
    }
    first == Some(".muttslop")
        && components.next().and_then(|part| match part {
            Component::Normal(value) => value.to_str(),
            _ => None,
        }) == Some("architecture")
}

pub fn normalize_relative(path: &Path) -> Result<String, String> {
    let mut parts = Vec::new();
    for component in path.components() {
        match component {
            Component::Normal(value) => parts.push(value.to_str().ok_or_else(|| {
                format!(
                    "Skipped a path with unsupported encoding: {}",
                    path.display()
                )
            })?),
            _ => return Err(format!("Invalid project-relative path: {}", path.display())),
        }
    }
    if parts.is_empty() {
        return Err("Empty project-relative path.".into());
    }
    Ok(parts.join("/"))
}

fn hash_stable(path: &Path, cancelled: &AtomicBool) -> Result<FileEntry, String> {
    for attempt in 0..2 {
        let before =
            std::fs::metadata(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
        let before_identity = FileIdentity {
            size: before.len(),
            modified: before.modified().ok(),
        };
        let mut file =
            File::open(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
        let mut hasher = blake3::Hasher::new();
        let mut buffer = [0_u8; 64 * 1024];
        loop {
            if cancelled.load(Ordering::Relaxed) {
                return Err("cancelled".into());
            }
            let count = file
                .read(&mut buffer)
                .map_err(|e| format!("Cannot hash {}: {e}", path.display()))?;
            if count == 0 {
                break;
            }
            hasher.update(&buffer[..count]);
        }
        let after = std::fs::metadata(path)
            .map_err(|e| format!("Cannot recheck {}: {e}", path.display()))?;
        let after_identity = FileIdentity {
            size: after.len(),
            modified: after.modified().ok(),
        };
        if before_identity.size == after_identity.size
            && before_identity.modified == after_identity.modified
        {
            return Ok(FileEntry {
                hash: hasher.finalize().to_hex().to_string(),
                size: after.len(),
            });
        }
        if attempt == 1 {
            return Err("Project changed during scan; try again.".into());
        }
    }
    unreachable!()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn normalizes_relative_paths() {
        assert_eq!(
            normalize_relative(Path::new("src\\main.rs")).unwrap(),
            "src/main.rs"
        );
        assert!(normalize_relative(Path::new("../secret")).is_err());
    }

    #[test]
    fn honors_gitignore_negation_and_artifact_exclusions() {
        let directory = tempfile::tempdir().unwrap();
        fs::write(
            directory.path().join(".gitignore"),
            "ignored/*\n!ignored/keep.txt\n",
        )
        .unwrap();
        fs::create_dir_all(directory.path().join("ignored")).unwrap();
        fs::write(directory.path().join("ignored/drop.txt"), "drop").unwrap();
        fs::write(directory.path().join("ignored/keep.txt"), "keep").unwrap();
        fs::write(directory.path().join("visible.bin"), [0_u8, 159, 255]).unwrap();
        fs::create_dir_all(directory.path().join(".muttslop/architecture")).unwrap();
        fs::write(
            directory
                .path()
                .join(".muttslop/architecture/architecture.mmd"),
            "generated",
        )
        .unwrap();
        let snapshot = scan(directory.path(), Arc::new(AtomicBool::new(false))).unwrap();
        assert!(snapshot.files.contains_key("ignored/keep.txt"));
        assert!(!snapshot.files.contains_key("ignored/drop.txt"));
        assert!(snapshot.files.contains_key("visible.bin"));
        assert!(!snapshot
            .files
            .keys()
            .any(|path| path.starts_with(".muttslop/architecture/")));
    }

    #[test]
    fn cancellation_stops_scan() {
        let directory = tempfile::tempdir().unwrap();
        fs::write(directory.path().join("file.txt"), "content").unwrap();
        let cancelled = Arc::new(AtomicBool::new(true));
        assert_eq!(scan(directory.path(), cancelled).unwrap_err(), "cancelled");
    }
}
