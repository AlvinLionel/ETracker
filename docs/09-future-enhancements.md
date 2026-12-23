# ETracker — Future Enhancements and Ideas

**Document status:** Living backlog

**Purpose:** Capture potential capabilities and improvements identified during development that may be valuable in future versions of ETracker.

**Scope:** This document is for planning and traceability. An entry here does not automatically become an approved feature, a release requirement, or authorization to implement it.

This backlog supplements the project requirements and design documents; it does not replace or redefine them. Receipt images can be read locally to suggest a merchant, total, and clear date during transaction entry. Receipt line-item extraction and receipt-to-statement duplicate matching remain future work. Statement-batch balance reconciliation is available during import review; account-wide cleared/reconciled transaction tracking remains deferred.

---

## 1. How to use this document

Record ideas here when they emerge during design, implementation, testing, or general product discussions.

The backlog exists to ensure useful ideas are not lost while protecting the current release from uncontrolled scope expansion.

## 2. Future feature candidates

### FE-001 — Smart Receipt Capture

**Status:** Local OCR suggestions implemented; reported recognition-quality issue and attachment/review gaps remain

Receipt images (JPEG/PNG, up to 10 MiB) can be read with local OCR during expense entry. ETracker offers a receipt-aware review suggestion for merchant, clearly labelled total, and unambiguous date. The user must apply suggestions and submit the normal transaction form; OCR never posts a transaction. Images are not retained automatically. Under approved decision DB-044, users may explicitly attach evidence to a saved transaction; attached images follow existing encrypted attachment and user-removal rules.

Owner-reported quality issue: a supermarket receipt was not recognized accurately and characters were misread. Uncertain/incomplete reads retry with local upscaling and contrast enhancement, then use a single-column segmentation pass when fields are still missing. Total extraction tolerates common character substitutions, prioritizes grand/paid totals, and excludes subtotal labels. Evaluate against representative supermarket receipts with known merchant, total, and date values and define measurable acceptance criteria. This receipt-image issue is separate from scanned statement-PDF OCR (OW-002). Keep suggestions reviewable and transaction submission explicit.

Remaining work: validate and improve recognition quality against representative known-value receipts; streamline explicit attachment during transaction creation; add reviewed category and line-item/tax suggestions; and surface receipt-to-statement duplicate candidates for user review. Never automatically retain, suppress, merge, or post receipt-derived financial data. Suggestions must remain reviewable, use existing ledger validation, and avoid transmitting financial documents externally.

---

### FE-003 — Optional bank and mobile-money connections

**Status:** Proposed

**Priority:** Long-term candidate

#### Opportunity

Downloading and importing statements is manual, and users may delay updating their ledger.

#### Concept

Explore opt-in connections to supported bank or mobile-money providers to import transaction activity. This is a research candidate, not a commitment to real-time synchronization.

#### Constraints

Proceed only after provider access, user consent, privacy and security requirements, data handling, and ongoing operational support have been verified. Core financial workflows must remain usable offline.

### FE-004 — Remaining interface review

**Status:** Open manual review items

**Priority:** Low

- Android supports opt-in operating-system subscription reminders; desktop reminders remain in-app. Statement-import reminder cadence and broader notification presentation are still open.
- Review page interactions and export behavior, including archived-account handling and the existing portfolio CSV export.
- Complete responsive, keyboard, and screen-reader review on supported Windows layouts.

### FE-005 — Manual offline device synchronization

**Status:** Product direction and technical baseline approved; implementation and security review pending

**Priority:** Planned future capability

#### Concept

Let a user manually synchronize changes between an Android phone and a Windows or Linux PC over a nearby local Wi-Fi network. The PC hosts a short-lived session joined by scanning a temporary QR code. The planned design is bidirectional and does not require cloud infrastructure.

The initial scope includes accounts, categories, transactions and their edits/deletions, budgets, savings, subscriptions, and completed statement imports with reconciliation history and original source files. Analytics are derived locally rather than synchronized. Conflicts are previewed and resolved by the user before application.

#### Constraints

- Keep each device's local database and encryption key local; never synchronize SQLite database files.
- Track changes and deletions durably; make retries idempotent.
- Validate the complete change set before applying it atomically to each local database.
- Treat interrupted cross-device commits as recoverable rather than promising simultaneous distributed atomicity.
- Review the transport and cryptographic protocol before implementation.
- Current releases do not include device synchronization. See the [offline device sync design](offline-device-sync-design.md) for the approved scope, storage model, session protocol baseline, verification gates, and remaining implementation questions.

### FE-006 — Optional application lock

**Status:** Proposed

**Priority:** Low

#### Opportunity

An additional app lock could help protect an unlocked ETracker session on a shared device.

#### Concept

Explore an optional PIN or platform-authenticated lock after inactivity or when resuming the app.

#### Constraints

Do not treat an app lock as a replacement for OS account security or encrypted storage. Define recovery, timeout behavior, platform support, and accessibility before implementation.

### FE-007 — Platform-aware download guidance

**Status:** Proposed

**Priority:** Low

#### Opportunity

Visitors may not know which package is appropriate for their device.

#### Concept

Explore using browser platform hints to highlight a likely download choice while keeping all supported platform options visible.

#### Constraints

Do not hide other packages or imply that browser detection guarantees device or package compatibility.

### FE-008 — Android update availability and APK handoff

**Status:** Proposed

**Priority:** Medium

#### Opportunity

Android users currently install updates manually and may not know when a newer APK has been published.

#### Concept

Add an Android-specific update notice that checks the latest published GitHub release, compares its version with the installed app, and offers the published ARM64 APK when a newer version is available. The download action should hand off to Android's normal package installer so the user can review and confirm installation.

The estimated effort is 1–2 focused working days for release detection, the notice, download handoff, and targeted tests/device verification. A native in-app APK download and installer handoff would be a larger follow-up, estimated at 2–4 days.

#### Constraints

- Do not use Tauri's desktop updater plugin on Android; explicitly separate the Android check from the supported desktop updater path.
- Check published releases only, not drafts or prereleases. Compare release and installed versions reliably, and confirm an Android APK asset is present before offering it.
- Allow only the required release-metadata request through the app's network policy. Do not embed credentials; handle offline use, API failures or rate limits, malformed metadata, and missing APKs without blocking app use.
- Keep the Android package identifier and release signing key stable so Android can validate an update to an existing installation.
- Android must remain responsible for installation confirmation. Do not promise silent installation or bypass Android's package-installer protections.
- Test version comparisons, no-update and unavailable-release cases, and the update handoff on a supported Android device or emulator. Android APK distribution remains manual until this feature is implemented and verified.
