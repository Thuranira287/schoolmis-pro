import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const read = path => readFileSync(join(here, path), 'utf8');

const runner = read('../src/migrate-production.js');
const aclMigration = read('../db/migrations/20261219_reservation_acl_hardening.sql');
const reservationMigration = read('../db/migrations/20261216_admission_number_reservations.sql');

test('production migration rejects global application-role table/function defaults', () => {
  assert.match(runner, /async function assertNoGlobalApplicationDefaults/);
  assert.match(runner, /d\.defaclnamespace = 0/);
  assert.ok(runner.includes('await assertNoGlobalApplicationDefaults(client)'));
  assert.match(aclMigration, /Global defaults are additive/);
  assert.match(aclMigration, /d\.defaclnamespace = 0/);
});

test('production migration verifies application table and sequence privileges', () => {
  assert.match(runner, /has_table_privilege\(\$1, c\.oid, 'SELECT'\)/);
  assert.match(runner, /has_table_privilege\(\$1, c\.oid, 'DELETE'\)/);
  assert.match(runner, /has_sequence_privilege\(\$1, c\.oid, 'USAGE'\)/);
  assert.match(runner, /has_sequence_privilege\(\$1, c\.oid, 'SELECT'\)/);
});

test('production migration protects reservation objects and migration history', () => {
  assert.match(runner, /can_access_reservation_registry/);
  assert.match(runner, /can_execute_reservation_function/);
  assert.match(runner, /can_access_migration_history/);
  assert.match(aclMigration, /REVOKE ALL PRIVILEGES ON TABLE/);
  assert.match(aclMigration, /REVOKE ALL PRIVILEGES ON FUNCTION/);
});

test('production and local migration connection settings remain isolated', () => {
  assert.match(runner, /PRODUCTION_MIGRATION_DATABASE_URL/);
  assert.doesNotMatch(runner, /process\.env\.DATABASE_URL/);
  const localRunner = read('../src/migrate.js');
  assert.match(localRunner, /MIGRATION_DATABASE_URL/);
  assert.match(localRunner, /127\.0\.0\.1/);
});

test('admission reservation migration retains forced tenant RLS and scoped policies', () => {
  assert.match(reservationMigration, /ALTER TABLE admission_number_reservations ENABLE ROW LEVEL SECURITY/);
  assert.match(reservationMigration, /ALTER TABLE admission_number_reservations FORCE ROW LEVEL SECURITY/);
  assert.match(reservationMigration, /CREATE POLICY admission_number_reservations_tenant_isolation/);
  assert.match(reservationMigration, /current_setting\('app\.current_school_id'/);
});

test('baseline defines audit_logs.user_id before its index and upgrade stays idempotent', () => {
  const schema = read('../db/schema.sql');
  const auditMigration = read('../db/migrations/20261224_audit_logs_user_id.sql');
  assert.ok(schema.includes('  user_id     UUID REFERENCES users(id) ON DELETE SET NULL,'));
  assert.ok(schema.includes('CREATE INDEX idx_audit_logs_user ON audit_logs(user_id);'));
  assert.match(auditMigration, /ADD COLUMN IF NOT EXISTS user_id UUID/);
  assert.match(auditMigration, /CREATE INDEX IF NOT EXISTS idx_audit_logs_user/);
});

test('backup-reader table-only defaults are not mistaken for the application role', () => {
  assert.ok(runner.includes("HAVING bool_or(d.defaclobjtype = 'r')") && runner.includes("AND bool_or(d.defaclobjtype = 'f')"));
  assert.match(aclMigration, /backup role.*table-only SELECT/s);
  assert.match(runner, /expected application role on public tables and functions using the approved internal migration procedure/);
});

test('sync conflict queue grants only SELECT, INSERT and UPDATE after ACL hardening', () => {
  const conflictMigration = read('../db/migrations/20261228_sync_conflict_review.sql');
  const followupMigration = read('../db/migrations/20261229_sync_conflicts_app_grants.sql');
  assert.ok(runner.includes("table: 'sync_conflicts'"));
  assert.ok(runner.includes("{ table: 'sync_conflicts', select: true, insert: true, update: true, delete: false }"));
  for (const migration of [conflictMigration, followupMigration]) {
    assert.ok(migration.includes('GRANT SELECT, INSERT, UPDATE ON public.sync_conflicts TO schoolmis_app'));
    assert.ok(!migration.includes('GRANT SELECT, INSERT, UPDATE, DELETE ON public.sync_conflicts TO schoolmis_app'));
  }
});


test('new feature tables receive only their explicitly required application privileges', () => {
  const grants = read('../db/migrations/20270101_application_table_privileges.sql');
  const expectations = [
    ['student_activation_codes', 'SELECT, INSERT, UPDATE'],
    ['school_deletion_requests', 'SELECT, INSERT, UPDATE'],
    ['platform_notifications', 'SELECT, INSERT, UPDATE'],
    ['school_deletion_audit', 'INSERT'],
    ['school_deletion_archives', 'SELECT, INSERT, UPDATE'],
    ['payment_reversals', 'SELECT, INSERT'],
    ['payment_reversal_actor_identity', 'SELECT, INSERT, DELETE']
  ];

  for (const [table, privileges] of expectations) {
    assert.ok(
      grants.includes(`GRANT ${privileges} ON public.${table} TO %I`),
      `expected narrow grant for ${table}`
    );
  }

  assert.ok(runner.includes('restrictedTablePrivileges'));
  assert.match(runner, /Required application table public\.\$\{expected\.table\} is missing/);
  assert.match(runner, /unexpected privileges on public\.\$\{expected\.table\}/);
  assert.ok(grants.includes('GRANT SELECT, INSERT, DELETE ON public.payment_reversal_actor_identity TO %I'));
  assert.doesNotMatch(grants, /GRANT .*DELETE.*public\.payment_reversals/);
  assert.doesNotMatch(grants, /GRANT .*DELETE.*public\.school_deletion_archives/);
  assert.doesNotMatch(grants, /GRANT .*DELETE.*public\.school_deletion_audit/);
  assert.doesNotMatch(grants, /GRANT .*\bALL\b/);
});


test('CI bootstrap reapplies and verifies restricted production-style application ACLs', () => {
  const bootstrap = read('../tests/ci-bootstrap.js');
  assert.match(bootstrap, /20270101_application_table_privileges\.sql/);
  assert.match(bootstrap, /restrictedAclExpectations/);
  assert.match(bootstrap, /can_truncate/);
  assert.match(bootstrap, /can_references/);
  assert.match(bootstrap, /can_trigger/);
});


test('archive restore does not require UPDATE privileges on immutable payment ledgers', () => {
  const archiveService = read('../src/services/schoolArchive.js');
  assert.match(archiveService, /\['payment_reversals', 'payment_reversal_actor_identity'\]/);
  assert.match(archiveService, /Immutable ledgers intentionally do not grant UPDATE/);
  assert.match(archiveService, /WHERE \$\{identityWhere\}\$\{lockClause\}/);
});
