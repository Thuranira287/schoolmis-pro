#!/usr/bin/env node

import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const here = dirname(fileURLToPath(import.meta.url));
const dbDir = join(here, '..', 'db');

const EXPECTED_DATABASE = 'schoolmis_dev';
const EXPECTED_USER = 'schoolmis_dev_owner';
const EXPECTED_HOST = '127.0.0.1';
const EXPECTED_PORT = '55432';
const MIGRATION_LOCK_ID = 7312042026;

function resolveMigrationConfig() {
  const connectionString = process.env.MIGRATION_DATABASE_URL;

  if (!connectionString) {
    throw new Error(
      'MIGRATION_DATABASE_URL is required. DATABASE_URL is never used by the migration runner.'
    );
  }

  let parsed;

  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error('MIGRATION_DATABASE_URL is not a valid PostgreSQL URL.');
  }

  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('Only PostgreSQL connection URLs are accepted.');
  }

  if (
    parsed.hostname.toLowerCase() !== EXPECTED_HOST ||
    parsed.port !== EXPECTED_PORT
  ) {
    throw new Error(
      'Migration blocked: only the verified local PostgreSQL endpoint is permitted.'
    );
  }

  const database = decodeURIComponent(
    parsed.pathname.replace(/^\//, '')
  );

  const username = decodeURIComponent(parsed.username);

  if (database !== EXPECTED_DATABASE) {
    throw new Error(
      `Migration blocked: expected database ${EXPECTED_DATABASE}.`
    );
  }

  if (username !== EXPECTED_USER) {
    throw new Error(
      `Migration blocked: expected database role ${EXPECTED_USER}.`
    );
  }

  return connectionString;
}

/**
 * Remove explicit transaction statements from migration files.
 *
 * The runner owns the transaction so that migration SQL and its
 * schema_migrations record commit or roll back together.
 *
 * Only standalone BEGIN; and COMMIT; lines are removed.
 * BEGIN statements inside DO blocks are preserved.
 */
function normalizeMigrationSql(sql, filename) {
  const beginPattern = /^\s*BEGIN\s*;\s*$/gim;
  const commitPattern = /^\s*COMMIT\s*;\s*$/gim;

  const begins = [...sql.matchAll(beginPattern)].length;
  const commits = [...sql.matchAll(commitPattern)].length;

  if (begins !== commits) {
    throw new Error(
      `Migration ${filename} has incomplete transaction boundaries.`
    );
  }

  if (begins > 1) {
    throw new Error(
      `Migration ${filename} contains multiple transaction blocks. Manual review required.`
    );
  }

  const normalized = sql
    .replace(beginPattern, '')
    .replace(commitPattern, '');

  return normalized;
}

async function applyMigration(client, file, version) {
  const sql = await readFile(
    join(dbDir, 'migrations', file),
    'utf8'
  );

  const normalizedSql = normalizeMigrationSql(sql, file);

  await client.query('BEGIN');

  try {
    if (normalizedSql.trim()) {
      await client.query(normalizedSql);
    }

    await client.query(
      `INSERT INTO public.schema_migrations(version)
       VALUES ($1)`,
      [version]
    );

    await client.query('COMMIT');

    console.log(`Applied ${file}`);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

async function migrate() {
  const connectionString = resolveMigrationConfig();

  const client = new pg.Client({
    connectionString,
    connectionTimeoutMillis: 10000,
    application_name: 'schoolmis-local-migration'
  });

  let connected = false;
  let lockAcquired = false;

  try {
    await client.connect();
    connected = true;

    const identity = await client.query(`
      SELECT
        current_database() AS database_name,
        current_user AS role_name,
        inet_server_port() AS server_port
    `);

    const actual = identity.rows[0];

    if (
      actual.database_name !== EXPECTED_DATABASE ||
      actual.role_name !== EXPECTED_USER ||
      Number(actual.server_port) !== 5432
    ) {
      throw new Error(
        'Migration blocked: connected database identity does not match the expected local development configuration.'
      );
    }

    console.log(
      `Connected to verified local database: ${actual.database_name}`
    );
    console.log(`Migration role: ${actual.role_name}`);

    await client.query(
      'SELECT pg_advisory_lock($1::bigint)',
      [MIGRATION_LOCK_ID]
    );

    lockAcquired = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    // Migration history is exclusively controlled by the owner.
    await client.query(`
      REVOKE ALL ON TABLE public.schema_migrations
      FROM PUBLIC, schoolmis_dev_app
    `);

    const { rows: exists } = await client.query(
      "SELECT to_regclass('public.schools') AS schools"
    );

    const { rows: baseline } = await client.query(
      `SELECT 1
       FROM public.schema_migrations
       WHERE version = '000_initial_schema'`
    );

    if (!baseline.length) {
      if (!exists[0].schools) {
        console.log('Applying initial database schema...');

        const schema = await readFile(
          join(dbDir, 'schema.sql'),
          'utf8'
        );

        await client.query('BEGIN');

        try {
          await client.query(schema);

          await client.query(
            `INSERT INTO public.schema_migrations(version)
             VALUES ('000_initial_schema')
             ON CONFLICT DO NOTHING`
          );

          await client.query('COMMIT');

          console.log('Applied initial schema.');
        } catch (error) {
          await client.query('ROLLBACK').catch(() => {});
          throw error;
        }
      } else {
        throw new Error(
          'Existing schools table detected without an initial schema baseline. Automatic baselining is disabled to prevent skipping required schema changes. Verify the database schema before proceeding.'
        );
      }
    }

    const migrationsDir = join(dbDir, 'migrations');

    const files = (await readdir(migrationsDir))
      .filter(name => /^\d+.*\.sql$/.test(name))
      .sort();

    for (const file of files) {
      const version = file.replace(/\.sql$/, '');

      const { rows } = await client.query(
        `SELECT 1
         FROM public.schema_migrations
         WHERE version = $1`,
        [version]
      );

      if (rows.length) {
        console.log(`Skipping already applied migration: ${file}`);
        continue;
      }

      await applyMigration(client, file, version);
    }

    console.log('Local database migrations complete.');
  } finally {
    if (connected) {
      if (lockAcquired) {
        await client.query(
          'SELECT pg_advisory_unlock($1::bigint)',
          [MIGRATION_LOCK_ID]
        ).catch(() => {});
      }

      await client.end();
    }
  }
}

migrate().catch(error => {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
});
