use chrono::{DateTime, SecondsFormat, Utc};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AccountType {
    MobileMoney,
    Bank,
    Cash,
    Other,
}

impl AccountType {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::MobileMoney => "mobile_money",
            Self::Bank => "bank",
            Self::Cash => "cash",
            Self::Other => "other",
        }
    }

    pub fn from_str(value: &str) -> Option<Self> {
        match value {
            "mobile_money" => Some(Self::MobileMoney),
            "bank" => Some(Self::Bank),
            "cash" => Some(Self::Cash),
            "other" => Some(Self::Other),
            _ => None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Account {
    pub id: String,
    pub name: String,
    pub account_type: AccountType,
    pub account_type_detail: Option<String>,
    pub institution_name: Option<String>,
    pub currency_code: String,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub archived_at: Option<String>,
}
#[derive(Debug, Clone)]
pub struct OpeningBalance {
    pub amount_minor: i64,
    pub occurred_at: String,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AccountValidationError {
    EmptyName,
    MissingAccountTypeDetail,
    AccountTypeDetailTooLong,
    UnsupportedCurrency,
    InvalidOpeningBalanceAmount,
    MissingOpeningBalanceDate,
    InvalidOpeningBalanceDate,
}
#[derive(Debug, Clone)]
pub struct NewAccount {
    pub name: String,
    pub account_type: AccountType,
    pub account_type_detail: Option<String>,
    pub institution_name: Option<String>,
    pub currency_code: String,
    pub notes: Option<String>,
    pub opening_balance: Option<OpeningBalance>,
}
#[derive(Debug, Clone)]
pub struct UpdateAccount {
    pub name: String,
    pub institution_name: Option<String>,
    pub notes: Option<String>,
}

impl NewAccount {
    pub fn new(
        name: String,
        account_type: AccountType,
        institution_name: Option<String>,
        notes: Option<String>,
    ) -> Result<Self, AccountValidationError> {
        let name = name.trim().to_string();

        if name.is_empty() {
            return Err(AccountValidationError::EmptyName);
        }

        Ok(Self {
            name,
            account_type,
            account_type_detail: None,
            institution_name: Self::normalize_optional(institution_name),
            currency_code: "KES".to_string(),
            notes: Self::normalize_optional(notes),
            opening_balance: None,
        })
    }

    pub(crate) fn normalize_optional(value: Option<String>) -> Option<String> {
        value.and_then(|value| {
            let trimmed = value.trim().to_string();

            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            }
        })
    }

    pub fn validate_currency(currency_code: &str) -> Result<(), AccountValidationError> {
        if !["KES", "USD", "EUR", "GBP", "UGX", "TZS", "RWF", "ZAR"].contains(&currency_code) {
            return Err(AccountValidationError::UnsupportedCurrency);
        }

        Ok(())
    }

    pub fn with_currency_code(
        mut self,
        currency_code: String,
    ) -> Result<Self, AccountValidationError> {
        Self::validate_currency(&currency_code)?;
        self.currency_code = currency_code;
        Ok(self)
    }

    pub fn with_account_type_detail(
        mut self,
        account_type_detail: Option<String>,
    ) -> Result<Self, AccountValidationError> {
        let detail = Self::normalize_optional(account_type_detail);
        if detail
            .as_ref()
            .is_some_and(|value| value.chars().count() > 100)
        {
            return Err(AccountValidationError::AccountTypeDetailTooLong);
        }
        if self.account_type.as_str() == "other" && detail.is_none() {
            return Err(AccountValidationError::MissingAccountTypeDetail);
        }
        self.account_type_detail = if self.account_type.as_str() == "other" {
            detail
        } else {
            None
        };
        Ok(self)
    }

    pub fn with_opening_balance(mut self, opening_balance: OpeningBalance) -> Self {
        self.opening_balance = Some(opening_balance);
        self
    }
}

impl UpdateAccount {
    pub fn new(
        name: String,
        institution_name: Option<String>,
        notes: Option<String>,
    ) -> Result<Self, AccountValidationError> {
        let name = name.trim().to_string();

        if name.is_empty() {
            return Err(AccountValidationError::EmptyName);
        }

        Ok(Self {
            name,
            institution_name: NewAccount::normalize_optional(institution_name),
            notes: NewAccount::normalize_optional(notes),
        })
    }
}

impl Account {
    pub fn is_archived(&self) -> bool {
        self.archived_at.is_some()
    }
}
impl OpeningBalance {
    pub fn new(amount_minor: i64, occurred_at: String) -> Result<Self, AccountValidationError> {
        if amount_minor <= 0 {
            return Err(AccountValidationError::InvalidOpeningBalanceAmount);
        }

        let occurred_at = occurred_at.trim();

        if occurred_at.is_empty() {
            return Err(AccountValidationError::MissingOpeningBalanceDate);
        }

        let parsed = DateTime::parse_from_rfc3339(occurred_at)
            .map_err(|_| AccountValidationError::InvalidOpeningBalanceDate)?;
        let occurred_at = parsed
            .with_timezone(&Utc)
            .to_rfc3339_opts(SecondsFormat::Millis, true);

        Ok(Self {
            amount_minor,
            occurred_at,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_opening_balance_timestamp_to_utc() {
        let balance =
            OpeningBalance::new(150_000, "2026-11-05T10:00:00+03:00".to_string()).unwrap();

        assert_eq!(balance.amount_minor, 150_000);
        assert_eq!(balance.occurred_at, "2026-11-05T07:00:00.000Z");
    }

    #[test]
    fn rejects_empty_opening_balance_date() {
        let result = OpeningBalance::new(150_000, " ".to_string());

        assert_eq!(
            result.unwrap_err(),
            AccountValidationError::MissingOpeningBalanceDate
        );
    }

    #[test]
    fn rejects_invalid_opening_balance_date() {
        let result = OpeningBalance::new(150_000, "not-a-date".to_string());

        assert_eq!(
            result.unwrap_err(),
            AccountValidationError::InvalidOpeningBalanceDate
        );
    }

    #[test]
    fn rejects_date_without_timezone() {
        let result = OpeningBalance::new(150_000, "2026-11-05T10:00:00".to_string());

        assert_eq!(
            result.unwrap_err(),
            AccountValidationError::InvalidOpeningBalanceDate
        );
    }

    #[test]
    fn requires_and_normalizes_custom_details_for_other_accounts() {
        let account = NewAccount::new("Brokerage".into(), AccountType::Other, None, None).unwrap();
        assert_eq!(
            account.clone().with_account_type_detail(None).unwrap_err(),
            AccountValidationError::MissingAccountTypeDetail
        );
        assert_eq!(
            account
                .with_account_type_detail(Some("  Investment account  ".into()))
                .unwrap()
                .account_type_detail
                .as_deref(),
            Some("Investment account")
        );
    }

    #[test]
    fn accepts_only_curated_account_currencies() {
        let account = NewAccount::new("Dollar wallet".into(), AccountType::Cash, None, None)
            .unwrap()
            .with_currency_code("USD".into())
            .unwrap();
        assert_eq!(account.currency_code, "USD");
        assert!(NewAccount::validate_currency("CAD").is_err());
    }
}
