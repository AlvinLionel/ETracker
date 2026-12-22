CREATE TABLE imported_transfer_matches (
    id TEXT PRIMARY KEY,
    expense_record_id TEXT NOT NULL UNIQUE
        REFERENCES imported_records(id) ON DELETE RESTRICT,
    income_record_id TEXT NOT NULL UNIQUE
        REFERENCES imported_records(id) ON DELETE RESTRICT,
    transfer_transaction_id TEXT NOT NULL UNIQUE
        REFERENCES financial_transactions(id) ON DELETE RESTRICT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (expense_record_id <> income_record_id)
);

CREATE INDEX idx_imported_records_transfer_candidates
    ON imported_records(transaction_type, currency_code, normalized_amount_minor, normalized_date)
    WHERE validation_status = 'valid';
