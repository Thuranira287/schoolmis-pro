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

## Recovery-window timing correction

The one-year recovery deadline must be measured from the successful encrypted archive creation timestamp, not from the earlier Super Admin initiation timestamp. The three-day access notice and the one-year recovery period are separate clocks.

- Initiating deletion records the three-day access-block deadline and leaves the recovery deadline unset.
- The archive transaction creates the encrypted snapshot, then sets both `school_deletion_requests.recovery_expires_at` and `schools.deletion_recovery_expires_at` to `school_deletion_archives.created_at + interval '1 year'`.
- Re-running the archive endpoint derives the same deadline from the existing archive timestamp; it does not extend the recovery window.
- If archive creation is delayed, the recovery year still starts only when the archive exists. This prevents worker delays from shortening the promised recovery period.
- A test deliberately seeds an already-expired provisional deadline before the archive worker runs, then verifies that both persisted deadlines equal exactly one year after archive creation.
- No anonymisation, purge, or archive-disposal worker is included in this change.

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

## Reversal-ledger retention dependency

The encrypted archive allowlist includes `payment_reversals` and `payment_reversal_actor_identity`; restore inserts them after their referenced `payments` rows. The allowlist also covers `fee_assessments`, `fee_ledger_transactions`, and `fee_ledger_allocations`, with original transactions before reversals and applied allocations before release allocations so the immutable ledger validation triggers remain active. It captures `student_activation_codes` and `sync_conflicts` alongside the core school records. One-time activation-code hashes are never replayed, preventing archive restoration from reactivating old codes. Sync-conflict records remain in the insert-only restore sequence. The admission-number reservation registry is intentionally excluded: its existing ACL denies direct application-role access, its source student records remain intact during this workflow, and student/archived-student insert triggers maintain reservations. Do not weaken that registry ACL merely to include it in this snapshot. These are recovery-snapshot inclusions only; no source rows are purged by this workflow.

### Payment reversal actor attribution

New reversal rows use a random `actor_ref` and leave `actor_user_id` null. The corresponding staff UUID is encrypted with the existing school-scoped payment encryption helper in `payment_reversal_actor_identity`. The mapping is tenant-scoped, included in encrypted school archives, and restored after the immutable reversal ledger. The mapping can be erased independently without changing reversal facts.

The additive migration `20261230_payment_reversal_actor_identity.sql` preserves legacy rows as-is. Historical rows with `actor_user_id` populated and `actor_ref` null remain an explicit legacy exception: they cannot be anonymised without an independently approved, versioned ledger-reconstruction decision. Do not update or delete immutable reversal rows.

The server creates the reversal and encrypted mapping in the same transaction. The related `payment_reversed` audit-log row stores a NULL `user_id` and the non-identifying `actor_ref` in metadata, so it does not leave a second direct staff-UUID link to the reversal. Idempotent retries resolve the actor through the mapping; missing mappings fail closed rather than being silently recreated. The one-year recovery archive retains mappings so attribution remains recoverable throughout the recovery period.

Mapping erasure is not yet scheduled or exposed through an endpoint. The new table has SELECT and INSERT policies for the owning tenant, no UPDATE policy, and a DELETE policy that requires both Super Admin context and the transaction-local `app.allow_payment_actor_mapping_erase=true` guard. Tenant contexts cannot erase mappings. A future separately authorised post-recovery operation must set that guard only after expiry checks, archive authentication, dry-run counts, tenant ownership validation, legal-hold checks, and second Super Admin confirmation.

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

## Payment correction and reversal implementation

The preferred method is an append-only, partial-capable reversal ledger. Original receipt rows remain unchanged. A full correction is recorded as a full reversal followed by a new corrected receipt; a refund is explicitly distinguished from a void or data-entry correction.

### Implemented server-side contract

