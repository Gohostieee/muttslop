mod artifacts;
mod scanner;
mod tracker;

use std::{
    collections::{BTreeMap, HashMap},
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

use self::{artifacts::ArtifactRead, scanner::FileEntry, tracker::ChangeSet};

const MAX_MERMAID_BYTES: usize = 768 * 1024;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTarget {
    pub project_id: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeCounts {
    pub added: usize,
    pub modified: usize,
    pub deleted: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobArtifact {
    pub id: String,
    pub source: String,
    pub generated_at: String,
    pub label: String,
    pub stale: bool,
    pub job_id: String,
    pub unchanged: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchitectureJob {
    pub job_id: String,
    pub project_id: String,
    pub status: String,
    pub stage: String,
    pub mode: Option<String>,
    pub changes: Option<ChangeCounts>,
    pub message: String,
    pub activity: Vec<JobActivity>,
    pub artifact: Option<JobArtifact>,
    pub error_code: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobActivity {
    pub id: String,
    pub kind: String,
    pub status: String,
    pub message: String,
    pub occurred_at: String,
}

struct PendingCandidate {
    root: PathBuf,
    source: String,
    files: BTreeMap<String, FileEntry>,
    provider_version: String,
    model: Option<String>,
}

struct JobInternal {
    public: ArchitectureJob,
    cancelled: Arc<AtomicBool>,
    pending: Option<PendingCandidate>,
}

#[derive(Default)]
pub struct ArchitectureState {
    projects: Mutex<HashMap<String, PathBuf>>,
    jobs: Mutex<HashMap<String, JobInternal>>,
    active_job: Mutex<Option<String>>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct AgentOutput {
    mermaid: String,
    summary: String,
    inspected_files: Vec<String>,
    impacted_areas: Vec<String>,
    warnings: Vec<String>,
}

#[tauri::command]
pub async fn read_architecture_artifact(
    target: ProjectTarget,
    state: State<'_, ArchitectureState>,
) -> Result<Option<ArtifactRead>, String> {
    let root = bind_project(&state, &target)?;
    tauri::async_runtime::spawn_blocking(move || {
        artifacts::read(&root).map(|(artifact, _)| artifact)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn start_architecture_sync(
    app: AppHandle,
    target: ProjectTarget,
    force_full_sync: bool,
    state: State<'_, ArchitectureState>,
) -> Result<ArchitectureJob, String> {
    let root = bind_project(&state, &target)?;
    let mut active = state.active_job.lock().expect("active job lock");
    if active.is_some() {
        return Err("Another Architecture sync is already running.".into());
    }
    let job_id = uuid::Uuid::new_v4().to_string();
    *active = Some(job_id.clone());
    drop(active);
    let public = ArchitectureJob {
        job_id: job_id.clone(),
        project_id: target.project_id.clone(),
        status: "running".into(),
        stage: "scanning".into(),
        mode: None,
        changes: None,
        message: "Scanning project".into(),
        activity: Vec::new(),
        artifact: None,
        error_code: None,
    };
    state.jobs.lock().expect("jobs lock").insert(
        job_id.clone(),
        JobInternal {
            public: public.clone(),
            cancelled: Arc::new(AtomicBool::new(false)),
            pending: None,
        },
    );
    let app_copy = app.clone();
    let project_id = target.project_id;
    tauri::async_runtime::spawn_blocking(move || {
        let result = perform_sync(&app_copy, &job_id, &project_id, &root, force_full_sync);
        if let Err(message) = result {
            let cancelled = message == "cancelled";
            finish_error(
                &app_copy,
                &job_id,
                if cancelled { "cancelled" } else { "failed" },
                if cancelled {
                    "cancelled"
                } else {
                    classify_error(&message)
                },
                if cancelled {
                    "Architecture sync cancelled."
                } else {
                    &message
                },
            );
        }
        *app_copy
            .state::<ArchitectureState>()
            .active_job
            .lock()
            .expect("active job lock") = None;
    });
    Ok(public)
}

#[tauri::command]
pub fn get_architecture_job(
    job_id: String,
    state: State<'_, ArchitectureState>,
) -> Result<ArchitectureJob, String> {
    state
        .jobs
        .lock()
        .expect("jobs lock")
        .get(&job_id)
        .map(|job| job.public.clone())
        .ok_or("Architecture job was not found.".into())
}

#[tauri::command]
pub fn cancel_architecture_sync(
    job_id: String,
    state: State<'_, ArchitectureState>,
) -> Result<(), String> {
    let jobs = state.jobs.lock().expect("jobs lock");
    let job = jobs.get(&job_id).ok_or("Architecture job was not found.")?;
    if job.public.status != "running" {
        return Ok(());
    }
    job.cancelled.store(true, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub async fn commit_architecture_candidate(
    app: AppHandle,
    job_id: String,
    state: State<'_, ArchitectureState>,
) -> Result<ArtifactRead, String> {
    let (pending, cancelled) = {
        let mut jobs = state.jobs.lock().expect("jobs lock");
        let job = jobs
            .get_mut(&job_id)
            .ok_or("Architecture job was not found.")?;
        (
            job.pending
                .take()
                .ok_or("This job has no validated candidate.")?,
            job.cancelled.clone(),
        )
    };
    let job_for_task = job_id.clone();
    let artifact = tauri::async_runtime::spawn_blocking(move || {
        if cancelled.load(Ordering::Relaxed) {
            return Err("cancelled".into());
        }
        let stable = scanner::scan(&pending.root, cancelled)?;
        if stable.files != pending.files {
            return Err(
                "Project changed during generation; resync to include the latest files.".into(),
            );
        }
        artifacts::commit(
            &pending.root,
            &pending.source,
            pending.files,
            pending.provider_version,
            pending.model,
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    let mut jobs = state.jobs.lock().expect("jobs lock");
    if let Some(job) = jobs.get_mut(&job_id) {
        job.public.status = "completed".into();
        job.public.stage = "complete".into();
        job.public.message = "Architecture saved".into();
        job.public.artifact = Some(to_job_artifact(artifact.clone(), &job_for_task, false));
        let _ = app.emit("architecture-sync-finished", &job.public);
    }
    Ok(artifact)
}

fn perform_sync(
    app: &AppHandle,
    job_id: &str,
    _project_id: &str,
    root: &Path,
    force_full_sync: bool,
) -> Result<(), String> {
    let state = app.state::<ArchitectureState>();
    let cancelled = state
        .jobs
        .lock()
        .expect("jobs lock")
        .get(job_id)
        .ok_or("Job disappeared.")?
        .cancelled
        .clone();
    if cancelled.load(Ordering::Relaxed) {
        return Err("cancelled".into());
    }
    let (health, settings) = crate::providers::require_available(app)?;
    progress(app, job_id, "scanning", "Scanning project", None, None);
    let snapshot = scanner::scan(root, cancelled.clone())?;
    let checking_message = if snapshot.warnings.is_empty() {
        "Checking for changes".to_string()
    } else {
        format!(
            "Checking for changes ({} unsupported paths skipped)",
            snapshot.warnings.len()
        )
    };
    progress(
        app,
        job_id,
        "checking_changes",
        &checking_message,
        None,
        None,
    );
    let (existing_artifact, previous_tracker) = artifacts::read(root)?;
    let initial = force_full_sync
        || previous_tracker.is_none()
        || existing_artifact
            .as_ref()
            .is_none_or(|artifact| artifact.stale);
    let changes = previous_tracker
        .as_ref()
        .map(|tracker| tracker::diff(&tracker.files, &snapshot.files));
    let counts = if initial {
        ChangeCounts {
            added: snapshot.files.len(),
            modified: 0,
            deleted: 0,
        }
    } else {
        changes.as_ref().map(change_counts).unwrap_or(ChangeCounts {
            added: snapshot.files.len(),
            modified: 0,
            deleted: 0,
        })
    };
    let mode = if initial { "initial" } else { "incremental" };
    progress(
        app,
        job_id,
        "checking_changes",
        "Checking for changes",
        Some(mode),
        Some(counts.clone()),
    );
    if !initial && changes.as_ref().is_some_and(ChangeSet::is_empty) {
        let artifact = existing_artifact.ok_or("Saved architecture is missing.")?;
        let mut jobs = state.jobs.lock().expect("jobs lock");
        let job = jobs.get_mut(job_id).ok_or("Job disappeared.")?;
        job.public.status = "completed".into();
        job.public.stage = "complete".into();
        job.public.message = "Architecture is up to date".into();
        job.public.artifact = Some(to_job_artifact(artifact, job_id, true));
        let _ = app.emit("architecture-sync-finished", &job.public);
        return Ok(());
    }
    progress(
        app,
        job_id,
        "starting_codex",
        "Starting Codex",
        Some(mode),
        Some(counts),
    );
    let prompt = build_prompt(initial, existing_artifact.as_ref(), changes.as_ref())?;
    let output = run_worker(
        app,
        job_id,
        root,
        &health
            .executable_path
            .ok_or("Resolved Codex path is unavailable.")?,
        &prompt,
        settings.model_override.clone(),
        settings.reasoning_effort.clone(),
        &cancelled,
    )?;
    validate_output(&output)?;
    progress(
        app,
        job_id,
        "validating",
        "Validating diagram",
        Some(mode),
        None,
    );
    let stable = scanner::scan(root, cancelled.clone())?;
    if stable.files != snapshot.files {
        return Err(
            "Project changed during generation; resync to include the latest files.".into(),
        );
    }
    let source = output.mermaid.clone();
    let candidate = JobArtifact {
        id: job_id.into(),
        source: source.clone(),
        generated_at: Utc::now().to_rfc3339(),
        label: if output.summary.trim().is_empty() {
            "Codebase architecture".into()
        } else {
            output.summary.chars().take(160).collect()
        },
        stale: false,
        job_id: job_id.into(),
        unchanged: false,
    };
    let mut jobs = state.jobs.lock().expect("jobs lock");
    let job = jobs.get_mut(job_id).ok_or("Job disappeared.")?;
    job.pending = Some(PendingCandidate {
        root: root.to_path_buf(),
        source,
        files: snapshot.files,
        provider_version: health.version.unwrap_or_default(),
        model: settings.model_override,
    });
    job.public.status = "awaiting_validation".into();
    job.public.stage = "validating".into();
    job.public.message = "Validating diagram".into();
    job.public.artifact = Some(candidate);
    let _ = app.emit("architecture-sync-finished", &job.public);
    Ok(())
}

fn run_worker(
    app: &AppHandle,
    job_id: &str,
    root: &Path,
    codex_path: &str,
    prompt: &str,
    model: Option<String>,
    reasoning_effort: Option<String>,
    cancelled: &Arc<AtomicBool>,
) -> Result<AgentOutput, String> {
    let mut child = crate::providers::worker::spawn(app)?;
    let mut reader = crate::providers::worker::initialize(&mut child, Path::new(codex_path))?;
    crate::providers::worker::write_message(
        &mut child,
        &json!({
            "protocolVersion": 1, "requestId": job_id, "type": "start_job", "job": {
                "jobId": job_id, "kind": "architecture_sync", "workingDirectory": root, "prompt": prompt,
                "outputSchema": output_schema(), "model": model, "reasoningEffort": reasoning_effort, "isGitRepository": root.join(".git").exists(),
                "execution": { "sandboxMode": "read-only", "approvalPolicy": "never", "networkAccessEnabled": false }
            }
        }),
    )?;
    let done = Arc::new(AtomicBool::new(false));
    let cancel_flag = cancelled.clone();
    let watcher_done = done.clone();
    let watcher_job = job_id.to_string();
    let mut stdin = child.stdin.take().ok_or("Worker stdin is unavailable.")?;
    let watcher = std::thread::spawn(move || {
        while !watcher_done.load(Ordering::Relaxed) {
            if cancel_flag.load(Ordering::Relaxed) {
                let message = json!({ "protocolVersion": 1, "requestId": format!("cancel-{watcher_job}"), "type": "cancel_job", "jobId": watcher_job });
                if let Ok(bytes) = serde_json::to_vec(&message) {
                    let _ = stdin.write_all(&bytes);
                    let _ = stdin.write_all(b"\n");
                    let _ = stdin.flush();
                }
                break;
            }
            std::thread::sleep(Duration::from_millis(75));
        }
    });
    let result = loop {
        let event = crate::providers::worker::read_message(&mut reader)?;
        match event.get("type").and_then(Value::as_str) {
            Some("job_progress") => progress(
                app,
                job_id,
                "exploring",
                "Exploring codebase or affected areas",
                None,
                None,
            ),
            Some("job_item") => record_activity(
                app,
                job_id,
                event
                    .get("itemId")
                    .and_then(Value::as_str)
                    .unwrap_or("activity"),
                event
                    .get("itemType")
                    .and_then(Value::as_str)
                    .unwrap_or("activity"),
                event
                    .get("itemStatus")
                    .and_then(Value::as_str)
                    .unwrap_or("running"),
            ),
            Some("job_completed") => {
                break serde_json::from_value::<AgentOutput>(
                    event
                        .get("output")
                        .cloned()
                        .ok_or("Worker completed without output.")?,
                )
                .map_err(|e| format!("Codex returned invalid structured output: {e}"))
            }
            Some("job_cancelled") => break Err("cancelled".into()),
            Some("job_failed") | Some("worker_error") => {
                break Err(event
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("The Codex worker failed.")
                    .to_string())
            }
            _ => {}
        }
    };
    done.store(true, Ordering::Relaxed);
    let _ = watcher.join();
    let _ = child.kill();
    let _ = child.wait();
    result
}

fn activity_message(kind: &str, status: &str) -> &'static str {
    let finished = status == "completed";
    match (kind, finished) {
        ("reasoning", false) => "Analyzing repository context",
        ("reasoning", true) => "Repository analysis updated",
        ("command_execution", false) => "Inspecting project files",
        ("command_execution", true) => "Project inspection completed",
        ("todo_list", false) => "Planning the architecture analysis",
        ("todo_list", true) => "Analysis plan completed",
        ("agent_message", _) => "Preparing the architecture map",
        ("mcp_tool_call", false) => "Using a repository analysis tool",
        ("mcp_tool_call", true) => "Repository tool completed",
        ("web_search", false) => "Checking supporting context",
        ("web_search", true) => "Supporting context checked",
        ("file_change", _) => "Processing generated output",
        ("error", _) => "Codex reported an activity error",
        (_, false) => "Codex is working",
        (_, true) => "Codex activity completed",
    }
}

fn record_activity(app: &AppHandle, job_id: &str, item_id: &str, kind: &str, status: &str) {
    let state = app.state::<ArchitectureState>();
    let mut jobs = state.jobs.lock().expect("jobs lock");
    let Some(job) = jobs.get_mut(job_id) else {
        return;
    };
    let message = activity_message(kind, status).to_string();
    if let Some(existing) = job
        .public
        .activity
        .iter_mut()
        .find(|item| item.id == item_id)
    {
        existing.status = status.into();
        existing.message = message;
        existing.occurred_at = Utc::now().to_rfc3339();
    } else {
        job.public.activity.push(JobActivity {
            id: item_id.into(),
            kind: kind.into(),
            status: status.into(),
            message,
            occurred_at: Utc::now().to_rfc3339(),
        });
        if job.public.activity.len() > 24 {
            job.public.activity.remove(0);
        }
    }
    let _ = app.emit("architecture-sync-progress", &job.public);
}

fn output_schema() -> Value {
    json!({
        "type": "object", "additionalProperties": false,
        "required": ["mermaid", "summary", "inspectedFiles", "impactedAreas", "warnings"],
        "properties": {
            "mermaid": { "type": "string", "minLength": 1, "maxLength": MAX_MERMAID_BYTES },
            "summary": { "type": "string", "maxLength": 1000 },
            "inspectedFiles": { "type": "array", "maxItems": 5000, "items": { "type": "string", "maxLength": 1024 } },
            "impactedAreas": { "type": "array", "maxItems": 500, "items": { "type": "string", "maxLength": 500 } },
            "warnings": { "type": "array", "maxItems": 500, "items": { "type": "string", "maxLength": 1000 } }
        }
    })
}

fn build_prompt(
    initial: bool,
    artifact: Option<&ArtifactRead>,
    changes: Option<&ChangeSet>,
) -> Result<String, String> {
    if initial {
        return Ok(include_str!("prompt-initial.md").into());
    }
    let diagram = artifact.ok_or("Incremental sync requires the current diagram.")?;
    let changes =
        serde_json::to_string_pretty(changes.ok_or("Incremental sync requires a change set.")?)
            .map_err(|e| e.to_string())?;
    let prompt = format!(
        "{}\n\nCURRENT MERMAID:\n{}\n\nNORMALIZED CHANGE SET:\n{}",
        include_str!("prompt-incremental.md"),
        diagram.source,
        changes
    );
    if prompt.len() > crate::providers::worker::MAX_MESSAGE_BYTES - 64 * 1024 {
        return Err("The incremental sync context is too large for the worker protocol.".into());
    }
    Ok(prompt)
}

fn validate_output(output: &AgentOutput) -> Result<(), String> {
    if output.mermaid.trim().is_empty()
        || output.mermaid.len() > MAX_MERMAID_BYTES
        || output.mermaid.contains("```")
    {
        return Err("Codex returned an invalid Mermaid document.".into());
    }
    if output.inspected_files.len() > 5000
        || output.impacted_areas.len() > 500
        || output.warnings.len() > 500
    {
        return Err("Codex returned oversized structured output.".into());
    }
    Ok(())
}

fn bind_project(state: &ArchitectureState, target: &ProjectTarget) -> Result<PathBuf, String> {
    if target.project_id.trim().is_empty() {
        return Err("Project identifier is missing.".into());
    }
    let root = PathBuf::from(&target.path).canonicalize().map_err(|_| {
        "Project path is missing or inaccessible. Repair or remove the project entry.".to_string()
    })?;
    if !root.is_dir() {
        return Err("Project path is not a directory.".into());
    }
    let mut projects = state.projects.lock().expect("projects lock");
    if let Some(existing) = projects.get(&target.project_id) {
        if existing != &root {
            return Err("The project identifier is already bound to another folder.".into());
        }
    }
    projects.insert(target.project_id.clone(), root.clone());
    Ok(root)
}

fn progress(
    app: &AppHandle,
    job_id: &str,
    stage: &str,
    message: &str,
    mode: Option<&str>,
    changes: Option<ChangeCounts>,
) {
    let state = app.state::<ArchitectureState>();
    let mut jobs = state.jobs.lock().expect("jobs lock");
    if let Some(job) = jobs.get_mut(job_id) {
        job.public.stage = stage.into();
        job.public.message = message.into();
        if let Some(mode) = mode {
            job.public.mode = Some(mode.into());
        }
        if let Some(changes) = changes {
            job.public.changes = Some(changes);
        }
        let _ = app.emit("architecture-sync-progress", &job.public);
    }
}

fn finish_error(app: &AppHandle, job_id: &str, status: &str, code: &str, message: &str) {
    eprintln!("[architecture-sync] job={job_id} status={status} code={code} error={message}");
    let state = app.state::<ArchitectureState>();
    let mut jobs = state.jobs.lock().expect("jobs lock");
    if let Some(job) = jobs.get_mut(job_id) {
        job.public.status = status.into();
        job.public.message = message.into();
        job.public.error_code = Some(code.into());
        let _ = app.emit("architecture-sync-finished", &job.public);
    }
}

fn classify_error(message: &str) -> &'static str {
    let lower = message.to_lowercase();
    if lower.contains("codex") && lower.contains("login") {
        "authentication_required"
    } else if lower.contains("worker") {
        "worker_unavailable"
    } else if lower.contains("project changed") {
        "project_changed"
    } else if lower.contains("scan") || lower.contains("cannot read") {
        "scan_failed"
    } else if lower.contains("mermaid") || lower.contains("structured") {
        "invalid_output"
    } else {
        "sync_failed"
    }
}

fn change_counts(changes: &ChangeSet) -> ChangeCounts {
    ChangeCounts {
        added: changes.added.len(),
        modified: changes.modified.len(),
        deleted: changes.deleted.len(),
    }
}
fn to_job_artifact(value: ArtifactRead, job_id: &str, unchanged: bool) -> JobArtifact {
    JobArtifact {
        id: value.id,
        source: value.source,
        generated_at: value.generated_at,
        label: value.label,
        stale: value.stale,
        job_id: job_id.into(),
        unchanged,
    }
}
