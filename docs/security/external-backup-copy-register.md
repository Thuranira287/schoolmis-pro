# External Backup-Copy Register

**System:** School MIS Pro  
**Register owner:** Alexander Thuranira Zachary — Founder, Almark Tech Solutions; acting as interim Legal/Compliance Custodian  
**Technical verifier:** **Almark Tech Solutions — appointed developer company and Platform/Infrastructure Technical Verifier**  
**Technical verification lead:** Alexander Thuranira Zachary, acting as the company's authorised owner/technical representative until another representative is assigned  
**Independent reviewer:** Not yet designated; independent review remains separate from the developer's technical verification  
**Status:** BLOCKED — partial GitHub CI artifact metadata inventory only; other sources remain unverified  
**Last reviewed:** 2026-12-27

## 1. Purpose, ownership, and control

This register records every backup, snapshot, replica, export, archive, or other copy of School MIS Pro data that exists outside the primary production database or application runtime. It is an evidence register, not proof that a backup exists. An entry must not be marked verified until its existence, scope, retention, access controls, deletion behavior, and evidence have been checked and recorded.

**Almark Tech Solutions is the designated developer company and technical-verification organisation for School MIS Pro.** In that capacity, the company is responsible for coordinating technical discovery and verifying infrastructure evidence across the application and its connected service providers. As the founder and sole owner, Alexander Thuranira Zachary is the company's current authorised technical representative unless and until another representative is formally assigned. The company designation does not imply that an inventory has already been performed.

The register owner, Alexander Thuranira Zachary, coordinates the register and legal-hold/retention escalation in the interim custodian role. Almark Tech Solutions performs the technical verification function in its developer capacity. Where the same person performs both functions, the record must disclose that overlap; it must not be described as independent review. An independent compliance reviewer or qualified counsel should be appointed when governance, legal risk, or assurance requirements call for one.

The technical verifier must record the actual person who performed each check, their company role, date/time, evidence source, and evidence digest. If a task requires access or authority not held by the company, it must remain blocked and be escalated to the relevant service owner or provider. Do not use privileged credentials where a read-only viewer or equivalent evidence source is sufficient.

Do not place credentials, API keys, encryption keys, raw database contents, personal data, or direct download links to backup objects in this register.

## 2. Inventory

No external database backup or full provider-copy inventory has been evidenced. The following discovery leads are not assertions that copies exist, except for the limited GitHub Actions artifact metadata observation recorded below.

