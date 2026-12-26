use infrastructure::{database::Database, security::DataKey};
use tauri::Manager;

mod application;
mod commands;
mod domain;
mod infrastructure;
mod persistence;
mod sync;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    builder
        .invoke_handler(tauri::generate_handler![
            commands::backup::export_encrypted_backup,
            commands::backup::restore_encrypted_backup,
            commands::analytics::get_analytics_summary,
            commands::analytics::get_analytics_category_transactions,
            commands::saved_reports::list_saved_analytics_reports,
            commands::saved_reports::save_analytics_report,
            commands::saved_reports::delete_saved_analytics_report,
            commands::dashboard::get_dashboard_summary,
            commands::search::search_ledger,
            commands::preferences::get_user_preferences,
            commands::preferences::set_user_preferences,
            commands::reset::reset_all_data,
            commands::diagnostics::get_diagnostic_report,
            commands::sync::get_sync_inventory,
            commands::sync::start_sync_host,
            commands::sync::get_sync_host_status,
            commands::sync::stop_sync_host,
            commands::sync::join_sync_session,
            commands::forecasting::generate_forecast,
            commands::forecasting::list_forecasts,
            commands::forecasting::evaluate_forecast,
            commands::forecasting::get_forecast_schedule,
            commands::forecasting::set_forecast_schedule,
            commands::accounts::create_account,
            commands::accounts::get_account,
            commands::accounts::list_active_accounts,
            commands::accounts::update_account,
            commands::accounts::archive_account,
            commands::accounts::reactivate_account,
            commands::accounts::list_archived_accounts,
            commands::accounts::get_account_balance,
            commands::attachments::list_transaction_attachments,
            commands::attachments::add_transaction_attachment,
            commands::attachments::open_transaction_attachment,
            commands::attachments::remove_transaction_attachment,
            commands::attachments::cleanup_temporary_attachment_views,
            commands::transactions::create_transaction,
            commands::transactions::update_transaction,
            commands::transactions::void_transaction,
            commands::transactions::reverse_transaction,
            commands::transactions::create_transfer,
            commands::imports::create_import_batch,
            commands::imports::list_import_category_rules,
            commands::imports::list_import_category_suggestions,
            commands::imports::list_import_transfer_candidates,
            commands::imports::confirm_import_transfer_match,
            commands::imports::list_import_category_suggestion_transactions,
            commands::imports::apply_import_category_suggestion,
            commands::imports::save_import_category_rule,
            commands::imports::delete_import_category_rule,
            commands::imports::get_import_source_file,
            commands::imports::list_import_batches,
            commands::imports::list_retained_import_assets,
            commands::imports::discard_import_batch,
            commands::imports::compare_import_revision,
            commands::imports::list_import_revision_changes,
            commands::imports::set_import_revision_resolution,
            commands::imports::stage_csv_import,
            commands::imports::csv_headers,
            commands::imports::csv_rows,
            commands::imports::xlsx_sheet_names,
            commands::imports::xlsx_headers,
            commands::imports::xlsx_rows,
            commands::imports::stage_xlsx_import,
            commands::imports::stage_pdf_extracted_text,
            commands::imports::stage_pdf_table_rows,
            commands::imports::correct_import_record,
            commands::imports::review_import_record,
            commands::imports::confirm_valid_import_records,
            commands::imports::finalize_import_batch,
            commands::imports::list_staged_import_records,
            commands::imports::list_import_logs,
            commands::imports::get_import_reconciliation,
            commands::imports::reconcile_import_batch,
            commands::imports::set_import_record_allocations,
            commands::planning::list_budget_templates,
            commands::planning::list_budget_template_items,
            commands::planning::update_budget_template,
            commands::planning::create_budget_template,
            commands::planning::create_budget_period,
            commands::planning::list_budget_periods,
            commands::planning::get_budget_period_items,
            commands::planning::get_budget_period_totals,
            commands::planning::update_budget_period_items,
            commands::planning::list_savings_goals,
            commands::planning::list_savings_contributions,
            commands::planning::create_savings_goal,
            commands::planning::add_savings_contribution,
            commands::planning::withdraw_savings_goal,
            commands::planning::set_savings_goal_status,
            commands::planning::list_eligible_savings_transfers,
            commands::planning::add_savings_transfer,
            commands::planning::list_subscriptions,
            commands::planning::create_subscription,
            commands::planning::update_subscription,
            commands::planning::set_subscription_status,
            commands::planning::list_eligible_subscription_payments,
            commands::planning::link_subscription_payment,
            commands::transactions::list_transactions,
            commands::transactions::search_transactions,
            commands::transactions::list_active_categories,
            commands::transactions::create_category,
            commands::transactions::archive_category,
            commands::transactions::delete_category,
            commands::transactions::get_transaction_audit_history,
            commands::transactions::get_transaction_allocations,
            commands::transactions::list_eligible_refunds,
            commands::sync::get_sync_platform,
        ])
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir()?;

            std::fs::create_dir_all(&app_data_dir)?;

            let database_path = app_data_dir.join("etracker.db");
            let key_path = app_data_dir.join("etracker.key");
            let key = DataKey::load_or_create(&key_path, &database_path)
                .map_err(std::io::Error::other)?;
            let database = Database::initialize_encrypted(&database_path, key)
                .map_err(std::io::Error::other)?;
            if let Err(error) = crate::persistence::diagnostics::record_diagnostic_event(
                &database,
                crate::persistence::diagnostics::DiagnosticEventCode::AppStarted,
            ) {
                eprintln!("A redacted app-start event could not be recorded: {error}");
            }
            {
                let attachments = crate::persistence::attachments::SqliteAttachmentRepository::new(
                    &database,
                    &app_data_dir,
                );
                attachments
                    .migrate_to_encrypted()
                    .map_err(std::io::Error::other)?;
                attachments
                    .cleanup_temporary_decrypted_files()
                    .map_err(std::io::Error::other)?;
            }
            if let Err(error) =
                crate::persistence::diagnostics::cleanup_expired_diagnostic_events(&database)
            {
                return Err(std::io::Error::other(error).into());
            }
            if let Err(error) = crate::persistence::diagnostics::record_diagnostic_event(
                &database,
                crate::persistence::diagnostics::DiagnosticEventCode::AttachmentStorageReady,
            ) {
                eprintln!("A redacted storage-ready event could not be recorded: {error}");
            }

            let _ = crate::persistence::forecasting::SqliteForecastRepository::new(&database)
                .generate_scheduled_if_due();

            app.manage(database);
            app.manage(crate::sync::SyncHost::default());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running ETracker application");
}
