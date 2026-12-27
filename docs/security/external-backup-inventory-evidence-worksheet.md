# External Backup Inventory — Evidence Capture Worksheet

**System:** School MIS Pro  
**Register:** [External Backup-Copy Register](./external-backup-copy-register.md)  
**Technical verifier:** Almark Tech Solutions  
**Current authorised technical representative:** Alexander Thuranira Zachary  
**Status:** NOT STARTED — this worksheet is a collection aid, not evidence that any backup exists.  
**Handling:** Record metadata and evidence references only. Do not copy credentials, key material, personal data, raw database rows, or backup contents into this worksheet.

## 1. Evidence collection rules

- Use designated Neon Console Viewer access for Neon console inspection. Do not use a Neon API Editor key or a credential with write privileges.
- Do not run production SQL as part of this worksheet. If a separate metadata query is later authorised, it must use a SELECT-only PostgreSQL role with no BYPASSRLS and must not alter existing RLS policies, tenant context, middleware, or security settings.
- Do not create, restore, delete, expire, rotate, or change any backup, snapshot, branch, retention setting, encryption key, or provider resource.
- Capture only the minimum console metadata needed to establish whether a copy exists, its scope, region, retention, access, and deletion semantics.
- Redact account identifiers where disclosure is unnecessary. Never include secrets, signed download URLs, raw data, or personal data.
- If a screen or provider page is inaccessible, record **UNKNOWN / NOT VERIFIED** and the access limitation. Do not infer that no copy exists.
- Record timestamps in UTC. Preserve original evidence files in an access-controlled location and calculate a SHA-256 digest; put only the filename/reference and digest here.
- A technical check performed by the company founder is not independent assurance. Leave the independent reviewer field pending until a separate reviewer is appointed.

## 2. Collection session record

| Field | Value |
|---|---|
| Session ID | Pending |
| Date/time started (UTC) | Pending |
| Date/time completed (UTC) | Pending |
| Person performing check | Alexander Thuranira Zachary — authorised technical representative |
| Organisation / role | Almark Tech Solutions — developer company / Platform & Infrastructure Technical Verifier |
| Access method | Designated Neon Console Viewer; confirm actual role before inspection |
| Project / environment inspected | Pending — identify without recording credentials |
| Evidence storage reference | Pending — access-controlled location |
| Independent reviewer | Not yet designated |
| Session outcome | NOT STARTED |

## 3. Neon Console Viewer inspection

Complete each item from the actual console. Do not treat the register's discovery leads as proof of a resource.

| Check ID | Console area / question | Required observation | Evidence reference + SHA-256 | Result |
|---|---|---|---|---|
| N-01 | Confirm account and project | Project name/identifier and environment; confirm this is the intended School MIS Pro project | Pending | NOT STARTED |
| N-02 | Branches / snapshots | List each visible branch or snapshot; distinguish production, development, preview, and temporary resources | Pending | NOT STARTED |
| N-03 | Point-in-time recovery | Whether PITR is enabled; earliest/latest recoverable point and documented retention window | Pending | NOT STARTED |
| N-04 | Scheduled/provider backups | Whether provider-managed backups or snapshots are shown; cadence and retention | Pending | NOT STARTED |
| N-05 | Regions and replicas | Primary region, read replicas, cross-region copies, and any separately retained regions | Pending | NOT STARTED |
| N-06 | Restore workflow metadata | Whether restore points can be selected; record documented restore scope and any retained source copy. Do not initiate restore | Pending | NOT STARTED |
| N-07 | Access principals | Viewer/editor/owner roles and principals with backup, restore, export, or deletion capability | Pending | NOT STARTED |
| N-08 | Encryption information | Provider-documented encryption at rest/in transit and key-management model; record identifiers/custodians only, never key material | Pending | NOT STARTED |
| N-09 | Expiry/deletion semantics | Provider-documented expiry, deletion lag, soft-delete, immutable retention, and replica behavior | Pending | NOT STARTED |
| N-10 | Evidence completeness | Identify console areas unavailable to Viewer role and facts requiring provider confirmation | Pending | NOT STARTED |

**Neon session conclusion:** UNKNOWN — no inspection has yet been recorded. Do not change this conclusion until evidence is captured and reviewed.


## 3A. GitHub Actions artifact metadata observation (read-only)

**Inspection date:** 2026-12-27  
**Source:** GitHub REST repository Actions artifacts listing, pages 1 and 2, `per_page=100`.  
**Scope:** Repository artifact metadata only. No artifact ZIP was downloaded or opened.

| Observation | Result |
|---|---|
| Total reported by API | 151 |
| Records retrieved | 151 of 151 |
| Artifact names | All 151 named `school-mis-pro-lighthouse-reports` |
| Workflow branches represented | 8 |
| Created-at range | 2026-12-26 07:41:24Z to 2026-12-27 07:01:02Z |
| Expiry range | 2027-01-09 07:41:22Z to 2027-01-10 07:01:00Z |
| Marked expired at inspection | 0 |
| Marked unexpired at inspection | 151 |
| Combined reported size | 378,568,789 bytes (approximately 361 MiB) |
| Content / data classification | NOT INSPECTED — cannot determine whether artifacts contain tenant or personal data |
| Access principals / region / encryption / deletion lag | NOT ESTABLISHED by the listing |

