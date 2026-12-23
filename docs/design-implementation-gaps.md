# Design Implementation Status and Deferred Work

**Last reviewed:** 23 December 2026

This document tracks the nine original design screens against implemented behavior and deferred capabilities. It is a design-gap register, not the authoritative release-status report; see [known issues](development/known-issues.md) for current limitations and verification gates. Existing screens should use their current Tauri commands and real database results. Numbers, institutions, transaction counts, audit hashes, yields, alerts, and customer names in the PNG designs are presentation examples, not seed data.

## Already Backed By The Application

- **Dashboard:** `get_dashboard_summary` and `get_analytics_summary` provide balances, posted activity, accounts, budgets, savings progress, subscriptions, historical chart data, and a count of statement workspaces awaiting review with reconciliation discrepancies.
- **Accounts:** account create, update, archive, reactivate, balance lookup, and account-list import are implemented. Users can enable curated currencies in Accounts settings; account creation and import-review currency choices use the saved set. Values remain in native currency.
- **Transaction journal:** transaction create, edit, transfer, void, reversal, allocation, attachment, audit history, account filtering, and date filtering are implemented.
- **Imports:** CSV/XLS/XLSX/PDF staging, review, duplicate/revision handling, finalization, and audit logs are implemented. Upload validation checks supported extensions and binary signatures, mapped transaction date/amount evidence in spreadsheets, and statement cues plus transaction evidence in extracted PDFs before creating a workspace. Budget plans, account lists, unrelated documents and unsupported formats are rejected. Provider-specific normalization remains open pending verified samples. Optional statement-batch reconciliation (DB-043) is exposed in the import review workspace; users can enter opening and closing balances, inspect the expected closing balance and difference, and retry after correcting staged rows. A discrepancy prevents finalization in both the UI and persistence layer. Missing statement balances are recorded as unavailable and do not block import.
- **Budgeting:** reusable templates, monthly periods, planned items, actual totals, and CSV/XLSX plan import are implemented.
- **Savings:** goals, manual contributions, eligible incoming-transfer linking, and goal status changes are implemented.
- **Analytics:** filtered summaries, trends, category breakdown, account comparisons, budget performance, savings progress, recurring expenses, and unusual expenses are implemented.
- **Forecasting:** local forecast snapshots, schedule configuration, and month evaluation are implemented. The current model is documented by its returned assumptions and limitations.
- **Settings:** theme, grid opacity, row density, subscription reminders, encrypted backup/restore, and privacy-safe diagnostics are implemented. Subscription operating-system notifications are opt-in on Android; desktop reminders remain in-app.
- **Exports:** filtered journal, analytics report, monthly budget worksheet, savings contribution ledger, and active account portfolio CSV exports are implemented. Named Analytics filter sets can be saved and reopened. PDF/print output remains open.

## Deferred Capabilities and Verification Work

### Shared Workspace

- Global search covers posted transactions, accounts, active categories, and budget templates with a bounded local result set. Rules remain out of scope because ETracker has no rule model.
- Add persisted active-ledger selection before shell period controls can switch datasets rather than merely changing labels. Current data remains in the one local ledger.

### Dashboard

- Dashboard statement-workspace triage is implemented with discrepancy counts and a direct route to Imports. Account-wide cleared/reconciled register remains deferred; statement-batch reconciliation is available during import review (DB-043).
- Account-level yield, sync uptime, liquidity trajectory, and monthly burn pacing require sources and calculation definitions; they must not be inferred from the design mock's sample values.

### Accounts

- Institution connectivity, live sync status, yield/accrual calculations, statements, and cross-institution balance reconciliation need provider contracts, persistence, and validation rules. Current account records are user-maintained local records.
- Account portfolio CSV export is implemented with a fresh balance lookup for every active account and per-currency amounts. Portfolio comparison history and PDF output remain open.

### Transaction Journal

- Transaction search supports free text/reference, status and flow filters, account/date filters, and bounded server-side pagination. Transaction creation and editing both support category allocations and split amounts. Statement-batch balance reconciliation is available in Imports, not as a journal action; further table interaction and accessibility review remains.
- Filtered transaction CSV export is implemented with a 10,000-row safety cap. An audit-integrity/hash snapshot service remains unimplemented.

### Budgeting

- Add envelope policy fields (caps, rollover, group/category policy), reallocation transfers, rule evaluation, breach decisions/overrides, and audit events for those decisions.
- Define and persist monthly pacing inputs before showing projected month-end deltas, burn-velocity forecasts, or automated surplus vault behavior.
- Selected monthly plan CSV export is implemented from the persisted worksheet values. Multi-period reporting and print/PDF output remain open.

### Savings

- Add allocation rules and execution history for automatic skims, payroll sweeps, and transfer-triggered allocation. Existing transfer linking only records an already-posted transfer.
- The savings-page yield estimator was removed because it lacked an account-backed rate and compounding model. Define supported yield/rate, tax, and maturity calculations before considering any future yield estimator or projected goal dates beyond the currently stored target date.
- Savings contribution ledger and CSV export are implemented for manual contributions and linked transfers.

### Analytics

- Analytics CSV export, saved filter definitions, and an equal-length previous-period comparison are implemented with the active date/account/category/currency filters. Print/PDF output remains open.

### Forecasting

- Add scenario definitions and persistence for editable income/expense/yield/inflation drivers, named scenarios, stress events, and simulation-run parameters.
- Add a validated stochastic simulation engine and percentile outputs before presenting Monte Carlo confidence curves or risk probabilities. Current forecasts are deterministic local estimates, not Monte Carlo simulations.
- Add scenario promotion into budget templates, plus forecast audit export, only after approval and provenance rules are defined.

### Settings

- Persisted preferences include theme, grid opacity, row density, and a separate Android subscription-notification opt-in. Supported account currencies are managed from Accounts and govern account creation, account-list import, and subscription currency choices. Conversion of non-KES values into common KES reporting totals is deferred under ADR-023 until exchange-rate source and offline behavior are defined. The fiscal-year start is fixed to January 1, and accounting method remains cash-basis for the initial release. Automated backup scheduling and vault sync are not implemented. Desktop reminders are shown only while the app is open; statement-import reminder cadence is undecided.
- A local backup command exists, but automated scheduled backups need a lifecycle-safe scheduler and retention policy. The design's hardware keystore, SQLCipher state, and sync status must be sourced from actual platform capabilities before display.

## Implementation Rule

Until the corresponding backend operation exists, a design affordance should be either omitted, visibly disabled with an explanation, or implemented as a clearly local-only preview. It must not report success, fabricate ledger data, or imply that an external bank/API connection is active.
