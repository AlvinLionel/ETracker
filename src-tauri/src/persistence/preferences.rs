use crate::infrastructure::database::Database;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

const SUPPORTED_CURRENCY_CODES: &[&str] = &["KES", "USD", "EUR", "GBP", "UGX", "TZS", "RWF", "ZAR"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UserPreferences {
    pub subscription_reminders_enabled: bool,
    pub subscription_reminder_days: u8,
    pub android_subscription_notifications_enabled: bool,
    pub theme: String,
    pub grid_opacity: u8,
    pub row_density: String,
    pub supported_currencies: Vec<String>,
}

fn validate_supported_currencies(currencies: &[String]) -> Result<(), String> {
    if currencies.is_empty()
        || !currencies.iter().any(|currency| currency == "KES")
        || currencies
            .iter()
            .any(|currency| !SUPPORTED_CURRENCY_CODES.contains(&currency.as_str()))
        || currencies
            .iter()
            .collect::<std::collections::HashSet<_>>()
            .len()
            != currencies.len()
    {
        return Err("Select KES and only unique currencies from the supported list.".into());
    }
    Ok(())
}

pub struct SqlitePreferencesRepository<'a> {
    database: &'a Database,
}

impl<'a> SqlitePreferencesRepository<'a> {
    pub fn new(database: &'a Database) -> Self {
        Self { database }
    }

