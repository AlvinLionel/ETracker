# ETracker — Development Conventions

**Document:** DOC-008  
**Version:** 0.1  
**Status:** Approved working baseline  
**Project:** ETracker

---

## 1. Purpose

This document establishes the engineering conventions governing ETracker's development.

Its purpose is to promote consistency, maintainability, testability, security and collaboration across the frontend, backend and supporting infrastructure.

These conventions apply throughout the project unless superseded by an approved architectural decision or documented change.

## 2. General Engineering Principles

ETracker development follows these principles:

- Separation of concerns: each component should have a clearly defined responsibility.
- Maintainability: prefer understandable, maintainable solutions over unnecessary complexity.
- Financial integrity: financial calculations and transaction operations must preserve defined business rules.
- Security and privacy: sensitive information must be protected throughout processing, storage and logging.
- Testability: business logic should be independently testable.
- Consistency: follow the established conventions of each technology.
- Incremental development: introduce tools and dependencies when they become necessary.
- Explicit error handling: failures must be identifiable and appropriately handled.

## 3. Frontend Organization

The frontend uses a feature-oriented organization. The directory outline below reflects the current repository layout; individual feature contents may change.

```text
src/
├── features/
│   ├── accounts/
│   ├── analytics/
│   ├── dashboard/
│   ├── forecasting/
│   ├── imports/
│   ├── planning/
│   ├── settings/
│   └── transactions/
├── shared/
├── assets/
├── test/
├── App.tsx
└── main.tsx
```

### 3.1 Directory Responsibilities

| Directory | Responsibility |
|---|---|
| `features/` | Feature-specific functionality |
| `shared/` | Reusable interface elements and shared frontend infrastructure |
| `assets/` | Frontend assets |
| `test/` | Shared test setup and helpers |
| `App.tsx`, `main.tsx` | Application shell and entry point |

Feature-specific code should remain within its owning feature whenever possible.

A feature may contain its own components, hooks, services, types and public exports.

Code should only be promoted into shared directories when it genuinely serves multiple features.

### 3.2 Frontend and Backend Communication

Frontend components must not scatter direct Tauri command invocations throughout the interface.

Communication with the Rust backend should be centralized behind a dedicated integration layer.

This keeps UI components independent of backend implementation details and improves testability.

## 4. Backend Organization

The Rust backend follows a layered architecture with domain boundaries.

```text
src-tauri/src/
├── commands/
├── application/
├── domain/
├── infrastructure/
├── persistence/
├── lib.rs
└── main.rs
```

### 4.1 Layer Responsibilities

| Layer | Responsibility |
|---|---|
| `commands/` | Tauri commands exposed to the frontend |
| `application/` | Coordinates application use cases |
| `domain/` | Financial entities, rules and business invariants |
| `infrastructure/` | Technical services and external integrations |
| `persistence/` | Database access and repository implementations |

### 4.2 Dependency Direction

Dependencies should point inward towards the domain.

- The domain must not depend on Tauri, SQLite or frontend technologies.
- The application layer coordinates use cases and domain operations.
- Repository contracts should separate application/domain requirements from persistence implementation.
- Infrastructure and persistence implement technical details without defining financial business rules.
- Tauri commands act as entry points and delegate work rather than containing substantial business logic.

Financial calculations must remain independent of the source of the underlying data.

## 5. Error Handling

ETracker uses structured and typed error handling.

### 5.1 Rust Backend

Operations that may fail should return appropriate `Result` types.

```rust
fn create_transaction() -> Result<Transaction, AppError> {
    // Perform operation
}
```

Application-level errors should distinguish meaningful categories, such as:

- Validation errors
- Not-found errors
- Conflict errors
- Database errors
- Import errors
- Internal errors

Routine production code must not rely on `unwrap()` or `expect()` as substitutes for proper error handling.

### 5.2 Frontend

The frontend should receive predictable error information and present appropriate user-facing messages.

Raw database errors, SQL statements, stack traces and internal implementation details should not be exposed to users.

### 5.3 Error-Handling Rules

