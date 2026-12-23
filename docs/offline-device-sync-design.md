# ETracker — Offline Device Sync Design

**Status:** Desktop temporary QR invitation, Android QR scanning, certificate-pinned pairing, and read-only inventory preview implemented; durable change journal, conflict review, and financial-record sync remain unimplemented
**Date:** 8 December 2026

## 1. Purpose and status

This document is the implementation baseline for device-to-device synchronization. The app now supports a PC-hosted, three-minute pairing session, a temporary QR invitation scanned by the Android app, certificate fingerprint pinning, a challenge-response proof, and a read-only exchange of metadata counts. No financial record details are transmitted or changed. Durable change journaling, first-pair record matching, conflict review, and financial-record synchronization remain unimplemented; the pairing transport and cryptography require a dedicated security review before the feature can be considered complete.

The goal is to let one user's Android phone and Windows or Linux desktop exchange changes directly when the devices are nearby, without a cloud account or hosted sync service. ETracker must remain useful offline whether or not the user ever synchronizes.

## 2. Agreed product direction

- Sync is explicit and user-initiated, not continuous or background-based.
- The first supported sync group is one Android phone paired with one Windows or Linux PC. Multi-phone or multi-PC groups are out of scope for the first release.
- The PC hosts a short-lived sync session; the phone joins by scanning a temporary QR code.
- Both devices must be connected to the same existing local Wi-Fi network. Hotspot-hosted and Wi-Fi Direct sessions are out of scope for the first release. Networks that isolate wireless clients may prevent sync and are unsupported.
- The exact networking and cryptographic protocols remain to be selected and reviewed.
- The current metadata-preview transport uses temporary TLS with the QR invitation's certificate fingerprint and an HMAC challenge-response proof. This implementation is a provisional first slice and still requires security review; it does not implement the reviewed financial change protocol below.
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

Preferences, temporary import workspaces, derived analytics, and saved analytics/forecast artifacts are outside this initial scope unless separately approved. The receiver must preserve the remaining source-file retention period; a sync must not reset or extend the existing 90-day inactivity window. Each statement source file retains the current 25 MiB import limit, and each receiver enforces a 500 MiB maximum for all incoming staged payload in one sync session.

## 4. Change tracking and identity

Each device needs a durable record of local changes to in-scope entities. Change detection must not rely on transaction dates or timestamps alone: a backdated transaction may have been entered recently, and an old transaction may have just been edited.

The implementation is expected to introduce stable synchronization identities and a durable change journal/outbox. It must represent creates, updates, and deletions, including deletion markers (tombstones) until all relevant peers have acknowledged them. A sync retry must be idempotent: receiving the same operation again must not create another record or apply a deletion twice.

Existing import duplicate detection can provide review hints, but it is not a substitute for stable identity. Similar-looking transactions may both be legitimate; heuristic matches must not silently discard or merge financial activity.

### Current implementation facts

- The database is SQLCipher-encrypted using a random key protected by the local platform key store. Current schema migration version is 24.
- Entity primary keys are stored as `TEXT`; production creation paths commonly generate UUIDv4 values. Those keys are local database identities, not an agreed cross-device identity.
- Source statements are stored as BLOBs in `import_source_files`, inside the encrypted database. Each source has a SHA-256 digest and an expiry deadline. Import-related writes and reading a source file can refresh its retention window; sync must avoid those refresh paths and preserve the remaining retention period.
- Transaction attachments are stored separately under the app data directory and encrypted with a key derived from the local database key. They are distinct from original statement files and are not in the first sync scope.
- The database uses foreign keys and audit/history tables extensively. Its constraints commonly use `ON DELETE RESTRICT`; direct row deletion is not the normal correction model.

These are observations of the current code and schema, not guarantees about a future sync protocol. Recheck them against the migrations and storage implementation when implementation begins.

### Proposed sync identity and change journal

The approved identity direction is to add a sync identity distinct from each row's local primary key. A local mapping associates `(entity_type, local_id)` with a globally unique `sync_id`; local IDs and existing foreign-key relationships remain unchanged. During first pairing, a user-confirmed match assigns one shared `sync_id` to both local rows, while unmatched rows receive distinct IDs. Once assigned, a sync identity is immutable. New entities created after pairing receive their sync identity when created.

