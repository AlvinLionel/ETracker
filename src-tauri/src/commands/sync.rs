use crate::{
    infrastructure::database::Database,
    sync::{SyncHost, SyncHostStatus, SyncInventory, SyncJoinResult},
};
use tauri::{AppHandle, State};

#[tauri::command]
pub fn get_sync_platform() -> &'static str {
    std::env::consts::OS
}

#[tauri::command]
pub fn get_sync_inventory(state: State<'_, Database>) -> Result<SyncInventory, String> {
    crate::sync::local_inventory(state.inner())
}

#[tauri::command]
pub async fn start_sync_host(state: State<'_, SyncHost>, app: AppHandle) -> Result<String, String> {
    state.start(app).await
}

#[tauri::command]
pub fn get_sync_host_status(state: State<'_, SyncHost>) -> Result<SyncHostStatus, String> {
    state.status()
}

#[tauri::command]
pub fn stop_sync_host(state: State<'_, SyncHost>) -> Result<(), String> {
    state.stop()
}

#[tauri::command]
pub async fn join_sync_session(
    state: State<'_, Database>,
    invite_json: String,
) -> Result<SyncJoinResult, String> {
    crate::sync::join_session(&invite_json, state.inner()).await
}