| Copy ID | Provider / system | Copy type / location | Data and tenant scope | Created / cadence | Retention / expiry | Encryption and key dependency | Access principals | Replicas / exports / downstream copies | Deletion or expiry behavior | Evidence reference | Owner | Verification status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| BK-001 | Neon | Branch snapshots, point-in-time recovery, restore points, deleted/recoverable branches | Unknown — must establish | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending Console Viewer evidence | Almark Tech Solutions — technical verifier | NOT INVENTORIED |
| BK-002 | Neon | Scheduled backups / provider-managed snapshots, if enabled | Unknown — must establish | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending Console Viewer evidence | Almark Tech Solutions — technical verifier | NOT INVENTORIED |
| BK-003 | External backup provider or object storage | Off-site database backups, if any | Unknown — provider/location not yet identified | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending system-owner evidence | Almark Tech Solutions — discovery lead; provider confirmation pending | NOT INVENTORIED |
| BK-004 | Render / application infrastructure | Persistent disk snapshots, service backups, or exports, if any | Unknown — must establish | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending infrastructure-owner evidence | Almark Tech Solutions — technical verifier | NOT INVENTORIED |
| BK-005 | Cloudflare / edge or deployment services | Logs, object storage, cached/exported data, if any | Unknown — must establish; do not assume application DB backups | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending service inventory | Almark Tech Solutions — technical verifier | NOT INVENTORIED |
| BK-006 | GitHub Actions | Workflow artifacts named `school-mis-pro-lighthouse-reports`; CI Lighthouse HTML/JSON reports and full-page screenshots in two inspected samples; not database backups in the inspected samples | Two sampled artifacts target local public `/schools/` landing page; screenshots show public marketing/product content. No learner/staff records or live school data visible in inspected screenshots. Other historical artifacts not fully inspected. | 151 artifacts listed across 8 branches; two samples from distinct PR branches created 2026-12-27 06:55:09Z and 07:01:02Z | All 151 reported unexpired at metadata inspection; expiry timestamps range 2027-01-09 07:41:22Z through 2027-01-10 07:01:00Z; workflow config sets 14-day retention | Artifact encryption/key details not established | Repository Actions artifact access controls not inspected | Downstream copies and provider deletion lag not inspected | GitHub metadata reports expiry; actual deletion/retention lag not independently verified | GitHub Actions artifacts API listing; two ZIPs downloaded and SHA-256 verified against GitHub digests; `.github/workflows/seo-lighthouse.yml` and `.lighthouserc.json` reviewed; see worksheet §§3A–3B | Almark Tech Solutions — technical verifier | PARTIALLY VERIFIED — LIGHTHOUSE REPORTS + SCREENSHOTS; OTHER GITHUB COPY SOURCES UNKNOWN |
| BK-007 | Human-held copies | Administrator downloads, spreadsheets, CSV/PDF exports, support copies, local copies | Unknown — custodians and endpoints not identified | Event-driven / unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending custodian attestations | Relevant record custodians; Almark Tech Solutions to coordinate technical evidence | NOT INVENTORIED |

Add a separate row for every independently retained copy, region, account, backup generation, replica, export destination, or downstream processor. Do not collapse copies with different retention or key dependencies into one row.

### GitHub Actions artifact observation — scope limitation

A read-only listing of the repository's GitHub Actions artifacts returned **151 artifact records**, all named `school-mis-pro-lighthouse-reports`, across **8 workflow branches**. Their combined reported size was **378,568,789 bytes** (approximately 361 MiB). All were marked `expired: false` at the time of inspection. The creation and expiry ranges are recorded in BK-006.

Two representative ZIPs from distinct PR branches were downloaded. Both contained three Lighthouse HTML reports, three JSON reports, and a manifest. All six JSON reports targeted `http://localhost:4173/schools/`, contained 155 audits across Performance, Accessibility, Best Practices and SEO, and included full-page screenshot data. The screenshot payload hash was identical across all six reports. Visual inspection showed the public `/schools/` marketing/product landing page, not an authenticated school workspace; no learner or staff records were visible. Both downloaded ZIP SHA-256 digests matched GitHub's artifact digests.

The workflow `.github/workflows/seo-lighthouse.yml` runs public SEO/AEO tests and three mobile Lighthouse runs, uploads only `lighthouse-reports/`, and specifies `retention-days: 14`. `.lighthouserc.json` targets only the local `/schools/` page and writes reports to that folder. This supports the report-only purpose of this workflow. It does **not** establish that all 151 artifacts have identical contents, or that no other GitHub-held copies exist. Do not classify the inspected artifacts as database backups. Artifact access principals, storage region, encryption/key hierarchy, deletion lag, and downstream copies remain unknown.

## 3. Required evidence for each copy

The technical verifier must capture, without exposing data contents:

1. Provider, project/account identifier, region, resource identifier, copy type, and whether it is a backup, replica, export, cache, or archive.
2. Data scope, including whether it contains tenant records, payment/reversal records, audit events, actor-identity mappings, school archives, or encryption metadata.
3. Creation schedule, oldest and newest available recovery points, retention policy, expiry timestamp, and any legal/operational retention override.
4. All locations and copies: primary, replicas, cross-region copies, exports, provider support copies where disclosed, and any downloaded copies.
5. Encryption at rest/in transit and the complete key hierarchy needed to decrypt. Record key identifiers and custodians only; never record key material.
6. Principals and roles with read, restore, export, delete, or key-management access; record least-privilege evidence.
7. Exact expiry/deletion semantics, including provider retention lag, soft-delete, recycle bin, immutable storage, backup rotation, and deletion from replicas.
8. Evidence capture timestamp (UTC), reviewer identity and company role, source screen/report, evidence file hash (SHA-256), and independent reviewer sign-off where available.

