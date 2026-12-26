# School deletion: retention and purge design review

**Status:** Design review only. This document does not authorize or implement permanent deletion.
**Reviewed against:** `feature/school-data-deletion-workflow` at the encrypted-archive implementation.
**Scope:** Preserve the existing tenant-isolation model and the append-only subscription audit trail.

## Decision

Do not implement the permanent purge yet. The current encrypted archive and restore flow is a recoverable snapshot; it does not remove source rows. A future purge must be a separate, explicitly approved operation after the recovery deadline, with a dry-run report, a dependency-safe transaction plan, and PostgreSQL integration tests.

The current immutable `subscription_audit_events` table is a hard constraint. Do not disable its triggers, alter its RLS policy, update/delete its rows, truncate it, or cascade-delete it indirectly.

## Foreign-key dependency findings

The current schema contains these material dependencies:

| Referencing table/column | Referenced row | Consequence for a purge |
|---|---|---|
| `marks.student_id` | `students.id` (`ON DELETE CASCADE`) | Marks are dependent operational records. |
| `attendance.student_id` | `students.id` (`ON DELETE CASCADE`) | Attendance is dependent operational data. |
| `payments.student_id` | `students.id` (`ON DELETE CASCADE`) | Student-linked payment records cascade with students; financial-retention requirements must be checked before relying on this. |
| `quiz_attempts.quiz_id` | `quizzes.id` (`ON DELETE CASCADE`) | Attempts are dependent operational records. |
| `audit_logs.user_id` | `users.id` (`ON DELETE SET NULL`) | Deleting a user changes audit-log actor attribution. |
| `staff_notices.author_id` | `users.id` (`ON DELETE SET NULL`) | Author attribution is nulled on user deletion. |
| `revision_materials.uploaded_by` | `users.id` (`ON DELETE SET NULL`) | Uploader attribution is nulled on user deletion. |
| `quizzes.created_by` | `users.id` (`ON DELETE SET NULL`) | Creator attribution is nulled on user deletion. |
| `quiz_attempts.user_id` | `users.id` (`ON DELETE SET NULL`) | User attribution is nulled on user deletion. |
| `subscription_payments.school_id` | `schools.admin_key` | Billing rows prevent deleting the school while retained. |
| `subscription_audit_events.school_id` | `schools.admin_key` | Immutable financial audit rows prevent deleting the school. |
| `subscription_audit_events.payment_id` | `subscription_payments.id` | Immutable audit rows prevent deleting referenced payment rows. |
| `subscription_audit_events.actor_user_id` | `users.id` | Immutable audit rows prevent deleting referenced user rows. |
| `school_deletion_requests.school_id` | `schools.admin_key` | Deletion-request history prevents deleting the school. |
| `school_deletion_archives.school_id` | `schools.admin_key` | The encrypted archive requires a stable school tombstone for its retention period. |
| `school_deletion_archives.request_id` | `school_deletion_requests.id` | The archive requires its request metadata to remain. |
| `platform_notifications.school_id` | `schools.admin_key` (`ON DELETE SET NULL`) | Notifications can outlive the school, but should be reviewed for retained personal content. |
| `subscription_plan_prices.updated_by` | `users.id` | Global plan-price history may reference a platform administrator; do not assume every referenced user is a school user. |

The schema also contains tenant-owned operational tables with a direct `school_id` reference. The purge implementation must use a live PostgreSQL catalog query to enumerate all foreign keys and all tables containing `school_id` at execution time; this static inventory is not a substitute for that runtime guard. A read-only starting-point inventory is now available at `server/db/diagnostics/school-deletion-catalog-audit.sql`; it reports relevant FK edges, tenant-owned columns, RLS state/policies, and triggers on the immutable subscription audit table. It is diagnostic only, does not inspect row contents, and is not yet wired into a purge guard. Run it first against a non-production database using a read-only role.

## Required retention model

