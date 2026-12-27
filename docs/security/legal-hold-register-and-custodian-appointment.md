# Legal Hold Register and Custodian Appointment Record

**System:** School MIS Pro  
**Register status:** Interim custodian designated by project owner; formal appointment instrument and initial hold attestation pending  
**Last reviewed:** 2026-12-27

## 1. Purpose and authority

This register records preservation instructions that may suspend ordinary deletion, anonymisation, archive-disposition, or retention-expiry activity for specified information. It is the authoritative operational index for legal, regulatory, contractual, litigation, investigation, and other formally authorised preservation holds affecting School MIS Pro.

A blank register does **not** mean there are no legal holds. Until the interim custodian completes and signs the initial review, hold status is **UNKNOWN — NOT ATTESTED**.

The project owner has designated themselves to act as the **interim Legal/Compliance custodian for now**, effective 2026-12-27. This is an operational interim designation recorded at the owner's instruction; it is not represented as a board, employer, or other formal legal appointment. The owner's full legal name, confirmed organisational title, scope of delegated authority, and any required management ratification or appointment instrument remain to be recorded. The interim custodian must not release legal holds or make legal determinations beyond their actual authority; uncertain matters must be escalated to qualified counsel or the competent authority.

## 2. Legal/Compliance custodian appointment

| Appointment field | Required record |
|---|---|
| Designating authority | Project owner — self-designated interim arrangement, as instructed by owner |
| Interim custodian | Project owner (user) — acting for now; full legal name to be confirmed |
| Official role / department | Interim Legal/Compliance custodian; underlying organisational title to be confirmed |
| Work contact / escalation channel | PENDING — use official contact details; do not publish personal contact data |
| Interim designation effective date | 2026-12-27 |
| Delegated authority and limits | Limited to maintaining the register, coordinating preservation, and escalating matters; formal legal authority and release powers not established |
| Alternate / deputy custodian | PENDING |
| Formal appointment instrument / ratification | PENDING — obtain if required by the organisation's governance arrangements |
| Custodian acknowledgement | User instruction in conversation, 2026-12-27; formal acknowledgement record pending |
| Management approval / ratification | PENDING |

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

The interim custodian must complete and sign an initial review; this remains pending:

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

- 2026-12-27 — Project owner designated themselves as interim Legal/Compliance custodian for now. Full legal name, organisational title, formal authority/ratification, and initial legal-hold search/attestation remain pending.