For Neon, use designated **Console Viewer** access and human-reviewed console evidence. Do not use a Neon API Editor key or any credential with write privileges for this inventory. A separate PostgreSQL read-only role may be used for database metadata checks only if it is SELECT-only, has no BYPASSRLS, and does not require changing existing RLS policies, tenant context, or security settings.

Almark Tech Solutions must not weaken existing RLS policies, tenant middleware/context, or database security settings to perform this inventory. If the available access cannot establish a fact safely, record the limitation and leave the relevant item unknown.

## 4. Verification and sign-off

| Review | Person / organisation | Date (UTC) | Evidence / digest | Outcome |
|---|---|---|---|---|
| Register ownership and inventory coordination | Alexander Thuranira Zachary — Founder, Almark Tech Solutions; Interim Legal/Compliance Custodian | Upon evidence collection | Pending | NOT STARTED |
| Technical verification | Almark Tech Solutions — developer company / Platform & Infrastructure Technical Verifier; performed by its authorised technical representative | 2026-12-27 for GitHub metadata and two Lighthouse artifact samples | Artifact IDs 17961260382 and 17961137050; SHA-256 digests recorded in worksheet §3B; workflow/config reviewed; working-session ZIPs not retained in formal evidence repository | PARTIAL — LIGHTHOUSE REPORT CONTENT VERIFIED IN TWO SAMPLES |
| Independent compliance review | Independent reviewer or qualified counsel, if required — not yet designated | Pending | Pending | NOT STARTED |

**Conflict/separation disclosure:** The founder currently owns the developer company and holds the interim register-custodian role. Technical verification by Almark Tech Solutions is an organisational technical control, but where the same individual performs the work it is not independent assurance. Independent review remains a separate control and must not be self-certified.

## 5. Closure criteria

The register remains **BLOCKED** until all known providers, accounts, regions, copies, exports, replicas, and human-held copies have been inventoried; every entry has evidence; retention and deletion behavior are understood; and Legal/Compliance has reviewed the result. Unknown or inaccessible sources remain explicit blockers, not assumed empty.

This register does not authorize backup deletion, archive sanitisation, cryptographic key destruction, restoration, production queries, provider API collection, or any change to retention settings. Any such action requires a separately approved, tested procedure and recorded authority.

## 6. Change log

- 2026-12-27 — Register owner recorded as Alexander Thuranira Zachary, Founder of Almark Tech Solutions, acting as interim Legal/Compliance Custodian.
- 2026-12-27 — Almark Tech Solutions designated as the developer company and organisational Platform/Infrastructure Technical Verifier. Alexander Thuranira Zachary recorded as its current authorised technical representative because he is the sole owner. This organisational assignment does not constitute independent assurance and does not represent a completed inventory.
- 2026-12-27 — GitHub Actions artifact metadata listed read-only: 151 Lighthouse report artifacts across 8 branches. Two artifacts from distinct PR branches were downloaded, SHA-256 verified against GitHub digests, and inspected; both contained Lighthouse HTML/JSON reports, full-page screenshots of the public `/schools/` landing page, and a manifest. Workflow and Lighthouse configuration confirmed three local mobile runs, `lighthouse-reports/` upload, and 14-day artifact retention. BK-006 updated to partially verified — reports and screenshots; other GitHub copy sources remain unknown.
- 2026-12-27 — Neon Console Viewer, Render, Cloudflare, external providers, human-held copies, legal-hold review, and independent review remain outstanding. No production database inspection or destructive action performed.