    pub fn get(&self) -> Result<UserPreferences, String> {
        let connection = self
            .database
            .connection()
            .lock()
            .map_err(|_| "Database unavailable")?;
        let enabled: String = connection.query_row(
            "SELECT preference_value FROM user_preferences WHERE preference_key='subscription_reminders_enabled'",
            [], |row| row.get(0),
        ).map_err(|e| e.to_string())?;
        let days: String = connection.query_row(
            "SELECT preference_value FROM user_preferences WHERE preference_key='subscription_reminder_days'",
            [], |row| row.get(0),
        ).map_err(|e| e.to_string())?;
        let android_notifications_enabled: String = connection.query_row(
            "SELECT preference_value FROM user_preferences WHERE preference_key='android_subscription_notifications_enabled'",
            [], |row| row.get(0),
        ).map_err(|e| e.to_string())?;
        let theme: String = connection
            .query_row(
                "SELECT preference_value FROM user_preferences WHERE preference_key='theme'",
                [],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        let grid_opacity: u8 = connection
            .query_row(
                "SELECT preference_value FROM user_preferences WHERE preference_key='grid_opacity'",
                [],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .unwrap_or_else(|| "5".to_string())
            .parse()
            .map_err(|_| "Stored grid opacity is invalid")?;
        let row_density: String = connection
            .query_row(
                "SELECT preference_value FROM user_preferences WHERE preference_key='row_density'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .unwrap_or_else(|| "standard".into());
        let supported_currencies: Vec<String> = connection
            .query_row(
                "SELECT preference_value FROM user_preferences WHERE preference_key='supported_currencies'",
                [],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .map(|value| serde_json::from_str(&value).map_err(|_| "Stored supported currencies are invalid"))
            .transpose()?
            .unwrap_or_else(|| vec!["KES".to_string()]);
        if !["system", "light", "dark"].contains(&theme.as_str()) {
            return Err("Stored theme preference is invalid.".into());
        }
        if grid_opacity > 12 {
            return Err("Stored grid opacity is invalid.".into());
        }
        if !["compact", "standard", "comfortable"].contains(&row_density.as_str()) {
            return Err("Stored row density is invalid.".into());
        }
        validate_supported_currencies(&supported_currencies)?;
        Ok(UserPreferences {
            subscription_reminders_enabled: enabled
                .parse()
                .map_err(|_| "Stored reminder preference is invalid")?,
            subscription_reminder_days: days
                .parse()
                .map_err(|_| "Stored reminder window is invalid")?,
            android_subscription_notifications_enabled: android_notifications_enabled
                .parse()
                .map_err(|_| "Stored Android notification preference is invalid")?,
            theme,
            grid_opacity,
            row_density,
            supported_currencies,
        })
    }

    pub fn set(&self, preferences: &UserPreferences) -> Result<(), String> {
        if !(1..=30).contains(&preferences.subscription_reminder_days) {
            return Err("Subscription reminder window must be between 1 and 30 days.".into());
        }
        if !["system", "light", "dark"].contains(&preferences.theme.as_str()) {
            return Err("Theme must be system, light, or dark.".into());
        }
        if preferences.grid_opacity > 12 {
            return Err("Accounting grid opacity must be between 0 and 12.".into());
        }
        if !["compact", "standard", "comfortable"].contains(&preferences.row_density.as_str()) {
            return Err("Row density must be compact, standard, or comfortable.".into());
        }
        validate_supported_currencies(&preferences.supported_currencies)?;
        let mut connection = self
            .database
            .connection()
            .lock()
            .map_err(|_| "Database unavailable")?;
        let transaction = connection.transaction().map_err(|e| e.to_string())?;
        for (key, value) in [
            (
                "subscription_reminders_enabled",
                preferences.subscription_reminders_enabled.to_string(),
            ),
            (
                "subscription_reminder_days",
                preferences.subscription_reminder_days.to_string(),
            ),
            (
                "android_subscription_notifications_enabled",
                preferences
                    .android_subscription_notifications_enabled
                    .to_string(),
            ),
            ("theme", preferences.theme.clone()),
            ("grid_opacity", preferences.grid_opacity.to_string()),
            ("row_density", preferences.row_density.clone()),
            (
                "supported_currencies",
                serde_json::to_string(&preferences.supported_currencies)
                    .map_err(|e| e.to_string())?,
            ),
        ] {
            transaction.execute(
                "INSERT INTO user_preferences(preference_key,preference_value,updated_at) VALUES (?1,?2,CURRENT_TIMESTAMP) ON CONFLICT(preference_key) DO UPDATE SET preference_value=excluded.preference_value,updated_at=CURRENT_TIMESTAMP",
                params![key, value],
            ).map_err(|e| e.to_string())?;
        }

        transaction.commit().map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn defaults_are_persisted_and_invalid_windows_are_rejected() {
        let db = Database::initialize(Path::new(":memory:")).unwrap();
        let repository = SqlitePreferencesRepository::new(&db);
        assert_eq!(
            repository.get().unwrap(),
            UserPreferences {
                subscription_reminders_enabled: true,
                subscription_reminder_days: 7,
                android_subscription_notifications_enabled: false,
                theme: "system".into(),
                grid_opacity: 5,
                row_density: "standard".into(),
                supported_currencies: vec!["KES".into()]
            }
        );
        assert!(
            repository
                .set(&UserPreferences {
                    subscription_reminders_enabled: false,
                    subscription_reminder_days: 0,
                    android_subscription_notifications_enabled: false,
                    theme: "dark".into(),
                    grid_opacity: 5,
                    row_density: "standard".into(),
                    supported_currencies: vec!["KES".into()]
                })
                .is_err()
        );
        let updated = UserPreferences {
            subscription_reminders_enabled: false,
            subscription_reminder_days: 14,
            android_subscription_notifications_enabled: true,
            theme: "dark".into(),
            grid_opacity: 11,
            row_density: "compact".into(),
            supported_currencies: vec!["KES".into(), "USD".into()],
        };
        repository.set(&updated).unwrap();
        assert_eq!(repository.get().unwrap(), updated);
        assert!(
            repository
                .set(&UserPreferences {
                    grid_opacity: 13,
                    ..updated.clone()
                })
                .is_err()
        );
        assert_eq!(
            repository.get().unwrap().supported_currencies,
            vec!["KES", "USD"]
        );
        assert!(
            repository
                .set(&UserPreferences {
                    supported_currencies: vec!["USD".into()],
                    ..updated.clone()
                })
                .is_err()
        );
        assert!(
            repository
                .set(&UserPreferences {
                    supported_currencies: vec!["KES".into(), "KES".into()],
                    ..updated.clone()
                })
                .is_err()
        );
        assert!(
            repository
                .set(&UserPreferences {
                    row_density: "dense".into(),
                    ..updated
                })
                .is_err()
        );
    }
}
