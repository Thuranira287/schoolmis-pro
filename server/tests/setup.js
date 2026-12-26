import assert from 'node:assert/strict';
import { withSuperAdminContext } from '../src/db.js';
import { seedIntegrationFixtures } from './fixtures.js';

export async function resetTestEnvironment() {
  assert.equal(
    process.env.NODE_ENV,
    'test',
    'Test environment must set NODE_ENV=test'
  );

  assert.ok(
    process.env.TEST_DATABASE_URL,
    'TEST_DATABASE_URL is required'
  );

  const configuredUrl = new URL(process.env.TEST_DATABASE_URL);
  const expectedDatabase = configuredUrl.pathname.replace(/^\\/+/, '');

  assert.match(
    expectedDatabase,
    /(^|[_-])test([_-]|$)/i,
    'Refusing to run tests against a database without a test identifier'
  );

  const { rows } = await withSuperAdminContext((client) =>
    client.query(`
      SELECT
        current_database() AS database,
        current_user AS role,
        (SELECT rolsuper
         FROM pg_roles
         WHERE rolname = current_user) AS is_superuser,
        (SELECT rolbypassrls
         FROM pg_roles
         WHERE rolname = current_user) AS bypasses_rls
    `)
  );

  assert.equal(rows.length, 1);

  const database = rows[0];

  assert.equal(
    database.database,
    expectedDatabase,
    'Connected database does not match TEST_DATABASE_URL'
  );

  assert.equal(
    database.is_superuser,
    false,
    'Tests must not run using a PostgreSQL superuser'
  );

  assert.equal(
    database.bypasses_rls,
    false,
    'Test role must not bypass row-level security'
  );

  await seedIntegrationFixtures();
  return database;
}
