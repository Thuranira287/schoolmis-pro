# School MIS Pro — Cloud/SaaS Backend (optional)

This is an **optional** PostgreSQL + Express API. School MIS Pro's core
product is offline-first: every feature (students, marks, attendance,
payments, reports) works fully via IndexedDB with zero server (see
`www/core/db.js`). This backend exists for two things only:

1. **Cloud sync** — a school that wants a cloud backup/multi-device sync
   can point `www/sync/postgres-sync.js` at this API instead of (or
   alongside) the optional Firebase path.
2. **The SaaS layer** — super_admin onboarding and managing many schools'
   subscriptions (plan, trial/active/suspended status) from one place,
   which isn't really meaningful for a single offline install.

## Why PostgreSQL Row-Level Security, not just application checks

Every tenant-scoped table (`students`, `teachers`, `marks`, `attendance`,
`teacher_attendance`, `payments`, `users`, `audit_logs`, `school_settings`,
and `schools` itself) has RLS policies (see `db/schema.sql`) keyed on two
session variables set per-request from the JWT: `app.current_school_id`
and `app.is_super_admin`. This means a school genuinely cannot see another
school's data even if there were a bug in the Express route code — the
database itself refuses at the query planner level. `FORCE ROW LEVEL
SECURITY` closes the one gap Postgres has by default (table owners bypass
RLS unless forced not to).

This was verified with real queries during development, not just written
on faith — see the RLS test scenarios in `tests/rls.test.js`:
cross-school SELECT returns zero rows, cross-school INSERT is rejected
outright, and super_admin sees everything.

## Shared logic with the client (not duplicated by hand)

`src/middleware/rbac.js`, `src/routes/students.js`, and
`src/routes/marks.js` import directly from `www/core/permissions-matrix.js`,
`www/core/curriculum.js`, and `www/core/grading.js` — all three are pure
data/logic with zero DOM dependency, so importing them here removes the
drift risk of hand-duplicating the RBAC matrix, KICD subject lists, and
KNEC grade boundaries across two independently-enforced trust boundaries.
This is why the Dockerfile builds from the repo root rather than just
`server/` — it needs `www/core/` in its build context.

## Setup

### Option A: Docker Compose (fastest way to try it locally)

```
docker compose -f server/docker-compose.yml up
```

