# External Backup-Copy Register

**System:** School MIS Pro  
**Register owner:** Alexander Thuranira Zachary — Founder, Almark Tech Solutions; acting as interim Legal/Compliance Custodian  
**Technical verifier:** Platform/Infrastructure Administrator — not yet designated  
**Status:** BLOCKED — inventory not yet evidenced  
**Last reviewed:** 2026-12-27

## 1. Purpose and control

This register records every backup, snapshot, replica, export, archive, or other copy of School MIS Pro data that exists outside the primary production database or application runtime. It is an evidence register, not proof that a backup exists. An entry must not be marked verified until its existence, scope, retention, access controls, deletion behavior, and evidence have been independently checked.

The interim register owner is responsible for coordinating the inventory, tracking evidence, and escalating unresolved retention or legal-hold questions. The register owner is not the technical verifier. Technical verification must be completed by an appropriately authorised infrastructure/platform administrator, with independent compliance review where available.

Do not place credentials, API keys, encryption keys, raw database contents, personal data, or direct download links to backup objects in this register.

## 2. Inventory

No external backup copy has yet been evidenced in this register. The following are discovery leads only, not assertions that copies exist.

| Copy ID | Provider / system | Copy type / location | Data and tenant scope | Created / cadence | Retention / expiry | Encryption and key dependency | Access principals | Replicas / exports / downstream copies | Deletion or expiry behavior | Evidence reference | Owner | Verification status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| BK-001 | Neon | Branch snapshots, point-in-time recovery, restore points, deleted/recoverable branches | Unknown — must establish | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending Console Viewer evidence | Platform/Infrastructure Administrator — pending designation | NOT INVENTORIED |
| BK-002 | Neon | Scheduled backups / provider-managed snapshots, if enabled | Unknown — must establish | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending Console Viewer evidence | Platform/Infrastructure Administrator — pending designation | NOT INVENTORIED |
| BK-003 | External backup provider or object storage | Off-site database backups, if any | Unknown — provider/location not yet identified | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending system-owner evidence | System owner / technical verifier — pending identification | NOT INVENTORIED |
| BK-004 | Render / application infrastructure | Persistent disk snapshots, service backups, or exports, if any | Unknown — must establish | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending infrastructure-owner evidence | Platform/Infrastructure Administrator — pending designation | NOT INVENTORIED |
| BK-005 | Cloudflare / edge or deployment services | Logs, object storage, cached/exported data, if any | Unknown — must establish; do not assume application DB backups | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending service inventory | Platform/Infrastructure Administrator — pending designation | NOT INVENTORIED |
| BK-006 | GitHub / CI artifacts and repository | Workflow artifacts, fixtures, generated exports, repository-held data, if any | Unknown — inspect for data-bearing artifacts; source code is not a database backup | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending repository/artifact review | Repository / CI administrator — pending identification | NOT INVENTORIED |
| BK-007 | Human-held copies | Administrator downloads, spreadsheets, CSV/PDF exports, support copies, local copies | Unknown — custodians and endpoints not identified | Event-driven / unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Pending custodian attestations | Relevant record custodians — pending identification | NOT INVENTORIED |

Add a separate row for every independently retained copy, region, account, backup generation, replica, export destination, or downstream processor. Do not collapse copies with different retention or key dependencies into one row.

## 3. Required evidence for each copy

The reviewer must capture, without exposing data contents:

1. Provider, project/account identifier, region, resource identifier, copy type, and whether it is a backup, replica, export, cache, or archive.
2. Data scope, including whether it contains tenant records, payment/reversal records, audit events, actor-identity mappings, school archives, or encryption metadata.
3. Creation schedule, oldest and newest available recovery points, retention policy, expiry timestamp, and any legal/operational retention override.
4. All locations and copies: primary, replicas, cross-region copies, exports, provider support copies where disclosed, and any downloaded copies.
5. Encryption at rest/in transit and the complete key hierarchy needed to decrypt. Record key identifiers and custodians only; never record key material.
6. Principals and roles with read, restore, export, delete, or key-management access; record least-privilege evidence.
7. Exact expiry/deletion semantics, including provider retention lag, soft-delete, recycle bin, immutable storage, backup rotation, and deletion from replicas.
8. Evidence capture timestamp (UTC), reviewer identity, source screen/report, evidence file hash (SHA-256), and independent reviewer sign-off.

For Neon, use designated **Console Viewer** access and human-reviewed console evidence. Do not use a Neon API Editor key or any credential with write privileges for this inventory. A separate PostgreSQL read-only role may be used for database metadata checks only if it is SELECT-only, has no BYPASSRLS, and does not require changing existing RLS policies, tenant context, or security settings.

## 4. Verification and sign-off

| Review | Person / role | Date (UTC) | Evidence / digest | Outcome |
|---|---|---|---|---|
| Inventory coordination | Alexander Thuranira Zachary — Interim Legal/Compliance Custodian | Upon evidence collection | Pending | NOT STARTED |
| Technical verification | Platform/Infrastructure Administrator — not yet designated | Pending | Pending | NOT STARTED |
| Independent compliance review | Independent reviewer / qualified counsel, if required — not yet designated | Pending | Pending | NOT STARTED |

## 5. Closure criteria

The register remains **BLOCKED** until all known providers, accounts, regions, copies, exports, replicas, and human-held copies have been inventoried; every entry has evidence; retention and deletion behavior are understood; and Legal/Compliance has reviewed the result. Unknown or inaccessible sources remain explicit blockers, not assumed empty.

This register does not authorize backup deletion, archive sanitisation, cryptographic key destruction, restoration, production queries, provider API collection, or any change to retention settings. Any such action requires a separately approved, tested procedure and recorded authority.

## 6. Change log

- 2026-12-27 — Register owner recorded as Alexander Thuranira Zachary, Founder of Almark Tech Solutions, acting as interim Legal/Compliance Custodian. Technical verifier and independent reviewer remain unappointed. No backup-copy inventory has been performed; all entries remain NOT INVENTORIED.
