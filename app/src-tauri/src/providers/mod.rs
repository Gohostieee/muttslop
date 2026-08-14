mod codex;
pub(crate) mod worker;

use std::{path::Path, sync::Mutex, time::Duration};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_store::StoreExt;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexSettings {
    pub enabled: bool,
    pub executable_mode: String,
    pub executable_path: Option<String>,
    pub health_interval_seconds: u64,
    pub model_override: Option<String>,
    #[serde(default)]
    pub reasoning_effort: Option<String>,
}

impl Default for CodexSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            executable_mode: "automatic".into(),
            executable_path: None,
            health_interval_seconds: 300,
            model_override: None,
            reasoning_effort: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderSettingsDocument {
    pub schema_version: u32,
    pub providers: ProvidersSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProvidersSettings {
    pub codex: CodexSettings,
}

impl Default for ProviderSettingsDocument {
    fn default() -> Self {
        Self {
            schema_version: 1,
            providers: ProvidersSettings {
                codex: CodexSettings::default(),
            },
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderHealth {
    pub provider_id: String,
    pub state: String,
    pub executable_path: Option<String>,
    pub version: Option<String>,
    pub authenticated: Option<bool>,
    pub checked_at: String,
    pub message: Option<String>,
}

impl ProviderHealth {
    fn checking() -> Self {
        Self {
            provider_id: "codex".into(),
            state: "checking".into(),
            executable_path: None,
            version: None,
            authenticated: None,
            checked_at: Utc::now().to_rfc3339(),
            message: None,
        }
    }
}

pub struct ProviderState {
    pub settings: Mutex<ProviderSettingsDocument>,
    pub health: Mutex<ProviderHealth>,
}

impl Default for ProviderState {
    fn default() -> Self {
        Self {
            settings: Mutex::new(ProviderSettingsDocument::default()),
            health: Mutex::new(ProviderHealth::checking()),
        }
    }
}

pub fn load_settings(app: &AppHandle) {
    let Ok(store) = app.store("provider-settings.json") else {
        return;
    };
    let Some(value) = store.get("provider-settings-document") else {
        return;
    };
    let Ok(document) = serde_json::from_value::<ProviderSettingsDocument>(value) else {
        return;
    };
    if document.schema_version == 1 {
        *app.state::<ProviderState>()
            .settings
            .lock()
            .expect("settings lock") = document;
    }
}

fn save_settings(app: &AppHandle, document: &ProviderSettingsDocument) -> Result<(), String> {
    let store = app
        .store("provider-settings.json")
        .map_err(|e| e.to_string())?;
    store.set(
        "provider-settings-document",
        serde_json::to_value(document).map_err(|e| e.to_string())?,
    );
    store.save().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_provider_settings(state: State<'_, ProviderState>) -> ProviderSettingsDocument {
    state.settings.lock().expect("settings lock").clone()
}

#[tauri::command]
pub fn update_provider_settings(
    app: AppHandle,
    state: State<'_, ProviderState>,
    settings: CodexSettings,
) -> Result<ProviderSettingsDocument, String> {
    if settings.executable_mode != "automatic" && settings.executable_mode != "custom" {
        return Err("Invalid executable mode.".into());
    }
    if settings.executable_mode == "custom"
        && settings.executable_path.as_deref().unwrap_or("").is_empty()
    {
        return Err("Choose an absolute Codex executable path.".into());
    }
    let document = ProviderSettingsDocument {
        schema_version: 1,
        providers: ProvidersSettings { codex: settings },
    };
    save_settings(&app, &document)?;
    *state.settings.lock().expect("settings lock") = document.clone();
    let app_copy = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _ = refresh_health_internal(&app_copy);
    });
    Ok(document)
}

#[tauri::command]
pub fn get_provider_health(state: State<'_, ProviderState>) -> ProviderHealth {
    state.health.lock().expect("health lock").clone()
}

#[tauri::command]
pub async fn refresh_provider_health(app: AppHandle) -> Result<ProviderHealth, String> {
    tauri::async_runtime::spawn_blocking(move || refresh_health_internal(&app))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn list_codex_models(app: AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (health, _) = require_available(&app)?;
        let codex_path = health
            .executable_path
            .ok_or("Resolved Codex path is unavailable.")?;
        let mut child = worker::spawn(&app)?;
        let result = (|| {
            let mut reader = worker::initialize(&mut child, Path::new(&codex_path))?;
            worker::write_message(
                &mut child,
                &json!({ "protocolVersion": 1, "requestId": "models", "type": "list_models" }),
            )?;
            loop {
                let response = worker::read_message(&mut reader)?;
                if response.get("requestId").and_then(Value::as_str) != Some("models") {
                    continue;
                }
                return match response.get("type").and_then(Value::as_str) {
                    Some("models_listed") => response
                        .get("models")
                        .cloned()
                        .ok_or("The worker returned no model catalog.".into()),
                    Some("worker_error") => Err(response
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("Codex models could not be loaded.")
                        .to_string()),
                    _ => Err("The worker returned an unexpected model response.".into()),
                };
            }
        })();
        let _ = child.kill();
        let _ = child.wait();
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn refresh_health_internal(app: &AppHandle) -> Result<ProviderHealth, String> {
    let state = app.state::<ProviderState>();
    let settings = state
        .settings
        .lock()
        .expect("settings lock")
        .providers
        .codex
        .clone();
    *state.health.lock().expect("health lock") = ProviderHealth::checking();
    let _ = app.emit(
        "provider-health-changed",
        state.health.lock().expect("health lock").clone(),
    );
    let health = codex::check_health(app, &settings);
    *state.health.lock().expect("health lock") = health.clone();
    let _ = app.emit("provider-health-changed", &health);
    Ok(health)
}

pub(crate) fn require_available(
    app: &AppHandle,
) -> Result<(ProviderHealth, CodexSettings), String> {
    let state = app.state::<ProviderState>();
    let settings = state
        .settings
        .lock()
        .expect("settings lock")
        .providers
        .codex
        .clone();
    let health = codex::check_health(app, &settings);
    *state.health.lock().expect("health lock") = health.clone();
    let _ = app.emit("provider-health-changed", &health);
    if health.state != "available" {
        return Err(health
            .message
            .clone()
            .unwrap_or_else(|| "Codex is not available. Open Provider Settings.".into()));
    }
    Ok((health, settings))
}

pub fn start_health_scheduler(app: AppHandle) {
    let startup = app.clone();
    std::thread::spawn(move || loop {
        let interval = app
            .state::<ProviderState>()
            .settings
            .lock()
            .expect("settings lock")
            .providers
            .codex
            .health_interval_seconds;
        if interval == 0 {
            std::thread::sleep(Duration::from_secs(30));
            continue;
        }
        std::thread::sleep(Duration::from_secs(interval.max(10)));
        let _ = refresh_health_internal(&app);
    });
    tauri::async_runtime::spawn_blocking(move || {
        let _ = refresh_health_internal(&startup);
    });
}
