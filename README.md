# SchoolMIS Pro

**Offline-first School Management Information System** for Kenya’s Competency-Based Curriculum (CBC).

One shared `www/` application runs as:

| Platform | Stack |
|----------|--------|
| **Web / PWA** | Static hosting + service worker |
| **Desktop** | Electron |
| **Android** | Capacitor |

Built for schools that need reliable operations with intermittent connectivity, clear CBC workflows, and optional cloud multi-tenant SaaS.

---

## Product overview

SchoolMIS Pro supports day-to-day school operations aligned to CBC Grades 1–12, optional streams (e.g. East / West), senior-school pathways, and KNEC-oriented assessment practice.

**Core capabilities**

- Learner enrolment and profiles (admission & assessment numbers)
- Staff directory, class-teacher assignment (grade and optional stream)
- Marks entry with CBC achievement levels (EE / ME / AE / BE)
- Student and staff attendance (including geofenced clock-in where configured)
- Fees and payment records
- Report cards and class summaries (A4 PDF), batch CSV for class marks
- SBA tools and analytics
- Role-based access for school and platform staff
- Student portal (self-service claim, My Progress, own report card)
- Optional cloud sync, subscriptions, and super-admin platform controls

**Design principles**

- **Offline-first** — IndexedDB is the system of record on device; the app remains usable without the API
- **CBC-native** — grade, stream, pathway, and electives modelled for Kenyan practice
- **Least privilege** — RBAC enforced in modules, not only in the UI
- **Single codebase** — web, desktop, and Android share the same `www/` tree

---

## Documentation

| Document | Contents |
|----------|----------|
| [SETUP.md](SETUP.md) | Install, environment, first run |
| [ROLES.md](ROLES.md) | Roles and permission matrix |
| [CBC-GRADING.md](CBC-GRADING.md) | Grading scale and report rules |
| [API.md](API.md) | IndexedDB schema and data model |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Web, Electron, Android, and API deploy |
| [server/README.md](server/README.md) | Optional PostgreSQL SaaS backend |

---

## Quick start (web)

```bash
# From the project root — serve the www app (example)
npx serve www -p 3000
```

Open `http://localhost:3000`, then:

1. **Register School** (self-service trial) or sign in as an existing admin  
2. Create staff users and enrol learners
3. Assign class teachers (grade; stream optional for single-stream schools)
4. Enter marks and attendance; generate reports from **Reports**

**Student access:** login screen → **Student portal** (verify name + admission/KNEC + school name, then set email/password). No school access key is required for students.

---

## Architecture (summary)

```text
www/                     Client (PWA / Electron / Capacitor)
  core/                  Auth, RBAC, DB, curriculum, licence
  modules/               Domain logic (students, marks, reports, …)
  ui/                    Shell, pages, charts, icons
  sync/                  Optional cloud client

server/                  Optional Express + PostgreSQL API
  Tenant isolation       JWT + RLS policies
  Subscriptions          Plans, trials, payment review
  Avatars                Cloudinary (optional)
```

- **Local mode:** full MIS on IndexedDB; signed offline licence where used
- **Cloud mode:** same UI against Neon/PostgreSQL; subscription and tenant checks on the API  

Dedicated per-school databases are **not** required for standard multi-tenant deployments.

---

## Roles (summary)

| Role | Typical access |
|------|----------------|
| **Super admin** | Platform, schools, subscriptions, global users |
| **Admin** | Full school operations and settings |
| **Principal / Deputy** | School operations, attendance, marks (subject-scoped when profiled as teachers) |
| **Teacher** | Assigned subjects; class teachers also attendance for their grade/stream |
| **Accountant** | Fees and payments |
| **Student** | Own progress and report card only |

Full matrix: [ROLES.md](ROLES.md).

---

## UI and offline assets

- **Icons:** inline SVG (`www/ui/icons.js`) — no emoji, no icon CDN
- **Charts:** Chart.js via `www/ui/charts.js` (script listed in `index.html`; precached by the service worker after first online load)
- **PDFs:** jsPDF (+ autotable) for report cards and summaries
- **Status bar:** online/offline indicator and optional manual sync

After the first successful online load, charts and PDF libraries remain available offline when the service worker has precached them.

---

## Optional SaaS backend

The `server/` package is **optional**. Without it, schools run fully offline/local.

With PostgreSQL configured it adds:

- Central authentication (JWT) alongside local auth
- Multi-school tenancy and subscription enforcement
- Payment reference review (e.g. M-Pesa) for plan upgrades
- Optional profile image storage (Cloudinary)

Configure `DATABASE_URL`, `PUBLIC_API_URL`, and secrets via `server/.env`. See `server/README.md` and [DEPLOYMENT.md](DEPLOYMENT.md).

---

## Legal & company

In-app pages under `www/legal/` (Privacy, Terms, About, Contact) are linked from the login footer and offline-capable via the service worker.

Source drafts live in `docs/legal/`. They are branded for **Almark Tech Solutions** ([almarktechsolutions.co.ke](https://almarktechsolutions.co.ke)).

Before production launch:

1. Replace all `[BRACKETED PLACEHOLDERS]` in both `docs/legal/` and `www/legal/` (contacts, address, registration, pricing/trial wording, last-updated dates)
2. Have **Terms of Service** and **Privacy Policy** reviewed by qualified counsel — especially for processing of minors’ data and fee records
3. Confirm data-retention and breach-notification wording matches your actual operations

These documents are a product-aligned starting point, not a substitute for legal advice.

---

## Production checklist

- [ ] Fill legal placeholders and complete legal review
- [ ] Set strong secrets (`JWT`, session, Cloudinary if used)
- [ ] Configure `PUBLIC_API_URL` / runtime config for cloud deployments
- [ ] Run database migrations for the API (including avatar and subscription tables)
- [ ] Verify Chart.js and jsPDF load (CDN or self-hosted) on target networks
- [ ] Test offline path: enrol, marks, attendance, report preview without API
- [ ] Test student portal claim and restricted Reports / My Progress
- [ ] Test principal/deputy attendance and subject-scoped marks
- [ ] Confirm HTTPS on all public endpoints

---

## Support

**Almark Tech Solutions**
[https://almarktechsolutions.co.ke](https://almarktechsolutions.co.ke)

For deployment or licensing enquiries, use the contact details published on the in-app Contact page once placeholders are replaced.

---

## Licence

Proprietary — © Almark Tech Solutions. All rights reserved unless a separate licence agreement states otherwise.