- New candidate migration: `20261228_payment_reversals.sql`.
- New `payment_reversals` table stores an opaque payment reference, school ID, encrypted reversal amount, controlled reversal type/reason codes, actor UUID, idempotency UUID, and timestamp.
- Composite foreign key binds each reversal to a payment in the same school. The foreign key is restrictive.
- The new table has its own RLS ENABLE/FORCE and tenant-isolation policy. No existing RLS policy, tenant middleware/context, or existing audit trigger was changed.
- Database trigger rejects UPDATE and DELETE on reversal entries. A second trigger protects original payment facts from changes after the first reversal; only the one-way complete anonymisation transition and sync metadata updates remain possible. The offline edit module also refuses edits to reversed or pending-reversal receipts. Corrections to a reversal require a separately authorised compensating entry; no mutation endpoint is provided.
- API: `POST /payments/:id/reversals`. Requires the dedicated `payments.reverse` permission, active school context, password re-authentication, a UUID idempotency key, positive KES amount to two decimal places, and controlled type/reason codes.
- Only Principal and Accountant receive `payments.reverse`; school Admin, Deputy Principal, Teacher, Student, and Super Admin do not.
- Partial reversals are supported for refunds. Void and correction entries must reverse the full remaining balance. The server locks the original payment row, decrypts the original amount and existing reversal amounts inside the tenant transaction, and rejects a reversal above the remaining balance. Concurrent requests serialize on the original row.
- Repeating an identical request from the same actor with the same idempotency key returns the original reversal instead of inserting a duplicate. Reusing the key with different request data or from another actor returns conflict.
- Reversal amounts are encrypted using the existing school payment encryption helper. Audit metadata contains IDs, type, reason code, and anonymised flag only; it does not contain plaintext amounts, references, or free-text notes.
- Anonymised payments can be reversed using their opaque payment UUID. The reversal does not reintroduce learner, guardian, staff, or reference identifiers.
- Payment register and student-payment API responses now include reversal entries, `reversed_amount`, and `net_amount`. Anonymised rows remain excluded from student-specific statements.
- Fee balance calculation and dashboard collection totals prefer net amount when reversal metadata is supplied, while legacy/offline records without reversal metadata continue to use their original amount.

### Online-only application behavior and rollout boundary

The payment register now exposes a reversal action to Principal and Accountant accounts. It requires an active cloud connection and verifies that the cloud token belongs to the same user, role, and school as the current application session. The request is sent to the server; no reversal is written to IndexedDB while offline. The client persists a pending request's idempotency key before sending it, so an interrupted request can be retried safely after closing/reopening the modal. Definite HTTP rejections clear that pending marker; network/5xx failures retain it for safe retry. After a successful server response, the client refreshes and caches the server-derived reversal summary while preserving the original local receipt fields. If that summary refresh fails, the committed server result is still reported as successful and the next online refresh can reconcile the display.

The browser's IndexedDB payment data remains a device-local cache, not the canonical financial ledger. Staff must not attempt reversals offline. The candidate migration and server code are not deployed merely because they exist in this draft PR; review and apply the migration through the approved deployment process before enabling this feature for schools.

### Required verification

- PostgreSQL integration tests cover partial then full reversal, idempotent replay, over-reversal rejection, concurrent over-reversal protection, original payment immutability, append-only reversal rows, permission restriction, and reversal of an anonymised payment.
- Fee-report unit tests verify balances use net paid amounts and preserve legacy records.
- CI must run against an isolated PostgreSQL test database with the restricted application role.
- No production migration, purge, archive disposal, or deployment is part of this implementation.

### Atomic corrected-receipt workflow

The correction path now creates the replacement receipt and its full remaining-balance correction reversal inside the same tenant-scoped PostgreSQL transaction.

- A correction request must include a replacement amount, method, term, and optional reference. The replacement remains linked to the same learner as the original receipt; the workflow does not silently transfer a receipt to another learner.
- The original payment row is locked before balance calculation. The replacement receipt is inserted first with an immutable `corrects_payment_id` link, then the append-only reversal is inserted with the matching `replacement_payment_id`. A database trigger verifies that both links point to one another.
- The migration adds restrictive same-school foreign keys and a unique replacement-per-source constraint. Deleting either linked receipt is prevented by the restrictive references; the source link cannot be retargeted.
- Both inserts and the audit event commit or roll back together. A failure cannot leave only the replacement or only the correction reversal.
- Idempotent retries verify the replacement receipt's amount, method, term, and decrypted reference, then return the original replacement ID without creating another receipt.
- The UI captures corrected receipt details and caches the new server-authoritative receipt locally after success. The local cache remains non-canonical; the server ledger remains authoritative.
- Anonymised or unlinked retained payments cannot be corrected into learner-linked receipts. Refund and void remain available where permitted; an anonymised correction requires a separately designed non-identifying replacement workflow.
- This remains a candidate migration and draft PR change. It has not been applied to production.
