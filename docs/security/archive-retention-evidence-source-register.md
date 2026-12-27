# Archive-retention evidence source register

**Status:** Source architecture identified; operational evidence sources are not yet configured or verified. This document does not authorise archive disposal, archive sanitisation, key destruction, payment actor-mapping erasure, or production data access.

**Applies to:** School MIS Pro school-deletion archives and the separately governed payment-reversal actor identity mappings.

## 1. Evidence-source decision

Archive disposition requires two independent evidence domains:

1. Infrastructure evidence for every recoverable copy of the encrypted school archive.
2. Legal/operational evidence that no hold, dispute, investigation, appeal, or recovery request prevents disposition.

Neither domain may be inferred from the application database alone.

## 2. Primary database and Neon-managed recovery evidence

The production PostgreSQL service is Neon. The authoritative source for Neon-managed project/branch recovery artifacts is the Neon control plane, accessed read-only through the Neon Console and Neon Management API.

The future inventory collector must use the configured production project ID and a read-only Neon API key stored only in the server/CI secret store. It must collect and preserve timestamped responses (or a canonical digest plus protected evidence artifact) for:

- GET /projects/{project_id}: project configuration, including history_retention_seconds.
- GET /projects/{project_id}/branches: every branch, parent relationship, lifecycle/deletion state, and pagination completion. Include recoverable deleted branches where the API/plan supports that option.
- GET /projects/{project_id}/snapshots: all project snapshots and their identifiers/timestamps.
- Snapshot schedule metadata from the supported snapshot-schedule API/Console, including schedule and retention settings.
- The project history-window setting and the exact observation time.

Neon documents that the history window controls how far back point-in-time restore, Time Travel, historical branching, and related snapshot features can reach; WAL history outside the configured window is automatically removed. The history window varies by plan and is not the one-year application recovery period. Therefore it is evidence about Neon PITR history only, not proof that all archive copies are gone.

The Neon API branch list is required because child branches can preserve point-in-time copies independently of the root branch. Snapshot inventory is required because Neon snapshots are point-in-time project backups. The collector must paginate until no next cursor remains and treat API errors, incomplete pagination, missing project identity, or insufficient permissions as blockers.

References:
- Neon History window: https://neon.com/docs/postgres/backup-restore/history-window
- Neon List branches API: https://neon.com/docs/reference/api/branches/list-project-branches
- Neon List project snapshots API: https://neon.com/docs/reference/api/snapshots/list-snapshots
- Neon project details API: https://neon.com/docs/reference/api/projects/get-project

### Limits of the Neon source

Neon control-plane inventory is authoritative only for resources exposed by that Neon project/account. It does not enumerate customer-created logical exports, pg_dump files, third-party backup buckets, local downloads, CI artifacts, support bundles, or copies held by another provider.

A separate owner-attested external-copy register must therefore enumerate:
- object-storage buckets and object versions;
- scheduled pg_dump or other logical exports;
- CI/CD artifacts and release attachments;
- operator downloads and workstation copies, if any;
- replicas or cross-region copies not represented in the project inventory;
- disaster-recovery destinations and retained support bundles.

For every location, record provider/account, resource or bucket identifier, retention/lifecycle policy, encryption/key dependency, last verified inventory time, and evidence of deletion/expiry. An unknown destination or an unverified owner attestation is a blocker. Repository search alone is not proof that no external backup exists.

No Neon API key is present in this repository, and no production Neon API inventory has been queried by this change. Do not add a credential or request it in chat; configure it only through the approved secret manager when a separately authorised read-only collector is implemented.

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

A future read-only collector may combine the Neon control-plane inventory and the external-copy register with the independently verified Legal Hold Register. It must:

1. Identify one exact school, deletion request, and archive.
2. Record the PostgreSQL recovery deadline using database time.
3. Authenticate the encrypted archive and validate its identity, format, and counts without exposing plaintext in reports.
4. Inventory all Neon branches, recoverable deleted branches, snapshots, history-window retention, and snapshot schedules.
5. Reconcile external copy locations against the owner-attested register and obtain per-location expiry/disposal evidence.
6. Query the Legal Hold Register and obtain a current custodian attestation covering the exact school and archive contents.
7. Emit a non-identifying manifest with evidence timestamps, source IDs, pagination completeness, counts, evidence digests, and blocker codes.
8. Return BLOCKED if any source is absent, stale, inaccessible, incomplete, inconsistent, or outside the collector's authorised scope.

The collector must use read-only Neon credentials and read-only database credentials. It must not call Neon create, update, restore, delete, branch, snapshot, or key-management operations. It must not change project settings or retention windows.

## 5. Minimum source onboarding gates

Before implementing the production collector, the organisation must complete and independently review:

- Confirm the production Neon project ID and account/organisation ownership.
- Confirm the production plan and actual history_retention_seconds from a read-only project-details response.
- Confirm all active and recoverable branches and snapshots from complete API inventories.
- Obtain Neon support/contractual clarification where provider-managed backups or internal copies are not exposed in the API. The API's visible branch/snapshot inventory must not be represented as a complete physical-media inventory.
- Complete and sign the external-copy register, including an explicit statement of whether any other backup/export provider is used.
- Appoint the Legal/Compliance custodian and establish the external Legal Hold Register and evidence repository.
- Define read-only API/service access, freshness limits, evidence retention, and independent review.
- Test the collector against missing permissions, pagination truncation, stale attestations, unknown copy locations, active holds, and unavailable legal sources.

## 6. Current operational verdict

| Evidence domain | Designated source | Operationally verified now? | Disposition effect |
|---|---|---:|---|
| Primary archive row and database metadata | Neon-hosted PostgreSQL | No live production query in this change | Block until read-only evidence captured |
| Neon PITR history | Neon project details/history-window setting | No | Block |
| Neon branches | Neon Management API | No | Block |
| Neon snapshots/schedules | Neon Management API/Console | No | Block |
| Exports, external buckets, operator copies | Owner-attested external-copy register and provider evidence | No register supplied | Block |
| Legal holds and disputes | Independently governed Legal Hold Register | No register/custodian configured | Block |
| Archive cryptographic authentication | Existing archive-v1 decrypt/validation implementation | No live archive inspected | Block |

No archive-disposition record, archive sanitisation, key destruction, actor-mapping erasure, scheduled job, endpoint, or production operation is implemented or authorised. The existing read-only SQL diagnostic intentionally returns BLOCKED; this register does not relax that behaviour.
