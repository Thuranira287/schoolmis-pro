
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const isTest = process.env.NODE_ENV === 'test';

function resolveDatabaseUrl() {
  if (!isTest) {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL environment variable is required.');
    }

    return process.env.DATABASE_URL;
  }

  // Never fall back to DATABASE_URL during tests.
  const testUrl = process.env.TEST_DATABASE_URL;

  if (!testUrl) {
    throw new Error(
      'TEST_DATABASE_URL is required when NODE_ENV=test. ' +
      'Production DATABASE_URL will never be used for tests.'
    );
  }

  let testDatabase;
  let productionDatabase;

  try {
    testDatabase = new URL(testUrl);

    if (process.env.DATABASE_URL) {
      productionDatabase = new URL(process.env.DATABASE_URL);
    }
  } catch {
    throw new Error('Invalid TEST_DATABASE_URL.');
  }

  const databaseName = decodeURIComponent(
    testDatabase.pathname.replace(/^\/+/, '')
  );

  // Require a clearly named, dedicated test database.
  if (!/(^|[-_])test($|[-_])/i.test(databaseName)) {
    throw new Error(
      'Unsafe test database name. The database name must contain ' +
      '"test" as a separate segment, e.g. schoolmis_test.'
    );
  }

  if (
    productionDatabase &&
    testUrl === process.env.DATABASE_URL
  ) {
    throw new Error(
      'TEST_DATABASE_URL must not be the production DATABASE_URL.'
    );
  }

  if (
    productionDatabase &&
    testDatabase.hostname === productionDatabase.hostname &&
    databaseName === decodeURIComponent(
      productionDatabase.pathname.replace(/^\/+/, '')
    )
  ) {
    throw new Error(
      'Test and production URLs point to the same database host and database name.'
    );
  }

  return testUrl;
}

const pool = new pg.Pool({
  connectionString: resolveDatabaseUrl(),
  max: Number(process.env.DB_POOL_MAX || 10)
});

pool.on('error', (err) => {
  // Keep operational logs useful without dumping driver objects or connection
  // metadata that could expose infrastructure details.
  console.error('Unexpected error on idle PostgreSQL client', {
    code: err?.code || 'PG_CLIENT_ERROR',
    name: err?.name || 'Error'
  });
});

export async function withTenantContext(tenant, fn) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    await client.query(
      "SELECT set_config('app.current_school_id', $1, true)",
      [tenant.schoolId || '']
    );

    await client.query(
      "SELECT set_config('app.is_super_admin', $1, true)",
      [String(!!tenant.isSuperAdmin)]
    );

    const result = await fn(client);

    await client.query('COMMIT');

    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function withSuperAdminContext(fn) {
  return withTenantContext(
    { schoolId: null, isSuperAdmin: true },
    fn
  );
}

export async function closePool() {
  await pool.end();
}

export default pool;
