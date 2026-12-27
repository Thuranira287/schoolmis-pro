# Archive-retention evidence source register

**Status:** Read-only evidence architecture defined; operational evidence sources are not yet configured or verified. This document does not authorise archive disposal, archive sanitisation, key destruction, payment actor-mapping erasure, or production data access.

**Applies to:** School MIS Pro school-deletion archives and the separately governed payment-reversal actor identity mappings.

## 1. Evidence-source decision

Archive disposition requires two independent evidence domains:

1. Infrastructure evidence for every recoverable copy of the encrypted school archive.
2. Legal/operational evidence that no hold, dispute, investigation, appeal, or recovery request prevents disposition.

Neither domain may be inferred from the application database alone.

**Credential rule:** Do not use a Neon project-scoped Editor API key for evidence collection, even if a proposed script issues only HTTP GET requests. The credential itself remains capable of modifying project resources. Do not store that key in GitHub Actions, repository files, CI variables, or this project. Prefer a separately authenticated Neon Console session belonging to a designated Viewer, with human-reviewed evidence capture. No Neon management API collector or workflow is authorised by this design.

## 2. Neon-managed recovery evidence — Console Viewer path

The Neon control plane is the authoritative source for Neon-managed project/branch recovery resources exposed to the organisation. The approved collection method is a designated auditor's own authenticated Neon Console session with Viewer access to the exact production project. Use an organisation/project Viewer role that is read-only; do not use an Owner, Admin, Editor, project-scoped Editor API key, or shared administrator session.

The evidence custodian should capture, where exposed to that Viewer:
- Exact production project identity, project ID, owning organisation, and observation timestamp.
- Project history-retention/history-window setting and relevant plan context.
- Complete branch inventory, including branch IDs/names, parent relationships, creation metadata, and lifecycle/deletion state. Include recoverable deleted branches if the Console exposes them to the Viewer.
- Complete snapshot inventory and snapshot identifiers/timestamps, where exposed.
- Snapshot schedule and retention metadata, where exposed.
- Screenshots or provider-generated exports that show the relevant page, filters, and pagination/completeness state.

For every item, record the Console page/view, capture timestamp in UTC, auditor identity, project ID, evidence filename, SHA-256 digest, and independent reviewer. Preserve original evidence in an access-controlled evidence repository. Do not redact identifiers needed to reconcile resources, but do not place credentials, connection strings, secrets, or database contents in the evidence package.

**Completeness rule:** If the Viewer cannot see a required category, deleted/recoverable branches, all pages, or schedule metadata, mark that category unavailable and keep the decision BLOCKED. A screenshot of a partial page or a manually selected subset is not a complete inventory. Do not infer absence from an empty or inaccessible view.

Neon documents that the history window controls how far back point-in-time restore, Time Travel, historical branching, and related snapshot features can reach; WAL history outside the configured window is automatically removed. The history window varies by plan and is not the one-year application recovery period. It is evidence about Neon PITR history only, not proof that all archive copies are gone.

References:
- Neon Manage API keys and key permission model: https://neon.com/docs/manage/api-keys
- Neon History window: https://neon.com/docs/postgres/backup-restore/history-window
- Neon List branches API reference (documentation only; no API key use authorised here): https://neon.com/docs/reference/api/branches/list-project-branches
- Neon List project snapshots API reference (documentation only; no API key use authorised here): https://neon.com/docs/reference/api/snapshots/list-snapshots
- Neon project details API reference (documentation only; no API key use authorised here): https://neon.com/docs/reference/api/projects/get-project

### Optional PostgreSQL read-only evidence

If database-level metadata/count checks are separately authorised, use a dedicated PostgreSQL login created and administered by the database owner specifically for evidence review. It must have only the minimum SELECT privileges needed for the approved diagnostic objects, no INSERT/UPDATE/DELETE/DDL privileges, no ownership, no role administration, and no BYPASSRLS. Existing row-level security must remain in force; do not change policies, disable/force settings, tenant middleware, or tenant context to make a diagnostic work.

Use the existing tenant-authorisation mechanism for the exact school scope. If the authorised read-only role cannot see the required rows under the existing RLS rules, record the limitation and stop; do not elevate it or bypass RLS. Keep the database credential out of chat, source control, CI logs, and general-purpose application configuration. Revoke it when the evidence exercise ends, according to the custodian's access procedure.

A PostgreSQL query cannot establish the complete inventory of Neon snapshots, deleted branches, or external backup copies. SQL evidence supplements, but never replaces, the Console infrastructure inventory.

### Limits of the Neon source

Neon Console inventory is authoritative only for resources exposed to that Neon organisation/project and Viewer. It does not enumerate customer-created logical exports, third-party backup buckets, local downloads, CI artifacts, support bundles, or copies held by another provider. Nor should visible branch/snapshot inventories be represented as a complete physical-media inventory of provider-managed infrastructure.

A separate owner-attested external-copy register must therefore enumerate:
- object-storage buckets and object versions;
- scheduled pg_dump or other logical exports;
- CI/CD artifacts and release attachments;
- operator downloads and workstation copies, if any;
- replicas or cross-region copies not represented in the project inventory;
- disaster-recovery destinations and retained support bundles.

