use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
};

use serde::{Deserialize, Serialize};

use super::scanner::FileEntry;

pub const TRACKER_SCHEMA_VERSION: u32 = 1;
pub const HASH_ALGORITHM: &str = "blake3";
pub const DIAGRAM_PATH: &str = ".muttslop/architecture/architecture.mmd";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tracker {
    pub schema_version: u32,
    pub hash_algorithm: String,
    pub synced_at: String,
    pub generator: Generator,
    pub diagram: Diagram,
    pub files: BTreeMap<String, FileEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Generator {
    pub provider: String,
    pub provider_version: String,
    pub sdk_version: String,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Diagram {
    pub path: String,
    pub hash: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeSet {
    pub added: Vec<String>,
    pub modified: Vec<String>,
    pub deleted: Vec<DeletedFile>,
    pub probable_renames: Vec<ProbableRename>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DeletedFile {
    pub path: String,
    pub hash: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProbableRename {
    pub from: String,
    pub to: String,
}

impl ChangeSet {
    pub fn total(&self) -> usize {
        self.added.len() + self.modified.len() + self.deleted.len()
    }
    pub fn is_empty(&self) -> bool {
        self.total() == 0
    }
}

pub fn validate(tracker: Tracker, diagram_bytes: &[u8]) -> Result<Tracker, String> {
    if tracker.schema_version != TRACKER_SCHEMA_VERSION || tracker.hash_algorithm != HASH_ALGORITHM
    {
        return Err("Unsupported tracker schema or hash algorithm.".into());
    }
    if tracker.diagram.path != DIAGRAM_PATH
        || tracker.diagram.hash != blake3::hash(diagram_bytes).to_hex().as_str()
    {
        return Err("The diagram and tracker do not match.".into());
    }
    for path in tracker.files.keys() {
        validate_path(path)?;
    }
    Ok(tracker)
}

fn validate_path(path: &str) -> Result<(), String> {
    if path.is_empty()
        || path.starts_with('/')
        || path.contains('\\')
        || Path::new(path).components().any(|part| {
            matches!(
                part,
                std::path::Component::ParentDir
                    | std::path::Component::RootDir
                    | std::path::Component::Prefix(_)
            )
        })
    {
        return Err("Tracker contains an invalid project-relative path.".into());
    }
    Ok(())
}

pub fn diff(
    previous: &BTreeMap<String, FileEntry>,
    current: &BTreeMap<String, FileEntry>,
) -> ChangeSet {
    let mut added = Vec::new();
    let mut modified = Vec::new();
    let mut deleted = Vec::new();
    for (path, entry) in current {
        match previous.get(path) {
            None => added.push(path.clone()),
            Some(old) if old.hash != entry.hash => modified.push(path.clone()),
            _ => {}
        }
    }
    for (path, entry) in previous {
        if !current.contains_key(path) {
            deleted.push(DeletedFile {
                path: path.clone(),
                hash: entry.hash.clone(),
                size: entry.size,
            });
        }
    }
    let added_set: BTreeSet<_> = added.iter().cloned().collect();
    let mut probable_renames = Vec::new();
    for deleted_file in &deleted {
        if let Some(to) = added_set.iter().find(|path| {
            current
                .get(*path)
                .is_some_and(|entry| entry.hash == deleted_file.hash)
        }) {
            probable_renames.push(ProbableRename {
                from: deleted_file.path.clone(),
                to: to.clone(),
            });
        }
    }
    ChangeSet {
        added,
        modified,
        deleted,
        probable_renames,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn entry(hash: &str) -> FileEntry {
        FileEntry {
            hash: hash.into(),
            size: 1,
        }
    }
    #[test]
    fn classifies_changes_and_renames() {
        let before = BTreeMap::from([
            ("old".into(), entry("a")),
            ("same".into(), entry("b")),
            ("changed".into(), entry("c")),
        ]);
        let after = BTreeMap::from([
            ("new".into(), entry("a")),
            ("same".into(), entry("b")),
            ("changed".into(), entry("d")),
        ]);
        let changes = diff(&before, &after);
        assert_eq!(changes.added, ["new"]);
        assert_eq!(changes.modified, ["changed"]);
        assert_eq!(changes.deleted[0].path, "old");
        assert_eq!(changes.probable_renames.len(), 1);
    }
}
