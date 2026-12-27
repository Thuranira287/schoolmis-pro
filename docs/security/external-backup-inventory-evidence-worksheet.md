# External Backup Inventory — Evidence Capture Worksheet

**System:** School MIS Pro  
**Register:** [External Backup-Copy Register](./external-backup-copy-register.md)  
**Technical verifier:** Almark Tech Solutions  
**Current authorised technical representative:** Alexander Thuranira Zachary  
**Status:** PARTIALLY STARTED — GitHub artifact metadata and one representative Lighthouse artifact inspected; Neon, Render, Cloudflare and other copy sources remain unverified.  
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
**Scope:** Repository artifact metadata; no artifact deletion, expiry change, or retention change.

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
| Access principals / region / encryption / deletion lag | NOT ESTABLISHED by the listing |

**Interpretation:** The listing establishes that GitHub-hosted CI artifact objects existed at inspection time. It does not establish that they are database backups or contain production/tenant data. Content review is recorded separately below.

**Retention note:** The API's `expired` flag and `expires_at` fields are provider metadata, not proof of physical deletion at expiry or of the absence of replicas/downstream copies. Do not delete or shorten retention as part of this inventory.

## 3B. GitHub Lighthouse artifact content inspection (read-only)

**Inspection date/time:** 2026-12-27  

**Sample A:** Artifact `17961260382`; workflow run `52071597090`; branch/commit `feature/anonymised-fee-ledger-design` / `48d5e32ce96307952cfba8976ebd7205e8ca0a71`; created `2026-12-27 06:55:09Z`; expires `2027-01-10 06:55:08Z`; reported size `2,504,351` bytes. GitHub SHA-256 and downloaded ZIP SHA-256 both equal `a35734c390612c79c4cd53249343cce3b7e5fbcefa6da4f4fae6fbe9fa4f53f8`.

**Sample B:** Artifact `17961137050`; workflow run `52072138168`; branch/commit `feature/school-data-deletion-workflow` / `826c58e44369361689385a79ef040e7cc5ccb883`; created `2026-12-27 07:01:02Z`; expires `2027-01-10 07:01:00Z`; reported size `2,504,038` bytes. GitHub SHA-256 and downloaded ZIP SHA-256 both equal `14d28710ed8a389cbfc793e165ec82ece9299c3ecf9ff3cd267cbecb3330c9a0`.

**Archive inventory (both samples):** Seven files in each ZIP:
- Three Lighthouse HTML reports.
- Three Lighthouse JSON reports.
- One `manifest.json` with tested URL, report paths and category summaries.

**Report scope and content (both samples):**
- All three JSON reports identify the tested URL as `http://localhost:4173/schools/`.
- Each report contains 155 Lighthouse audits across Performance, Accessibility, Best Practices and SEO.
- JSON also contains browser/environment metadata, timing/configuration, entity metadata and full-page screenshot data.
- The inspected screenshot is the School MIS Pro public `/schools/` landing page from a local test server. It shows marketing/product information and feature descriptions; visual inspection did not reveal learner records, staff records or live school data.
- The HTML files are complete Lighthouse report presentations, not performance scores alone.

**Cross-sample comparison:** Both artifacts, from two distinct PR branches, contain three HTML reports, three JSON reports and a manifest. All six JSON reports target the same local `/schools/` URL, include 155 audits across the same four categories, and include full-page screenshot data. The screenshot payload SHA-256 prefix is identical (`5c96fecd94f41cd0`) across all six reports.

**Classification:** CONFIRMED — these inspected files contain website report material and a full-page screenshot in addition to performance metrics. The screenshots depict the public marketing page, not an authenticated school workspace or learner/staff records. This is a two-artifact sample, not proof that every artifact among the 151 is byte-identical or has the same data scope.

**Evidence limitation:** Two representative artifacts from distinct PR branches were downloaded and inspected. The ZIPs were held in the working session for inspection; they have not been placed in the organisation's designated evidence repository. Preserve the digests and inspection notes in the approved evidence location if required. No artifact was deleted or modified.

**Workflow configuration checked:** `.github/workflows/seo-lighthouse.yml` runs the public SEO/AEO regression test and three mobile Lighthouse runs, then uploads only `lighthouse-reports/` as `school-mis-pro-lighthouse-reports` with `retention-days: 14`. `.lighthouserc.json` targets only `http://localhost:4173/schools/`, uses three runs, and writes filesystem reports to `./lighthouse-reports`. This supports the report-only purpose of this workflow's artifact, but does not establish the content of every historical artifact or any unrelated repository-held exports.

**Current GitHub finding:** Metadata for 151 artifacts observed; two representative artifacts from distinct PR branches and the corresponding workflow/report configuration verified. Classify this workflow's Lighthouse artifact scope as **PARTIALLY VERIFIED — REPORTS + SCREENSHOTS**. Other GitHub copy sources and historical artifacts remain to be checked. Do not infer that these artifacts contain database backups.

## 4. Other service and copy-source checks

For every service, confirm whether it stores School MIS Pro data or only source code/configuration/operational metadata. Do not classify a service as a database backup without evidence.

| Check ID | Service / source | Questions to resolve | Evidence reference + SHA-256 | Result |
|---|---|---|---|---|
| S-01 | Render | Persistent disks, snapshots, database exports, service backups, logs or support copies; retention and deletion behavior | Pending | NOT STARTED |
| S-02 | Cloudflare | R2/object storage, logs, cached/exported data, account backups; distinguish edge cache from durable backup | Pending | NOT STARTED |
| S-03 | GitHub | Actions artifacts, release assets, repository-held exports/fixtures, issue attachments; distinguish source code from tenant data | Artifacts 17961260382 and 17961137050; SHA-256 digests recorded in §3B (working-session copies; not yet in evidence repository); workflow `.github/workflows/seo-lighthouse.yml`; config `.lighthouserc.json` | PARTIALLY VERIFIED — Lighthouse workflow uploads three-run HTML/JSON reports with screenshots; other GitHub copy sources and historical artifacts remain unverified |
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