Spins up PostgreSQL + the API together, schema applied automatically on
first boot. Uses placeholder credentials — fine for trying it out, not
for real deployment (see the compose file's own comment).

### Option B: manual setup

```
cd server
npm install
cp .env.example .env     # fill in DATABASE_URL and a real JWT_SECRET
createdb school_mis_pro  # or use an existing Postgres instance
npm run migrate           # applies db/schema.sql
npm start                 # listens on PORT (default 4000)
```

## Production middleware

`src/index.js` wires in, in order: `helmet` (security headers), CORS
(locked to `ALLOWED_ORIGIN` — set this to your real domain in
production, not `*`), request body size limit, `morgan` request logging
(silenced when `NODE_ENV=test`), a general IP-based rate limiter (300
req/15min), a tighter one on `/auth/*` (30 req/15min — complements, not
replaces, the email-based lockout in `utils/rateLimiter.js`), and a
graceful-shutdown handler that drains in-flight requests and closes the
Postgres pool cleanly on `SIGTERM`/`SIGINT`.

## First account (same bootstrap pattern as the client)

```
curl -X POST http://localhost:4000/auth/bootstrap \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"ChangeMe123","name":"Your Name"}'
```

Only works once — refuses if any account already exists, same guarantee
as `core/auth.js`'s `bootstrapFirstSuperAdmin()`.

## Running tests

```
npm test
```

Requires a running PostgreSQL the test suite can migrate against — set
`DATABASE_URL` in `.env` to a **test** database (never point tests at
production data; the suite creates and deletes real rows).

## API shape

All routes except `/auth/bootstrap` and `/auth/login` require
`Authorization: Bearer <token>` from a successful login. Routes mirror
the client's module structure: `/students`, `/teachers`, `/marks`,
`/attendance` (+ `/attendance/clock-in`, `/attendance/clock-out` for
staff), `/payments`, `/settings`, `/audit-logs`, `/schools` (SaaS tenant
management), `/users`, and `/sync/push/:store` + `/sync/pull/:store` for
the bulk conflict-resolved sync the client's `sync-engine.js` equivalent
(`www/sync/postgres-sync.js`) talks to.

## SaaS subscriptions and M-Pesa verification

Apply database updates with `npm run migrate` from `server/`. The migration runner applies the baseline schema on a new database and then numbered migrations. Newly created schools start a 14-day trial. Basic and Premium prices are stored in `subscription_plan_prices` and can be changed by a Super Admin from Settings. Prices intentionally start unconfigured (no arbitrary KSh price is assumed); set both prices before schools can submit a paid-plan request.

School Admins/Principals submit the M-Pesa transaction code and select a plan. The server derives the school from the authenticated JWT, derives the amount from the server-side plan price, encrypts the reference at rest, and stores a SHA-256 uniqueness hash. A transaction code can therefore only be submitted once across all schools. A Super Admin can approve or reject a pending request; manual approval requires the exact configured amount and a written verification note. Approval extends the school's expiry by one calendar month and is idempotent.

### Optional automatic Daraja verification

Set the `DARAJA_*` values in the server environment only. Generate the callback token with `openssl rand -hex 32`. Never put Daraja consumer keys, initiator credentials, or `DARAJA_SECURITY_CREDENTIAL` in the browser, desktop package, or source control. Use the Safaricom sandbox first. `DARAJA_SECURITY_CREDENTIAL` must be the Safaricom certificate-encrypted initiator credential, not the plaintext password. Set `PUBLIC_API_URL` to the public HTTPS origin and generate a long random `DARAJA_CALLBACK_TOKEN` (at least 32 random bytes).

When configured, the server submits a Daraja TransactionStatus query for the submitted receipt. A callback is accepted only on the secret callback URL, and the result code, receipt number, and amount must match the payment record before automatic activation. Daraja callbacks do not carry a general-purpose cryptographic signature; the random callback path is a capability secret, not a Safaricom digital signature. The server also initiates the transaction-status query itself and does not trust a browser-supplied callback or amount. If Daraja does not return both the receipt and amount, or the callback times out/mismatches, the request remains in manual review. Configure Safaricom's required result/timeout callback reachability and validate the exact ResultParameter keys in your Daraja environment before enabling production auto-approval. Manual Super Admin review remains available as fallback.

Subscription audit events are stored separately in `subscription_audit_events`; database triggers reject UPDATE, DELETE, and TRUNCATE so this event trail is append-only for the application role. School payment rows are protected by PostgreSQL RLS. New schools receive a 14-day trial. Existing trial tenants without a recorded end date receive 14 days from migration; existing paid tenants without an expiry receive a one-time 14-day migration grace period. Expired tenants can still authenticate into a billing-only token scope to renew, but all non-subscription API routes return HTTP 402 until renewed. After a Super Admin approves a renewal, the school admin should reconnect/sign in to cloud again to receive a full-access token.


## Electron packaging

Set the root package entry point to `electron/main.js` (already configured). Build on the target operating system: `npm run electron:build:win` on Windows for the NSIS installer, or `npm run electron:build:linux` on Linux for DEB and AppImage. `npm run electron:build` invokes the host platform default. The GitHub Actions workflow builds Windows and Linux artifacts on separate runners.

## Subscription access enforcement and dashboards

All authenticated tenant API requests pass through `applyTenant`, which reads the tenant's current subscription state directly from PostgreSQL before allowing access. The JWT `billingOnly` claim is informational only and is never treated as an authorization decision. Expired, suspended, missing-expiry, or invalid-plan tenants are denied cloud data routes. Only an explicit allowlist of subscription billing endpoints and the authenticated user's password-change endpoint remains available for renewal. Super Admin requests bypass tenant subscription gating by role, while RLS context remains explicitly platform-wide.

`GET /subscriptions/dashboard` provides platform-wide subscription payment totals, verified revenue, plan breakdown and recent subscription transactions to Super Admin. School Admin and Principal receive only their own school's plan, status, expiry and payment history. This is separate from ordinary learner fee collection reporting.

Daraja result callbacks must match both server-issued conversation identifiers before amount and receipt verification can be considered. If either identifier is missing or mismatched, the payment is sent to manual review. Callback success alone never activates a subscription.


## Required production encryption secret

Set `DATA_ENCRYPTION_KEY` to at least 32 cryptographically random bytes in the API host's secret manager before using payment or subscription-payment encryption. Keep it out of source control and the browser bundle. Existing legacy ciphertext can be read during migration; all new ciphertext uses the v2 HKDF-derived key. Back up this secret separately and securely: losing it makes v2 encrypted payment values unrecoverable. The migration `20261117_knec_global_unique_and_sync.sql` adds the globally unique KNEC assessment-number index; resolve any reported historical duplicates before retrying.
