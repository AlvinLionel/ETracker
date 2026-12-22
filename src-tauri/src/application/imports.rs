pub const MAX_SOURCE_FILE_BYTES: usize = 25 * 1024 * 1024;
pub const MAX_WORKBOOK_EXPANDED_BYTES: u64 = 100 * 1024 * 1024;

fn source_file_is_too_large(size: usize) -> bool {
    size > MAX_SOURCE_FILE_BYTES
}
fn source_format_is_supported(format: &str) -> bool {
    matches!(format, "csv" | "xlsx" | "pdf")
}

pub fn detect_csv_delimiter(contents: &[u8]) -> u8 {
    let mut counts = [(b',', 0usize), (b';', 0), (b'\t', 0), (b'|', 0)];
    let mut quoted = false;
    let mut index = 0;
    while let Some(&byte) = contents.get(index) {
        if byte == b'"' {
            if quoted && contents.get(index + 1) == Some(&b'"') {
                index += 1;
            } else {
                quoted = !quoted;
            }
        } else if byte == b'\n' || byte == b'\r' {
            if !quoted {
                break;
            }
        } else if !quoted {
            if let Some((_, count)) = counts.iter_mut().find(|(delimiter, _)| *delimiter == byte) {
                *count += 1;
            }
        }
        index += 1;
    }
    counts
        .into_iter()
        .max_by_key(|(_, count)| *count)
        .filter(|(_, count)| *count > 0)
        .map(|(delimiter, _)| delimiter)
        .unwrap_or(b',')
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NewImportBatch {
    pub account_id: String,
    pub source_file_name: String,
    pub source_format: String,
    pub revision_of_batch_id: Option<String>,
    pub source_file_contents: Vec<u8>,
}
#[derive(Clone, Debug)]
pub struct CsvImportMapping {
    pub date_column: String,
    pub description_column: Option<String>,
    pub amount_column: String,
    pub positive_amount_type: String,
    pub date_format: String,
}
#[derive(Clone, Debug, serde::Serialize)]
pub struct ImportReconciliation {
    pub opening_balance_minor: Option<i64>,
    pub closing_balance_minor: Option<i64>,
    pub expected_closing_balance_minor: Option<i64>,
    pub difference_minor: Option<i64>,
    pub outcome: String,
    pub explanation: String,
}
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct StagedCategoryAllocation {
    pub category_id: String,
    pub amount_minor: i64,
}
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct ImportCategorySuggestion {
    pub category_name: String,
    pub category_type: String,
    pub match_text: String,
    pub occurrence_count: usize,
}
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct ImportCategorySuggestionTransaction {
    pub id: String,
    pub occurred_at: String,
    pub account_name: String,
    pub description: String,
    pub amount_minor: i64,
    pub currency_code: String,
}
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct AppliedImportCategorySuggestion {
    pub category_name: String,
    pub category_type: String,
    pub match_text: String,
    pub updated_existing_category: bool,
    pub categorized_transaction_count: usize,
}
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct ImportTransferCandidate {
    pub expense_record_id: String,
    pub income_record_id: String,
    pub from_account_id: String,
    pub from_account_name: String,
    pub to_account_id: String,
    pub to_account_name: String,
    pub expense_date: String,
    pub income_date: String,
    pub expense_description: String,
    pub income_description: String,
    pub amount_minor: i64,
    pub currency_code: String,
}
#[derive(Debug)]
pub enum ImportError {
    Database(String),
    ConnectionPoisoned,
    InvalidBatch,
    ReconciliationDiscrepancy,
    SourceFileTooLarge,
    WorkbookTooLarge,
    ExtractedTextTooLarge,
    PdfNoExtractableText,
}
pub trait ImportRepository {
    fn create_batch(&self, batch: &NewImportBatch) -> Result<String, ImportError>;
    fn list_category_suggestions(&self) -> Result<Vec<ImportCategorySuggestion>, ImportError>;
    fn list_category_suggestion_transactions(
        &self,
        category_type: &str,
        match_text: &str,
    ) -> Result<Vec<ImportCategorySuggestionTransaction>, ImportError>;
    fn apply_category_suggestion(
        &self,
        category_type: &str,
        match_text: &str,
        category_id: Option<&str>,
    ) -> Result<AppliedImportCategorySuggestion, ImportError>;
    fn list_transfer_candidates(&self) -> Result<Vec<ImportTransferCandidate>, ImportError>;
    fn confirm_transfer_match(
        &self,
        expense_record_id: &str,
        income_record_id: &str,
    ) -> Result<(), ImportError>;
    fn correct_record(
        &self,
        record_id: &str,
        date: &str,
        amount_minor: i64,
        transaction_type: &str,
        description: Option<&str>,
    ) -> Result<(), ImportError>;
    fn review_record(&self, record_id: &str, keep: bool) -> Result<(), ImportError>;
    fn confirm_valid_records(&self, batch_id: &str) -> Result<usize, ImportError>;
    fn finalize(&self, batch_id: &str) -> Result<usize, ImportError>;
    fn record_failure(
        &self,
        batch_id: &str,
        record_id: Option<&str>,
        stage: &str,
        message: &str,
        corrective_action: &str,
    ) -> Result<(), ImportError>;
    fn reconcile(
        &self,
        batch_id: &str,
        opening: Option<i64>,
        closing: Option<i64>,
    ) -> Result<ImportReconciliation, ImportError>;
    fn set_record_allocations(
        &self,
        record_id: &str,
        allocations: &[StagedCategoryAllocation],
    ) -> Result<(), ImportError>;
}
pub struct ImportService<R: ImportRepository> {
    repository: R,
}
impl<R: ImportRepository> ImportService<R> {
    pub fn new(repository: R) -> Self {
        Self { repository }
    }
    pub fn create_batch(&self, batch: &NewImportBatch) -> Result<String, ImportError> {
        if batch.account_id.trim().is_empty()
            || batch.source_file_name.trim().is_empty()
            || batch.source_file_contents.is_empty()
            || !source_format_is_supported(batch.source_format.as_str())
        {
            return Err(ImportError::InvalidBatch);
        }
        if source_file_is_too_large(batch.source_file_contents.len()) {
            return Err(ImportError::SourceFileTooLarge);
        }
        self.repository.create_batch(batch)
    }
    pub fn list_category_suggestions(&self) -> Result<Vec<ImportCategorySuggestion>, ImportError> {
        self.repository.list_category_suggestions()
    }
    pub fn list_category_suggestion_transactions(
        &self,
        category_type: &str,
        match_text: &str,
    ) -> Result<Vec<ImportCategorySuggestionTransaction>, ImportError> {
        if !matches!(category_type, "income" | "expense")
            || match_text.trim().is_empty()
            || match_text.chars().count() > 100
        {
            return Err(ImportError::InvalidBatch);
        }
        self.repository
            .list_category_suggestion_transactions(category_type, match_text)
    }
    pub fn apply_category_suggestion(
        &self,
        category_type: &str,
        match_text: &str,
        category_id: Option<&str>,
    ) -> Result<AppliedImportCategorySuggestion, ImportError> {
        if !matches!(category_type, "income" | "expense")
            || match_text.trim().is_empty()
            || match_text.chars().count() > 100
        {
            return Err(ImportError::InvalidBatch);
        }
        self.repository
            .apply_category_suggestion(category_type, match_text, category_id)
    }
    pub fn list_transfer_candidates(&self) -> Result<Vec<ImportTransferCandidate>, ImportError> {
        self.repository.list_transfer_candidates()
    }
    pub fn confirm_transfer_match(
        &self,
        expense_record_id: &str,
        income_record_id: &str,
    ) -> Result<(), ImportError> {
        if expense_record_id.trim().is_empty()
            || income_record_id.trim().is_empty()
            || expense_record_id == income_record_id
        {
            return Err(ImportError::InvalidBatch);
        }
        self.repository
            .confirm_transfer_match(expense_record_id, income_record_id)
    }
    pub fn correct_record(
        &self,
        id: &str,
        date: &str,
        amount: i64,
        kind: &str,
        description: Option<&str>,
    ) -> Result<(), ImportError> {
        if amount <= 0
            || !matches!(kind, "income" | "expense")
            || chrono::DateTime::parse_from_rfc3339(date).is_err()
        {
            return Err(ImportError::InvalidBatch);
        }
        self.repository
            .correct_record(id, date, amount, kind, description)
    }
    pub fn review_record(&self, id: &str, keep: bool) -> Result<(), ImportError> {
        self.repository.review_record(id, keep)
    }
    pub fn confirm_valid_records(&self, id: &str) -> Result<usize, ImportError> {
        self.repository.confirm_valid_records(id)
    }
    pub fn finalize(&self, id: &str) -> Result<usize, ImportError> {
        self.repository.finalize(id)
    }
    pub fn record_failure(
        &self,
        batch_id: &str,
        record_id: Option<&str>,
        stage: &str,
        message: &str,
        corrective_action: &str,
    ) -> Result<(), ImportError> {
        self.repository
            .record_failure(batch_id, record_id, stage, message, corrective_action)
    }
    pub fn reconcile(
        &self,
        batch_id: &str,
        opening: Option<i64>,
        closing: Option<i64>,
    ) -> Result<ImportReconciliation, ImportError> {
        if opening.is_some() != closing.is_some() {
            return Err(ImportError::InvalidBatch);
        }
        self.repository.reconcile(batch_id, opening, closing)
    }
    pub fn set_record_allocations(
        &self,
        record_id: &str,
        allocations: &[StagedCategoryAllocation],
    ) -> Result<(), ImportError> {
        let mut categories = std::collections::HashSet::new();
        if allocations.iter().any(|a| {
            a.category_id.trim().is_empty()
                || a.amount_minor <= 0
                || !categories.insert(a.category_id.as_str())
        }) {
            return Err(ImportError::InvalidBatch);
        }
        self.repository
            .set_record_allocations(record_id, allocations)
    }
}

#[cfg(test)]
mod tests {
    use super::{
        MAX_SOURCE_FILE_BYTES, detect_csv_delimiter, source_file_is_too_large,
        source_format_is_supported,
    };

    #[test]
    fn rejects_unknown_and_unsupported_import_formats() {
        assert!(source_format_is_supported("csv"));
        assert!(source_format_is_supported("xlsx"));
        assert!(source_format_is_supported("pdf"));
        assert!(!source_format_is_supported("unknown"));
        assert!(!source_format_is_supported("docx"));
    }

    #[test]
    fn source_file_size_limit_accepts_the_limit_and_rejects_larger_files() {
        assert!(!source_file_is_too_large(MAX_SOURCE_FILE_BYTES));
        assert!(source_file_is_too_large(MAX_SOURCE_FILE_BYTES + 1));
    }

    #[test]
    fn detects_common_delimiters_without_counting_quoted_punctuation() {
        assert_eq!(detect_csv_delimiter(b"Date;Amount;Memo\n"), b';');
        assert_eq!(detect_csv_delimiter(b"Date\tAmount\tMemo\n"), b'\t');
        assert_eq!(detect_csv_delimiter(b"Date|Amount|Memo\n"), b'|');
        assert_eq!(detect_csv_delimiter(b"Date,Amount,Memo\n"), b',');
        assert_eq!(
            detect_csv_delimiter(b"Date;Amount;Memo\n2026;1;\"a,b;c\"\n"),
            b';'
        );
        assert_eq!(detect_csv_delimiter(b"Date;Amount"), b';');
    }
}
