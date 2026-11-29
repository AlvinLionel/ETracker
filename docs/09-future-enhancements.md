# ETracker — Future Enhancements and Ideas

**Document status:** Living backlog

**Purpose:** Capture potential capabilities and improvements identified during development that may be valuable in future versions of ETracker.

**Scope:** This document is for planning and traceability. An entry here does not automatically become an approved feature, a release requirement, or authorization to implement it.

This backlog supplements the project requirements and design documents; it does not replace or redefine them. Receipt images can now be read locally to suggest a merchant, total, and clear date during transaction entry. Receipt line-item extraction, persistent association during creation, and statement reconciliation remain future work. See the [software requirements specification](02-software-requirements-specification.md).

---

## 1. How to use this document

Record ideas here when they emerge during design, implementation, testing, or general product discussions.

The backlog exists to ensure useful ideas are not lost while protecting the current release from uncontrolled scope expansion.

## 2. Future feature candidates

### FE-001 — Smart Receipt Capture

**Status:** Phase 1 implemented; integration and reconciliation remain

Receipt images (JPEG/PNG, up to 10 MiB) can be read with local OCR during expense entry. ETracker offers a receipt-aware review suggestion for merchant, clearly labelled total, and unambiguous date. The user must apply suggestions and submit the normal transaction form; OCR never posts a transaction. Images are not retained automatically. Under approved decision DB-044, users may explicitly attach evidence to a saved transaction; attached images follow existing encrypted attachment and user-removal rules.

Remaining work: streamline explicit attachment during transaction creation; add reviewed category and line-item/tax suggestions; and surface receipt-to-statement duplicate candidates for user review. Never automatically retain, suppress, merge, or post receipt-derived financial data. Suggestions must remain reviewable, use existing ledger validation, and avoid transmitting financial documents externally.

---

### FE-003- Sync platform with mobile and bank feeds

**status**Proposed

**Priority** Long-term candidate

### Problem or opportunity

Sometimes it might become a hustle to request for statements from the money service provider and upload it to the platform. Users might also forget or delay to upload a statement, this misght coz them to not come back to the platform for a while meaning the app becomes pointless.

### concept
Introduce a feature to sync with mpesa and bank transactions to record them in real time

### FE-007 — Remaining interface review

**Status:** Open manual review items

**Priority:** Low

- Subscription reminders remain in-app; operating-system notifications and import reminder cadence are not implemented.
- Complete a page-by-page interaction and export review, including archived-account and portfolio export actions.
- Complete responsive, keyboard, and screen-reader review on supported Windows layouts.
