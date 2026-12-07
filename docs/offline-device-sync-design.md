# ETracker — Offline Device Sync Design

**Status:** Approved product direction; technical design and implementation pending
**Date:** 8 December 2026

## 1. Purpose and status

This document records the agreed direction for future device-to-device synchronization. It is a design proposal, not a description of a feature available in current ETracker releases. No synchronization transport, change log, pairing flow, or merge workflow has been implemented.

The goal is to let one user's Android phone and Windows or Linux desktop exchange changes directly when the devices are nearby, without a cloud account or hosted sync service. ETracker must remain useful offline whether or not the user ever synchronizes.

## 2. Agreed product direction

- Sync is explicit and user-initiated, not continuous or background-based.
- The first supported pairing is an Android phone and a desktop PC.
- The PC hosts a short-lived sync session; the phone joins by scanning a temporary QR code.
- The intended transport is the devices' shared local Wi-Fi network. The exact networking and cryptographic protocols remain to be selected and reviewed.
- Synchronization is bidirectional: each device can send its own additions, edits, and deletions during a session.
- The first pairing compares existing histories. ETracker previews possible record matches; the user confirms matches, and unmatched records remain distinct.
- Conflicts are reviewed before applying changes. The interface should take inspiration from Git's review-and-resolve workflow, but use financial-domain fields and validation rather than text merging.
- The full reviewed change set must be validated before it is applied. Each device's local database update is atomic; interrupted sessions must be safely retryable.
- Analytics are derived locally from synchronized records. Explicit budget and savings changes are synchronized; calculated analytics are not.

## 3. Data in scope

| Data | Initial sync scope |
|---|---|
| Accounts | Account additions, edits, and deletions, with relationships preserved |
| Categories | Category additions, edits, and deletions, with transaction references preserved |
| Transactions | New and edited transactions, voids/reversals, and deletions with audit and ledger relationships preserved |
| Budgets | Reusable budget plans/templates and monthly budget periods, including user changes |
| Savings | Goals and savings activity, including linked transfers or withdrawal transactions |
| Subscriptions | Subscription records, terms, status, and links to actual ledger payments |
| Statement imports | Completed import history, reconciliation and revision details, and the original source statement file for cataloguing |

Preferences, temporary import workspaces, derived analytics, and saved analytics/forecast artifacts are outside this initial scope unless separately approved. Statement-file retention and maximum transfer size require a specific policy before implementation.

## 4. Change tracking and identity

Each device needs a durable record of local changes to in-scope entities. Change detection must not rely on transaction dates or timestamps alone: a backdated transaction may have been entered recently, and an old transaction may have just been edited.

The implementation is expected to introduce stable synchronization identities and a durable change journal/outbox. It must represent creates, updates, and deletions, including deletion markers (tombstones) until all relevant peers have acknowledged them. A sync retry must be idempotent: receiving the same operation again must not create another record or apply a deletion twice.

Existing import duplicate detection can provide review hints, but it is not a substitute for stable identity. Similar-looking transactions may both be legitimate; heuristic matches must not silently discard or merge financial activity.

## 5. First pairing and conflict review

Two devices may already contain independent data and may not share a prior sync baseline. During first pairing:

1. Exchange the metadata needed to compare histories.
2. Present likely matching accounts, categories, and other supported records for user confirmation.
3. Keep unmatched records separate; do not merge on names or amounts alone.
4. Show the proposed changes and conflicts before any database mutation.

For later sessions, compare changes since the last acknowledged sync state. Where both devices changed the same record, show relevant values side by side and let the user resolve conflicts field by field where the domain permits it. Delete-versus-edit conflicts require an explicit keep-or-delete decision. Domain invariants take precedence over a generic field merge; for example, a transaction's amount, account, allocations, and ledger entries must remain financially consistent.

## 6. Transfer protection and local storage

The QR code is a temporary pairing/bootstrap mechanism, not a long-lived credential. The transfer must authenticate the paired session and protect financial data and statement files in transit. Exact cryptographic protocol selection requires security review before implementation.

Each device's local database key remains protected by that device's existing platform key store and is never transferred. Received statement files must be validated and staged, then protected with the receiving device's local attachment/file-encryption mechanism. The sync process must not copy a SQLite database file or reuse the other device's local encryption key.

## 7. Atomicity, retries, and recovery

The receiver stages and validates the complete incoming change set and required files before applying it. Database changes on each device are committed in one local database transaction; validation or persistence failure leaves that device's database unchanged. File staging and cleanup must be coordinated so a failed session does not leave database references to missing files or orphaned plaintext.

An unreliable connection cannot guarantee a simultaneous transaction across two independent devices. The protocol must instead use durable acknowledgements, stable operation identities, and safe retries so that a device can resume or repeat a session without data loss or duplication. The UI must report whether each side committed and whether another sync is needed to finish convergence.

## 8. Out of scope for the first implementation

- Cloud-hosted sync, user accounts, or a remote relay.
- Automatic or background synchronization.
- Syncing SQLite database files or device encryption keys.
- Attachments other than original statement files required for import cataloguing.
- Derived analytics and saved reports/forecast artifacts.
- Pairings beyond one Android phone and one desktop PC, unless the technical design approves a broader topology.
- Bluetooth and Wi-Fi Direct. The initial transport target is local Wi-Fi; hotspot support is not yet decided.

## 9. Design questions before implementation

- Select and security-review the local transport, peer authentication, key agreement, and QR payload lifetime.
- Decide whether a mobile hotspot is supported in addition to a shared Wi-Fi network.
- Define account and category matching identifiers and user-visible mapping choices.
- Specify conflict behavior for each entity type, including deletions, reversals, archived records, and concurrent edits to linked records.
- Decide statement-file retention, size limits, supported formats, and compatibility behavior when one app version cannot read the other's sync schema.
- Specify recoverable session states and the precise order of staging, local commits, acknowledgements, and cleanup.
- Determine how the feature will be tested across Android, Windows, and Linux, including interrupted transfers and device/network failures.

## 10. Suggested delivery sequence

1. Inventory schema relationships, audit behavior, and statement-file storage.
2. Specify stable identities, change journal, deletion markers, and sync protocol.
3. Prototype authenticated local-Wi-Fi pairing and transfer without applying data.
4. Implement first-pair matching and a review/resolve experience.
5. Add atomic, idempotent synchronization for a narrow set of entities.
6. Expand to the full approved scope, including statement files, budgets, savings, and subscriptions.
