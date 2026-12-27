# Legal Hold Register and Custodian Appointment Record

**System:** School MIS Pro  
**Register status:** BLOCKED — Legal/Compliance custodian not yet appointed; hold status unknown  
**Last reviewed:** 2026-12-27

## 1. Purpose and authority

This register records preservation instructions that may suspend ordinary deletion, anonymisation, archive-disposition, or retention-expiry activity for specified information. It is the authoritative operational index for legal, regulatory, contractual, litigation, investigation, and other formally authorised preservation holds affecting School MIS Pro.

A blank register does **not** mean there are no legal holds. Until an authorised custodian completes and signs the initial review, hold status is **UNKNOWN — NOT ATTESTED**.

This document does not appoint a person by itself. The organisation's authorised management or governing authority must make and record the appointment below.

## 2. Legal/Compliance custodian appointment

| Appointment field | Required record |
|---|---|
| Appointing authority (name and title) | PENDING |
| Appointee full name | PENDING — must be supplied and accepted |
| Official role / department | Legal / Compliance — confirm actual role |
| Work contact / escalation channel | PENDING — use official contact details; do not publish personal contact data |
| Appointment effective date | PENDING |
| Delegated authority and limits | PENDING — define who can issue, vary, release, and approve holds |
| Alternate / deputy custodian | PENDING |
| Appointment instrument / resolution reference | PENDING |
| Appointee acknowledgement and date | PENDING |
| Management approval and date | PENDING |

### Minimum custodian responsibilities

The appointed custodian must:

- Receive and authenticate hold notices from an authorised legal, regulatory, court, law-enforcement, contractual, or internal authority.
- Determine and document the scope, systems, tenants, data subjects/record classes, date ranges, and relevant custodians affected, obtaining qualified legal advice where required.
- Issue preservation instructions to the technical owner and relevant data custodians; obtain written acknowledgements.
- Ensure ordinary deletion, anonymisation, archive disposal, key destruction, and expiry jobs do not affect held material.
- Maintain access restrictions, confidentiality, chain of custody, evidence integrity, and a record of every access or change.
- Review each hold at its required interval and record any variation, extension, or release authority.
- Authorise release only on authenticated written direction from the competent issuing authority or authorised legal decision-maker.
- Notify technical owners of release and obtain evidence that normal retention processing may safely resume.
- Keep this register restricted to authorised personnel and avoid placing unnecessary personal or privileged details in general engineering records.

The custodian does not independently determine legal validity beyond delegated authority and must escalate uncertain, conflicting, or cross-jurisdictional instructions to qualified counsel or the appointing authority.

## 3. Legal Hold Register

No hold has been confirmed or ruled out. The initial status is **UNKNOWN — INITIAL ATTESTATION REQUIRED**.

| Hold ID | Issuing authority / matter reference | Received / effective date | Scope: school/tenant, systems, records, date range | Preservation requirements | Affected copies / providers | Technical owner and acknowledgement | Review date | Release authority / conditions | Status | Restricted evidence reference |
|---|---|---|---|---|---|---|---|---|---|---|
| HOLD-001 | No entry yet — initial custodian review required | Unknown | Unknown | Preserve pending determination; do not infer absence of a hold | Primary DB, Neon recovery copies, external backups, school archives, exports, logs, CI artifacts — applicability to be determined | Pending | Pending | Written release by competent authority only | UNKNOWN — NOT ATTESTED | Pending restricted case file |

Create a distinct row for each matter/hold. If a hold applies to multiple schools or data classes, attach a restricted scope schedule and reference it here. Do not put privileged legal advice, sensitive allegations, unnecessary personal data, or unredacted legal notices in this general repository file.

## 4. Initial attestation and recurring review

The appointed custodian must complete and sign an initial review after appointment:

- Review all notices, requests, disputes, investigations, claims, and preservation instructions held by the organisation and relevant service providers.
- Confirm each active hold's scope, start date, issuing authority, required preservation, review date, and release conditions.
- Contact relevant record custodians and infrastructure owners to identify copies and ensure preservation instructions reach backups, replicas, exports, archives, logs, and third-party processors where applicable.
- Record any unknown or inaccessible source as a blocker and escalate it; do not record a “no holds” conclusion without a documented, appropriately scoped search and signed attestation.
- Set a review cadence and event-driven review triggers (new notice, scope change, expiry notice, litigation update, system migration, or proposed deletion).
- Keep evidence and case documents in an access-controlled legal repository; store only a non-sensitive reference and integrity digest here.

### Initial attestation

| Attestation | Required record |
|---|---|
| Search scope and repositories reviewed | PENDING |
| Search performed by / role | PENDING |
| Search date (UTC) | PENDING |
| Matters identified / restricted case references | PENDING |
| Sources unavailable or not searched | PENDING |
| Result | UNKNOWN — NOT ATTESTED |
| Custodian signature / acknowledgement | PENDING |
| Independent management / legal review | PENDING |

## 5. Interaction with retention and deletion controls

1. A legal hold overrides ordinary retention expiry, school deletion, fee-payment anonymisation, actor-mapping erasure, and archive disposition for the records within its documented scope.
2. A hold must be checked before any destructive or irreversible operation. If hold status cannot be established, the operation remains blocked.
3. A hold must cover all relevant copies and key dependencies, not only the live database. Preserve required encryption keys and access controls without exposing key material.
4. A school archive's one-year recovery deadline does not release a legal hold.
5. Releasing a hold does not itself authorise immediate deletion; the applicable retention policy, recovery window, approvals, and separately approved procedure still apply.
6. This register does not authorise any production mutation, purge, archive disposal/sanitisation, mapping erasure, key destruction, or retention-policy change.

## 6. Change log

- 2026-12-27 — Initial register and appointment record created. No person has been appointed by this document. No initial legal-hold search or attestation has been completed.