1. **Recovery window:** Retain the encrypted archive and its decryption key/version for the full one-year recovery period. Never purge while recovery is available.
2. **School tombstone:** Because immutable subscription audit events and billing records reference the school, retain a minimal, non-login school tombstone with its stable `admin_key`. Remove or replace school name/address and disable access only after checking every remaining FK and audit requirement.
3. **Immutable financial audit:** Keep every existing `subscription_audit_events` row byte-for-byte unchanged. Its `school_id`, `payment_id`, and `actor_user_id` references mean referenced school, payment, and actor identity rows may need minimal tombstones rather than deletion.
4. **Actor tombstones:** Where an immutable audit row references a school user, retain the same user UUID in a disabled, non-login, minimally identifying stub. Replace credentials and contact identifiers with non-reusable synthetic values only after a collision-safe process is specified. Do not alter platform super-admin accounts or users shared by another tenant.
5. **Subscription-payment tombstones:** Where an immutable subscription audit row references a `subscription_payments` row, retain the payment UUID and required FK parent. Redact transaction identifiers and personal fields only if constraints and financial-record obligations permit it. A referenced subscription payment cannot simply be deleted.
6. **School fee payment anonymisation:** Retain school fee payment history in `payments` after the one-year recovery archive expires, but anonymise it rather than delete it. Preserve only the financial facts approved for ledger continuity—amount, payment method, term, and paid date—while removing payment references and all student, guardian, and staff identity links. The current `payments.student_id` is NOT NULL and references `students(id) ON DELETE CASCADE`; therefore a purge must first implement and test a non-identifying ledger placeholder/tombstone strategy or a separate anonymised ledger representation. Do not allow student deletion to cascade-delete fee history. The current encrypted amount/reference fields must be handled with the school encryption design in mind; do not copy plaintext into logs or audit metadata. The inspected encryption helper derives the payment-data key from the global `DATA_ENCRYPTION_KEY` plus the stable school ID, so retaining encrypted amounts requires preserving that key and school identifier or performing a separately reviewed re-encryption before either changes. The current payment register and student-statement queries join `payments` to `students`; anonymised rows without a student link would therefore need an explicit ledger/reporting read path, or they would silently disappear from existing views. The current API also exposes a password-confirmed permanent payment DELETE endpoint and writes a `payment_deleted` audit-log entry; its retention implications must be resolved before promising that every recorded fee payment survives to the one-year anonymisation stage.
7. **Event payload review:** Audit `subscription_audit_events.event_data` and all event writers. Since rows are immutable, any personal data already embedded in `event_data` cannot be retroactively anonymized without violating the append-only guarantee. New events must not place unnecessary names, emails, phone numbers, credentials, or raw payment identifiers in JSON.
8. **Operational purge:** Purge only the explicitly approved school operational tables, in dependency order, after catalog-based FK checks. Keep platform-wide `subscription_plan_prices` untouched.
9. **Archive disposal:** After the recovery period and a verified successful purge, archive ciphertext may be disposed of only under a separately approved retention schedule. Keep non-identifying deletion audit metadata as required.

## Fee-ledger migration design (isolated proposal)

The separate branch `feature/anonymised-fee-ledger-design` contains a candidate PostgreSQL migration and integration coverage. It is a proposal for review and CI only; it has not been merged, applied to production, or connected to a purge worker.

- The candidate migration makes `payments.student_id` nullable and changes its foreign key to **ON DELETE RESTRICT**. This intentionally prevents student deletion while an identifiable payment still references that student. It does not automatically null the FK or silently orphan a payment.
- It adds `anonymized_at` and `anonymization_version`, with a database check requiring a versioned anonymised row to have `student_id`, `recorded_by`, and `reference_enc` all null. Partial anonymisation is rejected.
- The proposed anonymisation preserves `school_id`, encrypted `amount_enc`, `method`, `term`, and `paid_at`. It removes the student, staff-actor, and payment-reference links. The encrypted amount remains decryptable only with the existing school-derived payment key; `DATA_ENCRYPTION_KEY` and the stable school ID must therefore remain available for the retained ledger or a separately reviewed re-encryption must be completed.
- The school-wide `GET /payments` register no longer inner-joins students, so anonymised ledger rows remain visible and are explicitly marked. The student-specific statement continues to return only payments still linked to that student.
- The existing server `DELETE /payments/:id` endpoint is changed in the proposal to return HTTP 409 (`PAYMENT_RETENTION_REQUIRED`) after password re-authentication, write a minimal denial audit event, and leave the payment row untouched. A correction/reversal workflow is still needed for erroneous payments; permanent deletion is not an accounting correction.
- This does not implement the one-year scheduler, the anonymisation operation, archive disposal, or school purge. It does not change existing RLS policies, tenant middleware/context, or subscription audit triggers.
- The browser's offline IndexedDB payment module is separate from this server endpoint and is not changed by this proposal. Its deletion/reporting behavior requires a separately scoped offline-retention decision before the same guarantee can be made across offline-only schools.