Change tracking must use a durable sync journal/outbox, separate from user-facing audit history:

- Store an immutable, canonical snapshot for each sync aggregate revision, identified by a stable operation ID and sync identity. Each revision records its base revision and resulting revision so both devices can compare their current snapshots with the last common state. Keep any supported hard deletion as an explicit tombstone; archive, void, reversal, cancellation, and discard remain ordinary lifecycle state in a snapshot.
- Serialize references using sync identities, not device-local row keys. A snapshot contains a complete validated aggregate, including its in-scope audit/provenance records; large statement-source bytes travel as separately bounded, hashed file payloads.
- Write the domain mutation and its outgoing journal entry in the same local SQLite transaction. Existing aggregate operations that already use transactions should keep that boundary; currently some individual updates are autocommit statements and must become transactional when journal writes are added.
- Compare both devices' revisions against a common acknowledged base to identify independent field changes and conflicts. Keep the base snapshot and any revision exposed to the peer until the peer has durably acknowledged it; do not infer ordering from wall-clock timestamps.
- Apply an incoming operation and its durable deduplication/inbox record atomically with the local domain change. Do not echo an unchanged received operation back as a new local edit. If the user resolves a conflict into a new combined value, record that resolution as a new local operation for the peer.
- Keep each advertised operation ID and snapshot immutable across retries. A newly resolved or subsequently edited aggregate receives a new revision; acknowledged journal data may be compacted only when it is no longer needed as a base. Do not rely on transaction audit rows as the journal: they cover only some transaction events and do not provide equivalent change history for all in-scope entities.

The exact migration schema, canonical serialization, first-pair mapping payload and durable bootstrap record, and compaction of revisions not yet advertised to the peer remain to be specified and tested. Journal coverage must include every application write path that can change in-scope data.

## 5. Data aggregates and dependency order

Sync should operate on validated domain aggregates rather than blindly copying individual rows. The current schema implies these relationships and dependency order:

| Aggregate | Current records and relationships | Sync consequence |
|---|---|---|
| Account | `accounts`; referenced by ledger `account_entries`, import batches, optional savings-goal and subscription links | Resolve or create accounts before importing dependent transactions, imports, goals, or subscriptions. Account archive state is represented by `archived_at`. |
| Category | `categories`, including self-reference through `parent_id`; referenced by transaction `category_allocations`, budget items, subscription links, and import allocations/rules | Resolve parent categories first; preserve category identity and type. Category archive uses `archived_at`; referenced categories cannot be hard-deleted. |
| Transaction | `financial_transactions`, `account_entries`, `category_allocations`, `transaction_audit_log`, and optional refund, reversal, or other domain-link rows | Transfer and validate the transaction's complete financial effect as one unit. Amount, account entries, allocations, currency, and linked audit/reversal/refund state must satisfy existing invariants together. Voids use transaction status and audit records; corrections may be reversals rather than physical deletion. |
| Budget | `budget_templates` + `budget_template_items`; `budget_periods` + `budget_period_items`; items may reference categories and periods may reference templates | Preserve template/period identity and parent-child relationships. A detached period (`template_id` set to NULL) remains valid and must not be reattached by guesswork. |
| Savings | `savings_goals` may reference an account; contributions reference a goal and optionally a transaction; withdrawals link a goal and a transaction | Sync linked transactions and goals before contributions/withdrawals, while committing each complete financial operation atomically. |
| Subscription | `subscriptions` may reference accounts/categories; `subscription_history` references subscriptions; `subscription_payments` links subscriptions to ledger transactions | Sync dependencies before history and payment links. Preserve payment links to avoid duplicating a transaction already recorded in the ledger. |
| Completed statement import | `import_batches` references an account and source-file BLOB; finalized `imported_records` link to posted transactions; reconciliations, category allocations, import logs, and revision records belong to the batch | Transfer the finalized batch and its required linked records/file as a consistent unit. Do not send mutable review workspaces in the first scope. Preserve source hashes and verify transferred bytes. |

