# ETracker — First-use guide

ETracker is a local-first finance workspace for Windows and Linux desktops and Android devices. The release workflow targets Windows x64, Linux x64, and Android ARM64. The Android app requires Android 7.0 (API 24) or newer and is distributed as a direct APK through published GitHub Releases, not Google Play. Once its release is published, download the APK on the device, open it from Downloads, and allow the browser or file manager to install apps from that source if prompted. Draft releases become downloadable from the website only after they are published. Linux setup and keyring requirements are covered in the [Linux installation guide](linux-installation.md).

## Start with your history

1. Create or import an account in **Accounts**. You can enable supported currencies there; account-list imports accept only currencies currently enabled.
2. Open **Statement imports** and choose the account and statement file.
3. CSV files support comma, semicolon, tab and pipe delimiters. Excel files support `.xls` and `.xlsx`. PDF text is extracted locally, including password-protected files after you enter a password. Image-only pages use the bundled English OCR model and require careful review.
4. Optionally add automatic category rules using category names and phrases found in descriptions. Check the detected date and money-in/money-out fields. If your statement provides opening and closing balances, enter both in the import workspace and check them before importing. A balance difference blocks finalization until you correct the staged rows or balances and check again. If the statement has no balance figures, leave both fields blank and continue; reconciliation is recorded as unavailable. Income/expense direction comes from separate direction columns or signed amounts. An unsigned generic amount has no reliable direction and stays excluded. Invalid rows, unclear-direction rows and possible duplicates remain unposted; you can correct rows if needed. Categories are optional.
5. In **Suggested categories**, review recurring phrases found in at least three uncategorized transactions from finalized statement imports. Income and expense suggestions are kept separate. Approving a suggestion creates or reuses its category and rule, then categorizes matching existing imports; future imports use that rule automatically.
6. Use **Budgeting** to build an editable monthly plan. Use Analytics to inspect income, gross expenses, refunds and net spending.

## Keep your data recoverable

Create an encrypted backup from **Settings**, choose a save location separate from this device, and keep the file and passphrase separately. Use a unique passphrase of at least 12 characters; ETracker cannot recover a forgotten passphrase. Restoring a backup replaces the current database, so export a fresh backup first if the current data may be needed.

To erase the local profile, use **Settings → Reset system** and confirm the warning. This permanently removes saved records, settings, imported statements, and attached documents from this device. It does not delete encrypted backup files saved elsewhere; make a backup first if you may want to recover your data.

On Windows, ETracker stores its database under the current user's roaming application-data directory for `com.etracker.app`. Keep this folder intact when updating or uninstalling if you want to preserve the local profile.

The working database is encrypted with SQLCipher. Its random encryption key is protected by the platform secret store: Windows DPAPI, Linux Secret Service, or Android Keystore. Attachments are encrypted separately. Keep the relevant user profile and key store available; if the protected key is lost, restore from an encrypted backup. Opening an attachment in another application creates a temporary decrypted copy, which ETracker removes at next startup or when you use the cleanup control in Settings.

Savings withdrawals from an active goal are recorded as expenses from its linked account and reduce the goal's saved balance. Voiding or reversing the expense restores the amount to the goal balance.

## Current limits

- Statement mappings are generic; institution-specific bank and mobile-money parsers have not been verified against real statement samples.
- Generic PDF text and OCR output are staged as uncertain lines and need correction before they can be imported. The supported M-PESA table layout identifies clear completed transactions for the one-step import; ambiguous rows and possible duplicates remain unposted. OCR currently supports English printed text; inspect its results and correct errors before importing.
- The database key is tied to the local platform profile/key store; an encrypted backup is required to recover data if that key or profile is lost. Temporary copies opened in external applications are not guaranteed to be physically erased from SSDs or filesystem snapshots.
- Windows installers are not Authenticode-signed and may show an unknown-publisher prompt. Android APKs are signed for direct installation; Android may ask permission to install apps from the browser or file manager.
- Release packages target Windows x64, Linux x64, and Android ARM64. Physical-device Android install/upgrade checks, some native file flows, and the accessibility review have not all been completed.
- Budget and forecast entries created in this version use KES; legacy records in other currencies are kept separate without conversion.
- Accounts and subscriptions can use enabled supported currencies. ETracker keeps those values in native currency and does not convert non-KES values into consolidated KES totals.