Candidate PostgreSQL tests cover the nullable FK and RESTRICT action, anonymisation metadata columns and consistency check, preservation of encrypted amount/financial fields in the school register, visibility of anonymised rows, and rejection of the existing permanent-delete request without removing its row. CI results must be checked on the proposal branch before considering adoption.

## Mandatory pre-purge checks

- Confirm the request is in `blocked` state and `recovery_expires_at` is in the past.
- Confirm an encrypted archive exists, authenticates successfully, and its recorded table counts match the pre-purge inventory.
- Produce a dry-run manifest listing every row count, FK dependency, retained tombstone, and expected post-purge row count.
- Verify every candidate row belongs to the target school; abort on null, cross-tenant, or ambiguous ownership.
- Enumerate foreign keys from `pg_constraint` and columns from `information_schema.columns`; abort if an unreviewed dependency or newly added tenant table exists.
- Detect shared/global references before anonymizing users or deleting rows.
- Preserve immutable subscription audit rows and verify their count and content hashes before and after the transaction.
- Run the purge in a single transaction with a per-school advisory lock and a durable audit record; abort fully on any unexpected FK or row-count result.
- Require a second, explicit Super Admin confirmation after reviewing the dry-run manifest. The purge endpoint must not be callable by a school tenant.
- Add integration tests for every FK edge, cross-tenant protection, retries/idempotency, rollback, audit immutability, and restoration cutoff.

## Open blockers

- The exact contents of historical `subscription_audit_events.event_data` have not yet been proven free of personal data. Earlier event-writer versions included free-text approval `reviewNote` and rejection `note` in immutable event payloads. The current PR branch has been updated so new approval events record only plan, amount, and prior expiry, while rejection events record a structured decision value; the free-text review note remains in `subscription_payments.review_note` for operational review. Daraja failure paths also place a bounded provider `ResultDesc` in `subscription_payments.review_note`, not in the immutable event payload. This change does not sanitize historical audit rows. Full anonymization cannot be promised while audit rows are immutable. Existing payloads must be inspected under restricted Super Admin access, and every future event writer must use structured, allowlisted, non-identifying metadata only.
- The schema has a global `students.knec_number` unique index. A purge must account for that identifier and any legal/operational retention obligations before removing student records.
- `payments` is distinct from `subscription_payments`. The business decision is to retain school fee payment history in anonymised form after the one-year recovery window. Schema and route inspection confirms `student_id` is NOT NULL with `ON DELETE CASCADE`, `recorded_by` is nullable, `amount_enc` and `reference_enc` use the school-derived encryption key, and the current payment register/student statement queries inner-join `students`. A future implementation must preserve approved ledger facts, remove reference and person links, prevent cascade loss, and provide a separate reporting path for anonymised rows. The existing password-confirmed payment DELETE endpoint can remove a payment before the recovery window; its retention treatment must be decided. A nullable student FK with `ON DELETE SET NULL` is one possible schema direction, but it is not approved or implemented; it would require migration, route/report updates, and PostgreSQL tests. Keep `DATA_ENCRYPTION_KEY` and the stable school identifier available for any encrypted amounts retained in place, or design and test a controlled re-encryption. No payment schema or route changes have been made.
- User rows can be referenced by global platform tables as well as tenant tables. User anonymization must be scoped by verified tenant ownership and reference analysis.
- A live catalog-based FK inventory and table-ownership guard have not yet been implemented or tested.

## Explicit non-goals

This review does not:
- change any existing RLS policy, tenant middleware, tenant context, or isolation setting;
- change or bypass append-only audit triggers;
- implement a purge, anonymization job, or production migration;
- authorize production execution, deployment, or PR merge.


### Offline payment-ledger safeguard (candidate follow-up)

The browser IndexedDB payment module is a separate execution path from the server API. The candidate follow-up blocks local physical deletion, records a `payment_delete_blocked` audit event, and surfaces anonymised entries in a separate school-register section without learner/staff/reference columns. Anonymised rows are not editable and remain excluded from student-specific payment statements. This is not an offline-to-server sync or cross-device reconciliation solution; local IndexedDB records remain device-local and must not be treated as the canonical retained ledger.

## Payment correction and reversal design (next isolated proposal)

A payment correction must never overwrite or delete the original receipt. The recommended model is an append-only reversal ledger linked to the original payment.

### Proposed accounting behavior

