use crate::{infrastructure::database::Database, sync::SyncInventory};
use tauri::State;

#[tauri::command]
pub fn get_sync_inventory(state: State<'_, Database>) -> Result<SyncInventory, String> {
    crate::sync::local_inventory(state.inner())
}