The schema's deletion and lifecycle semantics need to be respected. Accounts and categories are commonly archived, transactions may be voided or reversed, subscriptions can be cancelled, and import batches can be discarded. Foreign keys often restrict hard deletion. Sync tombstones must represent the user's intended lifecycle action without bypassing these domain rules. Explicit delete-versus-edit conflict resolution must distinguish a true supported deletion from archive, void, cancellation, discard, or reversal.

The proposed journal/conflict roots are account, category, transaction, budget template, budget period, savings goal, subscription, and completed import batch. Each snapshot contains the root and its owned child/history rows from the table above. Cross-root relationship records, such as a subscription payment linking a subscription and transaction, retain their own sync identity and reference both roots by sync ID. Validate these boundaries against every write path before implementation.

A single domain action that changes multiple roots must group those revisions under one durable change-group ID and present, validate, and apply them together. Examples include creating an account with an opening-balance transaction, finalizing an import that posts transactions, and recording a savings activity or subscription payment linked to a ledger transaction. The group ID does not replace each root's revision or sync identity. Resolve dependencies before applying the group, and reject the entire group if any required reference or invariant fails.

## 6. First pairing and conflict review

Two devices may already contain independent data and may not share a prior sync baseline. During first pairing:

1. Exchange the metadata needed to compare histories.
2. Present likely matching accounts, categories, and other supported records for user confirmation.
3. Keep unmatched records separate; do not merge on names or amounts alone.
4. Show the proposed changes and conflicts before any database mutation.

First pairing has no acknowledged common revision, so treat it as a reviewed baseline bootstrap rather than replaying a presumed history. The following is a recommended assignment flow:

1. Build inventories from the current local records and their relationships. Matching suggestions are hints only; the user confirms each shared identity. Financial-activity matches require explicit confirmation and must preserve provenance.
2. The PC session coordinator proposes one canonical sync ID per confirmed match and distinct IDs for unmatched records. It sends the same assignment plan to both devices; neither side rewrites local primary or foreign keys.
3. Each device stages its local-ID-to-sync-ID map, baseline aggregate snapshots, and referenced changes as one bootstrap plan. Both devices validate the full plan, and the user reviews proposed mappings and conflicts before either commits.
4. On confirmation, persist the ID assignments, accepted baseline snapshots, and bootstrap progress atomically with each device's local state. Advance peer acknowledgements only when the peer's durable commit is confirmed. Keep the exact assignment plan and session ID durable so a one-sided commit can be retried with the same IDs instead of generating new ones.

The precise inventory format, which device presents the review UI, and recovery details for one-sided bootstrap commits remain implementation questions.

For later sessions, compare changes since the last acknowledged sync state. Where both devices changed the same record, show relevant values side by side and let the user resolve conflicts field by field where the domain permits it. Delete-versus-edit conflicts require an explicit keep-or-delete decision. Domain invariants take precedence over a generic field merge; for example, a transaction's amount, account, allocations, and ledger entries must remain financially consistent.

### Conflict-resolution rules to implement

These are proposed defaults derived from the approved field-level review direction. They require domain-specific implementation and tests before release.

| Change pattern | Proposed handling |
|---|---|
| An entity changed on only one device since the last common sync state | Offer that version to the other device without asking the user to resolve a conflict. |
| Both devices changed different, independent fields | Merge the fields only if the resulting entity and all dependent records pass domain validation; show the combined result in the review. |
| Both devices changed the same field to the same value | Treat as already converged; do not create a conflict. |
| Both devices changed the same field to different values | Show both values and require a user choice. Never use timestamps or device priority to silently choose. |
| A supported lifecycle deletion/archive/void/cancel/discard on one side conflicts with an edit on the other | Show the lifecycle action and edited version together; require an explicit keep, restore where supported, or remove/archive choice. Explain when a choice is unavailable because references or ledger rules prohibit it. |
| Related financial fields or dependent records changed concurrently | Present and resolve as a domain-valid group. For example, transaction amount, currency, account entries, category allocations, reversal/refund links, and audit history cannot be independently combined into an invalid ledger state. |
| A transaction-like financial activity exists on both sides but identities differ | Show duplicate-detection hints as review information only. Keep both unless the user explicitly confirms they are the same and the application can safely reconcile their audit and import provenance. |
| An immutable finalized statement import is revised on one side | Preserve the existing finalized batch and its revision relationship. Do not overwrite it with the other device's stale copy; resolve competing revisions as a batch-level conflict. |
| Two changes add equivalent categories, accounts, budgets, or subscriptions under different IDs | Do not merge based on matching labels or values automatically. Offer a user-confirmed mapping, then validate and update all references consistently. |

