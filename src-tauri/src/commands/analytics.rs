use crate::{
    infrastructure::database::Database,
    persistence::analytics::{
        AnalyticsCategoryTransactions, AnalyticsSummary, SqliteAnalyticsRepository,
    },
};
use tauri::State;

#[tauri::command]
pub fn get_analytics_summary(
    state: State<'_, Database>,
    from: Option<String>,
    to: Option<String>,
    account_id: Option<String>,
    category_id: Option<String>,
    currency_code: Option<String>,
) -> Result<AnalyticsSummary, String> {
    SqliteAnalyticsRepository::new(state.inner()).summarize(
        from.as_deref(),
        to.as_deref(),
        account_id.as_deref(),
        category_id.as_deref(),
        currency_code.as_deref(),
    )
}

#[tauri::command]
pub fn get_analytics_category_transactions(
    state: State<'_, Database>,
    from: Option<String>,
    to: Option<String>,
    account_id: Option<String>,
    category_id: Option<String>,
    currency_code: Option<String>,
    offset: i64,
    limit: i64,
) -> Result<AnalyticsCategoryTransactions, String> {
    if offset < 0 || !(1..=100).contains(&limit) {
        return Err("Choose a valid transaction page.".into());
    }
    SqliteAnalyticsRepository::new(state.inner()).category_transactions(
        from.as_deref(),
        to.as_deref(),
        account_id.as_deref(),
        category_id.as_deref(),
        currency_code.as_deref(),
        offset,
        limit,
    )
}