**Interpretation:** This is evidence that GitHub-hosted CI artifact objects existed at inspection time. It is not evidence that the objects are database backups or contain production/tenant data. The artifact name suggests Lighthouse reports, but the contents were not verified. Keep BK-006 at **METADATA OBSERVED; CONTENT / SCOPE NOT VERIFIED** until a separately authorised, non-destructive content review establishes what the artifacts contain.

**Retention note:** The API's `expired` flag and `expires_at` fields are provider metadata, not proof of physical deletion at expiry or of the absence of replicas/downstream copies. Do not delete or shorten retention as part of this inventory.

**Evidence limitation:** The API response was reviewed in-session but was not saved as a separate evidence file with a SHA-256 digest. For a formal audit trail, retain a timestamped metadata export in an access-controlled evidence location, calculate its SHA-256 digest, and record the custodian-approved evidence reference. Do not retain artifact download URLs in the general register.

## 4. Other service and copy-source checks

For every service, confirm whether it stores School MIS Pro data or only source code/configuration/operational metadata. Do not classify a service as a database backup without evidence.

| Check ID | Service / source | Questions to resolve | Evidence reference + SHA-256 | Result |
|---|---|---|---|---|
| S-01 | Render | Persistent disks, snapshots, database exports, service backups, logs or support copies; retention and deletion behavior | Pending | NOT STARTED |
| S-02 | Cloudflare | R2/object storage, logs, cached/exported data, account backups; distinguish edge cache from durable backup | Pending | NOT STARTED |
| S-03 | GitHub | Actions artifacts, release assets, repository-held exports/fixtures, issue attachments; distinguish source code from tenant data | Pending | NOT STARTED |
| S-04 | External storage/provider | Identify any configured object storage, backup vendor, or export destination; record region, retention and access | Pending | NOT STARTED |
| S-05 | Human-held copies | Obtain custodian attestations for administrator exports, spreadsheets, CSV/PDF reports, local downloads and support copies | Pending | NOT STARTED |
| S-06 | Other processors | Identify any service provider that receives or retains tenant/payment/audit/archive data | Pending | NOT STARTED |

## 5. Per-copy evidence record

Duplicate this section for every distinct copy, region, generation, replica, export destination, or human-held copy.

- **Copy ID:** Pending
- **Provider / account / project:** Pending
- **Resource identifier (non-secret):** Pending
- **Copy type:** Backup / snapshot / PITR / replica / export / archive / cache / human-held / other
- **Region and storage location:** Pending
- **Creation time / cadence:** Pending
- **Oldest and newest recovery points:** Pending / not applicable
- **Data and tenant scope:** Pending; state whether school data, payments, reversal ledger, audit events, actor mappings, school archives, or encryption metadata are included
- **Retention policy and expiry:** Pending
- **Deletion semantics and provider lag:** Pending
- **Encryption at rest / in transit:** Pending
- **Key hierarchy and dependencies (identifiers only):** Pending
- **Principals with read / restore / export / delete / key-management access:** Pending
- **Replicas, exports, downstream and support copies:** Pending
- **Evidence source and capture time (UTC):** Pending
- **Evidence filename/reference:** Pending
- **SHA-256 digest:** Pending
- **Verifier and company role:** Pending
- **Independent reviewer and outcome:** Pending
- **Exceptions / unknowns:** Pending
- **Verification status:** NOT VERIFIED

## 6. Required provider questions

Where the console does not expose a required fact, request written confirmation from the provider through its official support channel. Ask:

1. What backup, snapshot, PITR, replica, export, or support-copy types are retained for this project?
2. In which regions and accounts are each copy and replica stored?
3. What are the creation cadence, recovery-point range, and retention periods?
4. What happens after a project, branch, snapshot, or backup is deleted or expires? Include soft-delete, delayed physical deletion, immutable retention, and replica lag.
5. Which provider personnel or service roles can access, restore, export, or delete copies?
6. What encryption and key-management model applies, and what retained copies or key dependencies may survive deletion?
7. Are any support, abuse-monitoring, disaster-recovery, or legal-preservation copies retained outside customer-visible controls?
8. What evidence can the provider supply for completed expiry or deletion, without disclosing other customers' data?

Record the provider ticket/reference, date, respondent role, exact question scope, response evidence reference, and unresolved limitations. A support response does not replace console evidence where console evidence is available.

## 7. Review and disposition

| Review stage | Responsible party | Status |
|---|---|---|
| Evidence collection | Almark Tech Solutions — technical verifier | NOT STARTED |
| Technical completeness review | Almark Tech Solutions — technical verifier | NOT STARTED |
| Register update | Alexander Thuranira Zachary — interim register custodian | NOT STARTED |
| Independent compliance review | Separate reviewer / qualified counsel, when appointed | NOT DESIGNATED |
| Legal-hold reconciliation | Interim custodian; qualified advice where required | UNKNOWN — NOT ATTESTED |

The inventory cannot be marked complete while any known provider, account, region, replica, export, human-held copy, or provider-retained copy remains unexamined or unexplained. Legal-hold status remains separate and must not be inferred from backup evidence.

**This worksheet does not authorise** backup disposal, archive sanitisation, key destruction, data restoration, production queries, retention changes, or any destructive operation. Those require a separate approved design, tested execution plan, and explicit authorisation.