If a chosen resolution violates a foreign key, ledger balance, uniqueness rule, or other domain invariant, reject the proposed full change set and explain what must be resolved. Do not partially apply the otherwise valid records.

## 7. Transfer protection and local storage

### Candidate transport architecture

The current candidate is a short-lived TCP/TLS session hosted by the PC's Rust backend. The QR code would provide the phone with the PC's selected local-network address and port, a session identifier, a one-use pairing secret, and the ephemeral server-certificate fingerprint. This is direct addressing, not a persistent service-discovery system; mDNS and other multicast discovery are not required for the first release.

The PC should listen only while the user has an active sync session, on the selected local-network interface, and stop listening when the session expires or ends. It should not expose a permanent background listener. Devices must still verify that they can reach each other; being connected to the same Wi-Fi name does not guarantee peer-to-peer traffic when the access point isolates clients.

Use a standard, maintained TLS implementation and authenticated encryption; do not design a custom cryptographic handshake. Pin the ephemeral server identity through the QR/session handshake rather than accepting arbitrary self-signed certificates. The QR secret must be high entropy, one-use, short-lived, and invalidated on success, cancellation, timeout, or repeated failed pairing attempts. The exact TLS version/configuration, token protocol, and mutual-authentication details require security review before implementation.

This approach fits the current app boundaries:

