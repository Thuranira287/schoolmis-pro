# External Backup-Copy Register

**System:** School MIS Pro  
**Register owner:** Alexander Thuranira Zachary — Founder, Almark Tech Solutions; acting as interim Legal/Compliance Custodian  
**Technical verifier:** **Almark Tech Solutions — appointed developer company and Platform/Infrastructure Technical Verifier**  
**Technical verification lead:** Alexander Thuranira Zachary, acting as the company's authorised owner/technical representative until another representative is assigned  
**Independent reviewer:** Not yet designated; independent review remains separate from the developer's technical verification  
**Status:** BLOCKED — inventory not yet evidenced  
**Last reviewed:** 2026-12-27

## 1. Purpose, ownership, and control

This register records every backup, snapshot, replica, export, archive, or other copy of School MIS Pro data that exists outside the primary production database or application runtime. It is an evidence register, not proof that a backup exists. An entry must not be marked verified until its existence, scope, retention, access controls, deletion behavior, and evidence have been checked and recorded.

**Almark Tech Solutions is the designated developer company and technical-verification organisation for School MIS Pro.** In that capacity, the company is responsible for coordinating technical discovery and verifying infrastructure evidence across the application and its connected service providers. As the founder and sole owner, Alexander Thuranira Zachary is the company's current authorised technical representative unless and until another representative is formally assigned. The company designation does not imply that an inventory has already been performed.

The register owner, Alexander Thuranira Zachary, coordinates the register and legal-hold/retention escalation in the interim custodian role. Almark Tech Solutions performs the technical verification function in its developer capacity. Where the same person performs both functions, the record must disclose that overlap; it must not be described as independent review. An independent compliance reviewer or qualified counsel should be appointed when governance, legal risk, or assurance requirements call for one.

The technical verifier must record the actual person who performed each check, their company role, date/time, evidence source, and evidence digest. If a task requires access or authority not held by the company, it must remain blocked and be escalated to the relevant service owner or provider. Do not use privileged credentials where a read-only viewer or equivalent evidence source is sufficient.

Do not place credentials, API keys, encryption keys, raw database contents, personal data, or direct download links to backup objects in this register.

## 2. Inventory

No external backup copy has yet been evidenced in this register. The following are discovery leads only, not assertions that copies exist.

| Copy ID | Provider / system | Copy type / location | Data and tenant scope | Created / cadence | Retention / expiry | Encryption and key dependency | Access principals | Replicas / exports / downstream copies | Deletion or expiry behavior | Evidence reference | Owner | Verification status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| BK-001 | Neon | Branch snapshots, point-in-time recovery, restore points, deleted/recoverable branches | Unknown — must establish | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending Console Viewer evidence | Almark Tech Solutions — technical verifier | NOT INVENTORIED |
| BK-002 | Neon | Scheduled backups / provider-managed snapshots, if enabled | Unknown — must establish | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending Console Viewer evidence | Almark Tech Solutions — technical verifier | NOT INVENTORIED |
| BK-003 | External backup provider or object storage | Off-site database backups, if any | Unknown — provider/location not yet identified | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending system-owner evidence | Almark Tech Solutions — discovery lead; provider confirmation pending | NOT INVENTORIED |
| BK-004 | Render / application infrastructure | Persistent disk snapshots, service backups, or exports, if any | Unknown — must establish | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending infrastructure-owner evidence | Almark Tech Solutions — technical verifier | NOT INVENTORIED |
| BK-005 | Cloudflare / edge or deployment services | Logs, object storage, cached/exported data, if any | Unknown — must establish; do not assume application DB backups | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending service inventory | Almark Tech Solutions — technical verifier | NOT INVENTORIED |
| BK-006 | GitHub / CI artifacts and repository | Workflow artifacts, fixtures, generated exports, repository-held data, if any | Unknown — inspect for data-bearing artifacts; source code is not a database backup | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending repository/artifact review | Almark Tech Solutions — technical verifier | NOT INVENTORIED |
| BK-007 | Human-held copies | Administrator downloads, spreadsheets, CSV/PDF exports, support copies, local copies | Unknown — custodians and endpoints not identified | Event-driven / unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending custodian attestations | Relevant record custodians; Almark Tech Solutions to coordinate technical evidence | NOT INVENTORIED |

Add a separate row for every independently retained copy, region, account, backup generation, replica, export destination, or downstream processor. Do not collapse copies with different retention or key dependencies into one row.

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
| Technical verification | Almark Tech Solutions — developer company / Platform & Infrastructure Technical Verifier; performed by its authorised technical representative | Pending | Pending | NOT STARTED |
| Independent compliance review | Independent reviewer or qualified counsel, if required — not yet designated | Pending | Pending | NOT STARTED |

**Conflict/separation disclosure:** The founder currently owns the developer company and holds the interim register-custodian role. Technical verification by Almark Tech Solutions is an organisational technical control, but where the same individual performs the work it is not independent assurance. Independent review remains a separate control and must not be self-certified.

## 5. Closure criteria

The register remains **BLOCKED** until all known providers, accounts, regions, copies, exports, replicas, and human-held copies have been inventoried; every entry has evidence; retention and deletion behavior are understood; and Legal/Compliance has reviewed the result. Unknown or inaccessible sources remain explicit blockers, not assumed empty.

This register does not authorize backup deletion, archive sanitisation, cryptographic key destruction, restoration, production queries, provider API collection, or any change to retention settings. Any such action requires a separately approved, tested procedure and recorded authority.

## 6. Change log

- 2026-12-27 — Register owner recorded as Alexander Thuranira Zachary, Founder of Almark Tech Solutions, acting as interim Legal/Compliance Custodian.
- 2026-12-27 — Almark Tech Solutions designated as the developer company and organisational Platform/Infrastructure Technical Verifier. Alexander Thuranira Zachary recorded as its current authorised technical representative because he is the sole owner. This organisational assignment does not constitute independent assurance and does not represent a completed inventory.
- 2026-12-27 — Technical inventory, independent review, and all copy verification remain NOT STARTED; no backup-copy inventory has been performed.