- **Partial reversal:** Record a new reversal entry for the amount being reversed. Multiple partial reversals are allowed, but their cumulative amount must never exceed the original payment amount.
- **Full reversal:** Record a reversal equal to the remaining unreversed amount. The original payment remains unchanged and visible.
- **Data-entry correction:** Record a full reversal of the erroneous payment, then create a new payment with the corrected amount, method, term, date, and (where available) reference. Link the replacement to the correction workflow without changing the original payment.
- **Refund:** Treat a refund as a reversal entry with an explicit refund reason/type. Do not infer that every accounting reversal represents cash returned; reports should distinguish corrected/voided receipts from actual refunds if the school needs cash-flow reporting.
- **Anonymised payment:** A retained anonymised payment can be reversed by its opaque payment UUID. The reversal must not restore or collect student, guardian, staff, or payment-reference identity. It remains in the school-wide financial ledger and is excluded from individual student statements.

### Candidate data and integrity model

The isolated migration proposal should add a separate `payment_reversals` table rather than changing the original `payments` row. Candidate fields are:

- UUID primary key and school ID;
- original payment UUID, protected by a restrictive foreign key;
- encrypted reversal amount using the existing school-derived payment encryption helper;
- controlled reversal type and reason code (no free-text personal or payment-provider payload);
- acting user UUID and creation timestamp;
- optional idempotency key to prevent duplicate submissions on retries.

The new table must have its own RLS ENABLE/FORCE and tenant policy, with explicit school scoping in every query. This is a new table only; existing RLS policies, tenant middleware/context, and subscription audit triggers remain untouched. The foreign-key design must enforce that the referenced payment belongs to the same school, not merely that the UUID exists.

To prevent concurrent over-reversals, the server must lock the original payment row in a transaction, sum existing reversals for that payment, decrypt/compare amounts within the trusted server, reject any amount above the remaining balance, and insert the new encrypted reversal before commit. Never put plaintext amounts, references, or personal details in audit metadata. Reversal rows are append-only; a mistaken reversal is corrected by a separately authorised compensating entry, not by editing or deleting it.

### Reporting rules

- **School register and financial totals:** Show original receipts, reversal entries, and net collected amount. Do not silently hide the original receipt or display a reversal as another positive receipt.
- **Student fee statement:** For still-linked payments, show the original receipt and its reversal(s), and calculate net paid as original amount minus reversals. Anonymised payments and their reversals remain outside all individual statements.
- **Term balance / report card:** Update fee allocation to use net paid per term, preserving the existing term ordering and credit-forward behavior. A reversal must reduce the term's paid amount and may increase the outstanding balance or reduce carried credit.
- **Platform dashboard:** Continue separating school fee collections from SaaS subscription revenue; report school fee net collections rather than gross receipts.
- **Exports:** Include reversal type, reason code, original payment ID, and signed/net amount, while excluding learner/staff identifiers for anonymised entries.

### Authorization and offline boundary

Only the Principal and Accountant should be candidates for reversal permission; school Admin and Super Admin remain read-only for payment records under the current permission matrix. The final permission name and any second-person approval threshold must be reviewed before endpoint implementation. Every reversal requires password re-authentication and a minimal audit event.

The browser payment module is IndexedDB-backed and device-local. Do not enable offline reversals until the sync contract can preserve idempotency, tenant ownership, ordering, and the original-payment lock/over-reversal invariant across multiple devices. Until that is designed and tested, the UI must clearly state that reversal requires an online connection; offline users must not be told that a reversal has been committed.

### Required tests before adoption

- Original payment row remains byte-for-byte unchanged after partial and full reversals.
- Multiple partial reversals are accepted only up to the original amount; an over-reversal is rejected.
- Concurrent requests cannot over-reverse the same receipt.
- A full reversal followed by a replacement payment preserves a complete correction trail.
- Reversal of an anonymised payment preserves only non-identifying ledger facts.
- Cross-school payment UUIDs are rejected under the tenant context and RLS.
- Missing permission, failed re-authentication, duplicate idempotency key, and invalid reason/type are rejected.
- Register totals, student statements, term balances, credit-forward calculations, exports, and dashboard totals use net amounts consistently.
- Reversal records cannot be updated or deleted; compensating entries remain auditable.
- Offline UI cannot report a successful reversal or create an un-synced reversal that could be duplicated across devices.

This section is a design proposal only. No reversal table, permission, API endpoint, offline reversal, or production migration has been implemented or applied.
