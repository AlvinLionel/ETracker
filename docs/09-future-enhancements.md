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

**Status:** Local OCR suggestions implemented; attachment and review gaps remain

Receipt images (JPEG/PNG, up to 10 MiB) can be read with local OCR during expense entry. ETracker offers a receipt-aware review suggestion for merchant, clearly labelled total, and unambiguous date. The user must apply suggestions and submit the normal transaction form; OCR never posts a transaction. Images are not retained automatically. Under approved decision DB-044, users may explicitly attach evidence to a saved transaction; attached images follow existing encrypted attachment and user-removal rules.

Remaining work: streamline explicit attachment during transaction creation; add reviewed category and line-item/tax suggestions; and surface receipt-to-statement duplicate candidates for user review. Never automatically retain, suppress, merge, or post receipt-derived financial data. Suggestions must remain reviewable, use existing ledger validation, and avoid transmitting financial documents externally.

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
- Complete a page-by-page interaction and export review, including archived-account and portfolio export actions.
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

### f005 - Require password/pin to access the application

**Status:** Proposed

**Priority:** Low(Implement after the major achievements to avoid the extra unlock step during development and testing)

#### Opportunity

Introduce secrecy and passworrd protection for the application to limit access

#### Concept

The current application can be accessed by anyone with the user's machine. The application handles sensitive financial data that should not be accessible by anyone except the intended user

#### Constraint
Implement only after the major development and testing phase is complete so as to prevent an extra step on every opening of the app.

### F006 - Auto-detect the user's OS from the website and highlight the appropriate download type

**Status** Proposed

**Priority** Low

#### Opportunity

The website automatically detects the OS the user is currently on and suggests the appropriate download type

#### Concept

The current system leaves the user to select the OS they want to install the application on, for linux users, they might not know whether .deb works for them or AppImage and end up downloading the wrong one.

#### Constaint

Not a necessary implementation.
