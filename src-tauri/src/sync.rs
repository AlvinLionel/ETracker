use crate::infrastructure::database::Database;
use serde::Serialize;

/// The sync wire protocol version is intentionally independent of the local
/// SQLite schema version. Peers negotiate this value before exchanging data.
pub const PROTOCOL_VERSION: u16 = 1;

#[derive(Debug, Clone, Serialize)]
pub struct SyncInventory {
    pub protocol_version: u16,
    pub accounts: u64,
    pub categories: u64,
    pub transactions: u64,
    pub budget_templates: u64,
    pub budget_periods: u64,
    pub savings_goals: u64,
    pub subscriptions: u64,
    pub completed_imports: u64,
}

/// A metadata-only summary for first-pair review. It deliberately excludes
/// record names, identifiers, balances, dates, descriptions, and file contents.
pub fn local_inventory(database: &Database) -> Result<SyncInventory, String> {
    let connection = database
        .connection()
        .lock()
        .map_err(|_| "Database unavailable")?;

    fn count(connection: &rusqlite::Connection, query: &str) -> Result<u64, String> {
        let count: i64 = connection
            .query_row(query, [], |row| row.get(0))
            .map_err(|error| format!("Sync inventory could not be read: {error}"))?;
        u64::try_from(count)
            .map_err(|_| "Sync inventory count is outside the supported range.".into())
    }

    Ok(SyncInventory {
        protocol_version: PROTOCOL_VERSION,
        accounts: count(&connection, "SELECT COUNT(*) FROM accounts")?,
        categories: count(&connection, "SELECT COUNT(*) FROM categories")?,
        transactions: count(&connection, "SELECT COUNT(*) FROM financial_transactions")?,
        budget_templates: count(&connection, "SELECT COUNT(*) FROM budget_templates")?,
        budget_periods: count(&connection, "SELECT COUNT(*) FROM budget_periods")?,
        savings_goals: count(&connection, "SELECT COUNT(*) FROM savings_goals")?,
        subscriptions: count(&connection, "SELECT COUNT(*) FROM subscriptions")?,
        completed_imports: count(
            &connection,
            "SELECT COUNT(*) FROM import_batches WHERE status='finalized'",
        )?,
    })
}