For every location, record provider/account, resource or bucket identifier, retention/lifecycle policy, encryption/key dependency, last verified inventory time, owner/custodian, and evidence of deletion/expiry. An unknown destination or an unverified owner attestation is a blocker. Repository search alone is not proof that no external backup exists.

No production Neon inventory has been queried by this change. No Neon API key is required or authorised for the Viewer Console procedure. Do not request credentials in chat.

## 3. Authoritative legal-hold source

There is currently no verified legal-hold register or legal-hold integration in the School MIS Pro codebase. A database field or a Super Admin checkbox created solely for this workflow would not, by itself, be an authoritative legal source.

The authoritative source must be an independently governed Legal Hold Register maintained by the organisation's designated Legal/Compliance custodian, based on written instruments from competent courts/regulators or documented advice/instructions from authorised legal counsel.

Each register entry must include:
- immutable hold reference and issuing authority;
- affected school/tenant and explicit record/data scope;
- effective date and, where specified, review date;
- protected evidence-document reference and cryptographic digest;
- custodian identity and recorded verification timestamp;
- status: active, under review, or released;
- release instrument reference and digest for any release;
- independent reviewer/approver identity.

Rules:
- Absence of a matching row is not proof of no hold unless the custodian attests that the register is complete and current for the exact school and data scope.
- A hold with ambiguous scope, expired review date without a release, missing evidence, inaccessible register, or unavailable custodian blocks disposition.
- Only a written release instrument from an authorised source can release a hold. A Super Admin cannot create or clear a legal hold merely to unblock a deletion.
- Legal-hold evidence must be retained outside the school tenant's administrative control and must not be editable by the requester or approver of archive disposition.
- The register must cover disputes, investigations, regulatory preservation notices, litigation, appeals, and active recovery requests, not only formal court orders.

**Current result: BLOCKED.** The organisation has not yet supplied or configured an independently governed register, named custodian, authorised legal source, evidence-document repository, or read-only verification mechanism. No claim is made that no legal holds exist.

## 4. Evidence collection and decision contract

A future evidence review may combine the Neon Console Viewer inventory, optional read-only PostgreSQL diagnostics, the external-copy register, and the independently verified Legal Hold Register. It must:

1. Identify one exact school, deletion request, and archive.
2. Record the PostgreSQL recovery deadline using database time.
3. Authenticate the encrypted archive and validate its identity, format, and counts without exposing plaintext in reports.
4. Inventory all Neon branches, recoverable deleted branches, snapshots, history-window retention, and snapshot schedules visible to the Viewer; document any categories the Console does not expose.
5. Reconcile external copy locations against the owner-attested register and obtain per-location expiry/disposal evidence.
6. Query the Legal Hold Register and obtain a current custodian attestation covering the exact school and archive contents.
7. Emit a non-identifying manifest with evidence timestamps, source IDs, pagination/completeness state, counts, evidence digests, and blocker codes.
8. Return BLOCKED if any source is absent, stale, inaccessible, incomplete, inconsistent, or outside the collector's authorised scope.

Evidence capture must be human-reviewed and read-only. It must not call Neon create, update, restore, delete, branch, snapshot, or key-management operations. It must not change project settings or retention windows. No automated workflow is authorised by this document.

## 5. Minimum source onboarding gates

Before any archive disposition proposal can be considered:

- Confirm the production Neon project ID and account/organisation ownership.
- Appoint a named auditor with Viewer-only access to the exact project; verify the Console session is not using an Editor/Admin account.
- Capture the project history-window setting and complete branch/snapshot/schedule evidence available to that Viewer, recording visibility limitations.
- Obtain Neon support/contractual clarification where provider-managed backups or internal copies are not exposed in the Console. Do not claim physical-media deletion based only on visible branch/snapshot inventory.
- Complete and sign the external-copy register, including an explicit statement of whether any other backup/export provider is used.
- Appoint the Legal/Compliance custodian and establish the external Legal Hold Register and evidence repository.
- If SQL diagnostics are needed, provision a separate least-privilege read-only PostgreSQL role and verify it cannot bypass RLS or mutate data.
- Define evidence freshness limits, evidence retention, and independent review.
- Test the evidence-review process against missing permissions, incomplete inventory, stale attestations, unknown copy locations, active holds, and unavailable legal sources.

## 6. Current operational verdict

| Evidence domain | Designated source | Operationally verified now? | Disposition effect |
|---|---|---:|---|
| Primary archive row and database metadata | Neon-hosted PostgreSQL; optional SELECT-only role under existing RLS | No live production query in this change | Block |
| Neon PITR history | Neon Console, designated Viewer | No | Block |
| Neon branches and recoverable deleted branches | Neon Console, designated Viewer | No | Block |
| Neon snapshots and schedules | Neon Console, designated Viewer | No | Block |
| Exports, external buckets, operator copies | Owner-attested external-copy register and provider evidence | No register supplied | Block |
| Legal holds and disputes | Independently governed Legal Hold Register | No register/custodian configured | Block |
| Archive cryptographic authentication | Existing archive-v1 decrypt/validation implementation | No live archive inspected | Block |

No archive-disposition record, archive sanitisation, key destruction, actor-mapping erasure, scheduled job, endpoint, automated inventory workflow, or production operation is implemented or authorised. The existing read-only SQL diagnostic intentionally returns BLOCKED; this register does not relax that behaviour.