1. Never silently swallow errors.
2. Never report a financial operation as successful without confirmation.
3. Preserve useful diagnostic information when propagating errors.
4. Avoid exposing sensitive information in error messages.
5. Use database transactions and rollback where atomicity is required.
6. Distinguish recoverable failures from those requiring user intervention.
7. Present clear and actionable feedback whenever possible.

## 6. Logging and Operational Visibility

Operational logging should provide structured records and useful visibility into application operations, particularly long-running tasks.

### 6.1 Severity Levels

| Level | Purpose |
|---|---|
| `TRACE` | Highly detailed diagnostic information |
| `DEBUG` | Development and troubleshooting information |
| `INFO` | Normal operational events |
| `WARN` | Unexpected conditions that do not necessarily stop an operation |
| `ERROR` | Failed operations |
| `FATAL` | Critical failures preventing continued operation |

### 6.2 Structured Log Information

Where applicable, events should include:

- Timestamp
- Severity
- Operation or process identifier
- Processing stage
- Event description
- Relevant batch or record identifier
- Diagnostic information
- Corrective guidance where appropriate

### 6.3 Operational Visibility

The application distinguishes three complementary views:

**Activity**
- Human-readable operational progress.
- Current processing stage.
- Important milestones and outcomes.

**Records**
- Individual items being processed.
- Validation and processing statuses.
- Duplicate and reconciliation information.

**Technical Logs**
- Detailed diagnostic events.
- Errors, warnings and relevant technical context.
- Information useful for troubleshooting.

### 6.4 Live Progress Reporting

Long-running backend operations should emit progress events to the frontend as work progresses.

The interface must not depend on waiting for an entire operation to finish before displaying useful information.

### 6.5 Persistence and Privacy

Important operational logs should be retained locally across application restarts.

Logging must avoid:
- Passwords and authentication credentials.
- Encryption keys and access tokens.
- Unnecessary personal or financial information.
- Sensitive statement contents.

Logging should provide meaningful visibility without generating excessive noise.

The import workspace is a major consumer of operational progress and diagnostic information.

## 7. Testing Conventions

ETracker follows a four-level testing strategy.

### 7.1 Unit Testing

Tests individual functions, components and business rules independently.

Examples:
- Financial calculations.
- Transaction validation.
- Budget allocation calculations.
- Date and currency handling.

### 7.2 Integration Testing

Tests interactions between multiple components.

Examples:
- Transaction creation and database persistence.
- Repository operations.
- Import staging and validation.
- Application use cases.

### 7.3 End-to-End Testing

Tests complete application workflows.

Examples:
- Creating an account.
- Recording an expense.
- Importing and reviewing a statement.
- Creating a monthly budget.
- Reviewing financial summaries.

### 7.4 Regression Testing

Ensures previously fixed defects do not reappear.

Where practical, bug fixes should include regression tests.

### 7.5 Testing Responsibilities

| Area | Testing approach |
|---|---|
| Rust backend | Built-in Rust testing framework |
| Frontend | Vitest |
| React components | React Testing Library |
| Complete Windows desktop application | Selenium/Edge WebDriver end-to-end workflow |

### 7.6 Testing Requirements

1. Financial calculations and invariants require automated tests.
2. Test valid, invalid and boundary inputs.
3. Test failure paths, including database failures and interrupted operations.
4. Verify transaction integrity, including transfers, reversals, voids and split allocations.
5. Verify that failed operations do not leave unintended partial financial records.
6. Include regression coverage for identified defects where practical.
7. Manual verification alone does not establish that a feature is complete.

Use the test runners and workflows configured in the repository; add tooling only when existing tools cannot cover a verified need.

## 8. Documentation and Change Management

The `docs/` directory is the authoritative source of project requirements, architecture, design and engineering conventions.

- Keep documentation aligned with actual implementation.
- Update relevant documentation when approved decisions change.
- Record significant architectural decisions in `docs/decisions/decision-log.md`.
- Distinguish approved decisions from provisional choices and pending decisions.
- Do not silently alter accepted requirements or architectural decisions.

Changes affecting scope, financial rules, data integrity, security or architecture must be evaluated and documented before implementation.

## 9. Status and Future Refinement

This is a working conventions document, not a feature-completion report. Verify implementation-specific details against the current source, package manifests and CI workflows. Update these conventions when an approved engineering practice changes.