- The Android manifest already declares `android.permission.INTERNET`. Android documents it as a normal install-time permission for network operations; no runtime prompt is needed for that permission. The feature still requires device testing on the supported Android baseline and current OS versions. See [Android network operations](https://developer.android.com/develop/connectivity/network-ops/connecting).
- The current Tauri Content Security Policy restricts frontend `connect-src` to Tauri IPC. Keep the LAN listener/client and protocol implementation in Rust rather than broadening the webview CSP to permit arbitrary local-network connections. See [Tauri CSP guidance](https://v2.tauri.app/security/csp/).
- The PC host must handle inbound firewall restrictions. Windows firewall rules can scope inbound TCP traffic by program, port, address, and network profile; the app must explain when firewall policy blocks a session and must not silently weaken or modify the user's firewall. See [Microsoft Windows Firewall configuration](https://learn.microsoft.com/en-us/windows/security/operating-system-security/network-security/windows-firewall/configure).

Before implementation, security-review the standard TLS implementation, certificate pinning, IP/interface selection, IPv4/IPv6 behavior, cancellation, timeouts, size limits, and firewall UX. The PC Rust backend owns network listening and peer authentication; the webview must not be given arbitrary LAN networking privileges.

### Transfer limits, compatibility, and source retention

- Enforce the existing 25 MiB maximum for each statement source file. Each receiving device must also enforce a hard 500 MiB limit on the complete incoming staged payload for one sync session, including source-file bytes and serialized changes. Stream data into protected staging rather than buffering the full transfer in memory. Validate declared and actual sizes, available storage, and file hashes before applying changes. If the complete change set exceeds the cap or cannot be staged, reject it with a clear error and apply nothing; do not silently split it into partial commits.
- Negotiate an explicit sync-protocol version and required data capabilities independently of each device's SQLite migration version. Before exchanging or applying changes, require a mutually supported protocol and all capabilities needed for the complete proposed change set. If not compatible, stop before mutation and explain that an app update is required. Never infer sync compatibility from matching database versions, copy a database, or silently drop unknown required data. Maintain an explicit compatibility matrix as protocol versions evolve.
- Treat `expires_at` as a local wall-clock deadline, not a timestamp to copy between devices. For a new source file, the sender reports its non-negative remaining retention duration; the receiver subtracts transfer time measured with a monotonic clock and derives a local deadline from the remaining duration. For a source already present on the receiver, preserve its local deadline unchanged; do not extend or shorten it based on the peer's clock. Sync reads must use a non-refreshing source-file path, not the existing user-facing read operation that renews retention. Since inserts and updates to related import records can also refresh expiry through database triggers, the receiver must restore the intended deadline after applying those records and before committing the local transaction. Replays of the same sync operation must not refresh the deadline. The exact duration precision and transfer-time accounting should be defined in implementation tests; no cross-device clock comparison is required.
- If an original source file has already expired or been removed on the sending device, its bytes cannot be reconstructed by sync. The import's available history and metadata may still sync, but the receiver must represent the original source as unavailable rather than fabricating a file or resetting its retention.

### Transfer protection and local storage

The QR code is a temporary pairing/bootstrap mechanism, not a long-lived credential. The transfer must authenticate the paired session and protect financial data and statement files in transit. Exact cryptographic protocol selection requires security review before implementation.

Each device's local database key remains protected by that device's existing platform key store and is never transferred. Received statement files must be validated and staged, then protected with the receiving device's local attachment/file-encryption mechanism. The sync process must not copy a SQLite database file or reuse the other device's local encryption key.

## 8. Atomicity, retries, and recovery

The receiver stages and validates the complete incoming change set and required files before applying it. Database changes on each device are committed in one local database transaction; validation or persistence failure leaves that device's database unchanged. File staging and cleanup must be coordinated so a failed session does not leave database references to missing files or orphaned plaintext.

An unreliable connection cannot guarantee a simultaneous transaction across two independent devices. The protocol must instead use durable acknowledgements, stable operation identities, and safe retries so that a device can resume or repeat a session without data loss or duplication. The UI must report whether each side committed and whether another sync is needed to finish convergence.

### Conceptual session lifecycle

The following lifecycle is a product-level model, not a selected wire protocol:

1. **Start and pair:** The PC starts a time-limited session. The user scans its QR code on the phone; pairing is short-lived and scoped to this session.
2. **Negotiate:** The devices authenticate the peer, agree on supported sync-protocol/schema capabilities, and establish the encrypted channel. If either side cannot safely interpret the other's data, stop before import and report the incompatibility.
3. **Exchange change sets:** Each side describes its pending operations relative to that peer. On first pairing, exchange the metadata needed to compare histories. Transfer required statement files through the protected channel.
4. **Preview and resolve:** Both sides show the proposed additions, changes, lifecycle actions, and conflicts. The user resolves conflicts. Until confirmation, the application databases and peer acknowledgements remain unchanged.
5. **Validate and prepare:** Both sides validate the complete resolved plan, dependencies, domain invariants, file hashes, storage availability, and local size limits. Each side reports ready or rejects the plan with actionable errors. Nothing is committed if either side rejects it.
6. **Commit locally:** Following confirmation and readiness, apply the accepted incoming change set to each device's own database in one local transaction, coordinate staged file installation, and persist the session/operation identities needed for recovery.
7. **Acknowledge and advance:** Exchange commit outcomes. Advance per-peer acknowledgement state only for operations known to have been committed. Report any side that still needs to finish or resume the session.

The exact ordering and durability boundary between database commits, file installation, and acknowledgements must be designed before implementation. A generic network "success" response is not proof that both devices committed.

### Failure and retry behavior

| Failure point | Required behavior |
|---|---|
| Before pairing or during negotiation | Leave financial data and sync cursors unchanged; expire the temporary session and allow a fresh attempt. |
| During transfer or preview | Discard incomplete plaintext staging safely; retain the sender's pending operations; allow an idempotent retry. |
| Validation or conflict resolution rejected | Commit nothing on either side; explain blocking records and allow the user to revise the plan. |
| Local database transaction fails | Roll back that device's entire change set; do not acknowledge its incoming operations. |
| Disconnect before either side commits | Keep both sides' data and acknowledgements unchanged; retry the same operation identities or restart from the last acknowledged state. |
| Disconnect after only one local commit | Do not pretend the pair committed atomically. Persist enough session state to identify the committed side; retry/reconcile the same operations without duplicating them, and clearly tell the user that the other device still needs to complete sync. |
| Disconnect after both commits but before final acknowledgement | On retry, query durable operation/session state and acknowledge the already-applied operations without applying them twice. |

These rules provide atomicity per local database and eventual convergence under retry; they do not promise a distributed transaction across two devices.

## 9. Implementation storage design

The implementation should add sync-specific tables and preserve existing domain tables unchanged. A future migration is not a second copy of the database; it records cross-device identity and synchronization state.

| State | Recommended purpose |
|---|---|
| `sync_identity_map` | Maps `(entity_type, local_id)` to an immutable `sync_id`; stores creation time and optional tombstone state. |
| `sync_pairings` | Stores the approved peer pairing state, stable peer ID, protocol version, and initial/current peer acknowledgement state. |
| `sync_change_groups` | Groups revisions caused by one domain action and stores validation, preview, readiness, and application outcome. |
| `sync_revisions` | Stores immutable canonical aggregate snapshots, operation ID, sync ID, base revision, resulting revision, and acknowledgement state. |
| `sync_operation_inbox` | Deduplicates received operation IDs and records whether a full change group was staged, applied, or rejected. |
| `sync_peer_state` | Stores the last acknowledged operation/revision for this peer and recovery progress for bootstrap and later sessions. |
| `sync_sessions` | Stores short-lived session ID, QR-pairing scope, lifecycle state, operation plan, local commit state, and peer commit state. |
| `sync_source_payloads` | Stores staged or applied statement-file metadata, bounded size, SHA-256 digest, remaining retention duration, and source availability. |

Identity, revision, operation, change-group, and session values should use UUID-compatible generated values or a stronger application-generated format. IDs must be stable across retries and never be inferred from timestamps or names.

Canonical snapshots must use deterministic field names, integers for minor-unit values, and explicit null/empty semantics. JSON is acceptable for snapshot serialization if canonical ordering and numeric representation are enforced and snapshots are validated before use. The migration must also protect the existing SQLCipher, foreign-key, and secure-cleanup behavior.

Every in-scope write path must create an outgoing revision or lifecycle tombstone in the same local database transaction:

| Write area | Required journal coverage |
|---|---|
| Accounts | Create, edit, archive, and reactivate; opening-balance transaction and account entry belong to the change group. |
| Categories | Create, edit, parent change, archive/reactivate, and user/system category lifecycle allowed by current rules. |
| Transactions | Create, edit, void, reverse, refund, transfer, fee, import posting, and all account/category allocations/audit/linked-domain rows. |
| Budgets | Template create/edit/change; template-item replacement; period create/edit; period-item replacement; detached-template state. |
| Savings | Goal create/edit/status change; contribution create/edit/remove when supported; linked transaction; withdrawal with goal/transaction links. |
| Subscriptions | Record create/edit/status change; history row; actual payment/transaction link. |
| Imports | Finalized/reconciled batch only; imported records and allocations; revision relationship; reconciliation/provenance/logs that are in scope; source-file payload and remaining retention metadata. Mutable review workspaces remain out of scope. |

An aggregate snapshot is never journaled by a background database trigger unless trigger behavior can be proven atomic and complete. Mutations performed in Rust domain transactions are the source of truth. Before implementation, add a repository-level write inventory test or lint so new domain writes cannot silently bypass journal creation.

## 10. Wire and session baseline

The following message taxonomy is a design baseline, not a selected JSON or binary frame format:

1. `HELLO` — protocol versions, app version, local peer ID, session ID, nonce/challenge context, and required capabilities.
2. `AUTH` — completion of standard TLS and QR-scoped peer authentication; no financial payload before successful authentication.
3. `INVENTORY_REQUEST` / `INVENTORY_RESPONSE` — aggregate metadata and optional snapshot digests for first-pair matching or later review.
4. `CHANGE_SET_REQUEST` / `CHANGE_SET_RESPONSE` — operation IDs, revision digests, declared source payload metadata, and per-peer base/acknowledgement state.
5. `SOURCE_CHUNK` — bounded statement-file transfer to protected staging, referenced by operation ID and SHA-256 digest.
6. `PREVIEW` / `RESOLVE` — proposed mappings, field conflicts, lifecycle choices, and the immutable reviewed plan.
7. `READY` / `REJECT` — local validation and storage readiness for the complete plan.
8. `COMMIT_REQUEST` — reviewed plan, change-group IDs, and operation IDs authorized for local application.
9. `COMMIT_RESULT` — durable local commit success/failure, staged-file result, and operation IDs committed.
10. `ACK` / `ACK_REQUEST` — durable acknowledgement only after a device can prove its local commit or after both devices agree an operation was intentionally rejected.

Every frame should carry a bounded size, monotonic sequence or message ID, and session/peer operation checks. Chunk ordering must be validated, duplicate chunks must be idempotent, and final payload size/hash must match its declaration. Unknown capabilities are rejected before the commit stage; unknown optional fields must not trigger data loss.

## 11. Verification and release gates

Implement unit and integration tests for at least these cases:

- First-pair matching, confirmed mappings, unmatched identities, and retry after only one device commits.
- No silent merge or timestamp priority when both sides edit the same field.
- Independent field merges that remain domain-valid and rejection of invalid ledger/foreign-key combinations.
- Create/edit/archive/void/reversal/cancel/discard snapshots for every aggregate.
- Account/category parent and archive relationships, duplicate names, and user-confirmed mappings.
- Transactions with account entries, allocations, reversals/refunds/transfers/fees and linked savings/subscription/import records.
- Import source SHA-256, 25 MiB per-file limit, 500 MiB session limit, missing/expired source, retention preservation, and retry without expiry refresh.
- Operation replay, duplicate chunks/messages, duplicate commits, stale revision application, and acknowledgement replay.
- Local SQLite rollback, staged-file cleanup, incomplete transfer, post-commit disconnect, and mismatched commit outcomes.
- Protocol/schema mismatch before mutation, unsupported capabilities, malformed frames, oversized declarations, and invalid digests.
- IPv4/IPv6 address selection, same-Wi-Fi reachability, client isolation, timeout/cancellation, and inbound firewall denial where supported.
- Android foreground/background interruption, PC Windows/Linux listener lifecycle, app restart with pending session state, and keyring/SQLCipher availability.

Desktop verification should cover Windows and Linux builds plus actual firewall prompts/denials. Android verification should cover ARM64 physical-device startup, QR scan and camera permission, network permission, TLS pairing, cancellation, app backgrounding, reconnect, and restart recovery.

The feature may enter a preview/release build only after:

- The transport and QR bootstrap pass security review.
- Migration tests cover upgrades, rollback-safe staging, foreign keys, encrypted backup/restore, and retained source cleanup.
- Local atomicity, retry, and idempotency tests pass on every supported platform.
- First-pair and conflict UI can show all blocking and resolved values without losing data.
- No in-scope write path bypasses snapshot/journal creation.
- Transfer limits, firewall diagnostics, incompatible-version messaging, and partial-commit reporting are implemented and user-tested.

## 12. Out of scope for the first implementation

- Cloud-hosted sync, user accounts, or a remote relay.
- Automatic or background synchronization.
- Syncing SQLite database files or device encryption keys.
- Attachments other than original statement files required for import cataloguing.
- Derived analytics and saved reports/forecast artifacts.
- Pairings beyond one Android phone and one desktop PC; a broader topology requires a later decision.
- Bluetooth, Wi-Fi Direct, and hotspot-hosted sessions. The first release requires both devices to be reachable on the same existing local Wi-Fi network.

## 13. Implementation questions remaining

- Select the exact maintained Rust TLS/network library and security review the certificate pinning and QR secret lifecycle.
- Define the on-disk migration names and indexes, snapshot canonicalization, compaction rules, and retention of tombstones.
- Define exact file-staging names, permissions, cleanup timing, and backup/restore interaction for staged files.
- Confirm the Android foreground/network and QR scanner UX, including denial and app-background behavior.
- Finalize the compatibility matrix and migration policy for protocol and app versions.

## 14. Delivery sequence

1. Inventory schema relationships, audit behavior, and statement-file storage.
2. Specify stable identities, change journal, deletion markers, and sync protocol.
3. Prototype authenticated local-Wi-Fi pairing and transfer without applying data.
4. Implement first-pair matching and a review/resolve experience.
5. Add atomic, idempotent synchronization for a narrow set of entities.
6. Expand to the full approved scope, including statement files, budgets, savings, and subscriptions.
7. Complete cross-platform interruption tests, security review, release-gate documentation, and preview validation.
