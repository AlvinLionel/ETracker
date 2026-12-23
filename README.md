# ETracker

**A local-first personal financial management application.**

ETracker is a local-first personal finance application for Windows and Linux desktops and ARM64 Android devices. It helps individuals understand, manage and plan their finances, bringing financial accounts, transactions, budgeting, savings, subscriptions and financial insights together in one application.

**[Visit the ETracker website](https://alvinlionel.github.io/ETracker/) · [Browse GitHub Releases](https://github.com/AlvinLionel/ETracker/releases)**

Built with a local-first approach, ETracker is designed to keep core financial functionality available offline while prioritizing financial accuracy, data privacy and user control.

## Project Status

ETracker is a local-first personal finance workspace. It supports accounts, transaction entry and audit history, receipt/document attachments, transfers, statement imports with review and optional balance reconciliation, editable monthly budget plans, savings and subscriptions, analytics, forecasts, encrypted backup and recovery, and system/light/dark themes. An unresolved statement-balance difference blocks import finalization; statements without balance information can still be imported with reconciliation marked unavailable. CSV, Excel and PDF statements can be staged locally; password-protected PDFs can be unlocked in the import workspace, and image-only pages use bundled offline English OCR. Imported PDF rows remain uncertain until reviewed. A table-aware PDF parser detects transaction rows and amount columns for the supported M-PESA statement layout; other provider formats still require review or mapping.

Accounts can use currencies enabled from a curated list in Accounts settings. Account amounts remain in their native currency; ETracker does not currently convert non-KES balances into consolidated KES totals.

Planning includes custom subscription intervals (1–365 days, weeks, months or years) and emergency expense categories. Transfers are created from the transaction form, with transfer-only account and fee fields. Forecasts can be saved as budget templates or exported as CSV. Savings allocation suggestions are previews only: they do not move money or create ledger entries. The month selector sets the month for a new budget; it is not a global date filter.

Savings withdrawals are recorded as expense transactions against a goal's linked account and reduce the goal balance. Voiding or reversing a withdrawal restores the tracked goal balance. The local database is encrypted with SQLCipher using a random key protected by the platform's secret store: Windows DPAPI, Linux Secret Service, or Android Keystore. Attachment files use AES-GCM. Encrypted, passphrase-protected backups are the recovery path if the device profile or local key is lost. Opening an attachment in an external app creates a temporary decrypted copy, removed at the next app start or through Settings. Physical erasure of old file-system blocks cannot be guaranteed.

The app also keeps a local, allowlisted diagnostics event history for up to 30 days. A support report can include recent event labels and timestamps, but not financial records or free-form event details; ETracker does not send the report.

ETracker is currently a preview. Release builds target Windows x64, Linux x64 and Android ARM64, but physical-device Android verification and some clean-install, upgrade and native file-flow checks remain open; see [Known Issues](docs/development/known-issues.md).

Device sync is not available in current releases. The Sync screen shows local record counts only; pairing, network transfer, and cross-device changes are not implemented.

## Download released builds

The [ETracker website](https://alvinlionel.github.io/ETracker/) links to currently published packages; [GitHub Releases](https://github.com/AlvinLionel/ETracker/releases) has the full release history.

- **Windows x64:** MSI or NSIS installer. Windows installers are not Authenticode-signed and may show a security warning.
- **Linux x64:** `.deb` or AppImage. See the [Linux installation guide](docs/linux-installation.md).
- **Android ARM64:** signed APK for Android 7.0 (API 24) or newer. This is direct APK distribution, not Google Play. Download it on the device, open it from Downloads, and allow the browser or file manager to install apps from that source if Android prompts. Updates are manual APK installs, not through the desktop updater.

The website resolves downloads from the latest **published** release, not drafts. As checked on 23 December 2026, v0.2.3 is the latest published release and its Android APK is available through the website. The source tree is currently at v0.2.5; newer source versions are not downloadable until a release is published.

## Technology Stack

| Component | Technology |
|---|---|
| Application framework | Tauri 2 |
| Frontend | React, TypeScript |
| Backend | Rust |
| Styling | Tailwind CSS |
| Database | SQLite with SQLCipher encryption at rest |
| Build tooling | Vite, Cargo |
| Release targets | Windows x64, Linux x64, Android ARM64 |

## Getting Started

### Windows desktop development prerequisites

- Node.js and npm
- Rust and Cargo
- Microsoft C++ Build Tools
- Strawberry Perl (for the vendored SQLCipher/OpenSSL build)
- Microsoft Edge WebView2 Runtime

### Installation

Clone the repository:

```bash
git clone https://github.com/AlvinLionel/ETracker.git
cd ETracker
```

Install frontend dependencies (including the locally bundled PDF reader):

```bash
npm install
```

Start the Windows desktop application in development mode:

```bash
npm run tauri dev
```

Build the frontend:

```bash
npm run build
```

Run the Rust and frontend test suites:

```bash
cargo test --manifest-path src-tauri/Cargo.toml
npm run test:run
```

The Windows desktop end-to-end workflow uses Edge WebDriver. Run `npm run test:e2e` to prepare the matching drivers, build the debug app, and execute the isolated workflow. To install or refresh the drivers separately, run `npm run setup:e2e`.

### Build Windows installers

On a Windows build machine with the Rust and Node prerequisites above, run:

```powershell
winget install --id StrawberryPerl.StrawberryPerl --exact
```

Open a new PowerShell window and confirm Strawberry Perl and the required module are available:

```powershell
perl -MLocale::Maketext::Simple -e "print 'Perl build dependency ready'"
```

Then build the installers:

```powershell
.\node_modules\.bin\tauri.cmd build --bundles msi,nsis
```

The release build uses vendored OpenSSL for SQLCipher and requires Strawberry Perl, including the `Locale::Maketext::Simple` module. Perl bundled with Git for Windows or MSYS2 is not a substitute. If `winget` requires elevation, approve the installer prompt or use the configured Windows CI/release workflow, which installs Strawberry Perl automatically. Do not set `OPENSSL_NO_VENDOR` for distributable builds.

The x64 MSI and NSIS installers are written under `src-tauri/target/release/bundle/`. They are currently unsigned. Read the [first-use guide](docs/first-use-guide.md) before importing personal financial data or restoring a backup.

## Project Structure

```text
ETracker/
├── docs/           # Project and engineering documentation
├── public/         # Static frontend assets
├── src/            # React and TypeScript frontend
├── src-tauri/      # Tauri and Rust backend
├── e2e/            # Windows desktop end-to-end workflow
├── package.json
├── vite.config.ts
└── README.md
```

The frontend follows a feature-oriented organization, while the Rust backend follows a layered architecture with domain boundaries.

## Documentation

Detailed project documentation is maintained in [`docs/`](docs/). Start with the [documentation index](docs/README.md), then read the [first-use guide](docs/first-use-guide.md) for shared app workflows. Android build and distribution details are in the [Android development checkpoint](docs/development/mobile-android.md).

Proposed ideas that are outside the preview scope are tracked in [Future Enhancements](docs/09-future-enhancements.md).

[`RELEASE_NOTES.md`](RELEASE_NOTES.md) summarizes published releases (latest checked: v0.2.3) and preserves checksums for historical local builds; source tags v0.2.4 and v0.2.5 are not published releases. Check [GitHub Releases](https://github.com/AlvinLionel/ETracker/releases) for current artifacts and [Known Issues](docs/development/known-issues.md) for verification gaps.

## Development Philosophy

ETracker is being developed with an emphasis on:

- Financial accuracy and data integrity.
- Local-first operation and offline availability.
- Privacy, security and user control.
- Maintainable architecture and clear separation of concerns.
- Thorough testing and reliable data handling.

## License

No open-source license has been assigned yet.
