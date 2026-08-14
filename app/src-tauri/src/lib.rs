mod architecture;
mod providers;

use architecture::{
    cancel_architecture_sync, commit_architecture_candidate, get_architecture_job,
    read_architecture_artifact, start_architecture_sync,
};
use providers::{
    get_provider_health, get_provider_settings, list_codex_models, refresh_provider_health,
    update_provider_settings,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .manage(providers::ProviderState::default())
        .manage(architecture::ArchitectureState::default())
        .invoke_handler(tauri::generate_handler![
            get_provider_settings,
            update_provider_settings,
            refresh_provider_health,
            get_provider_health,
            list_codex_models,
            read_architecture_artifact,
            start_architecture_sync,
            cancel_architecture_sync,
            get_architecture_job,
            commit_architecture_candidate,
        ])
        .setup(|app| {
            providers::load_settings(app.handle());
            providers::start_health_scheduler(app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
