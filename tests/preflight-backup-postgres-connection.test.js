import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "scripts", "preflight-backup-postgres-connection.sh");
const good = "neondb|schoolmis_backup_reader|false|false|false|false|true|true|0|true|false|0|0|1|0|0|0|0";

function fixture(result = good) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "schoolmis-preflight-test-"));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const calls = path.join(dir, "psql-call.log");
  fs.writeFileSync(path.join(bin, "psql"), [
    "#!/usr/bin/env bash",
    'printf "%s\\n" "$*" > "$PSQL_CALL_LOG"',
    'printf "%s\\n" "$PSQL_RESULT"',
  ].join("\n"), { mode: 0o700 });
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    BACKUP_DATABASE_URL: "postgresql://schoolmis_backup_reader:do-not-print@ep-frosty-base-biwfaser.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
    BACKUP_EXPECTED_HOST: "ep-frosty-base-biwfaser.c-5.ap-southeast-1.aws.neon.tech",
    BACKUP_EXPECTED_DATABASE: "neondb",
    PSQL_CALL_LOG: calls,
    PSQL_RESULT: result,
  };
  return {
    dir, calls,
    run() { return spawnSync("bash", [script], { cwd: root, env, encoding: "utf8" }); },
    cleanup() { fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

test("preflight verifies restricted BYPASSRLS role and all-schema read-only access", () => {
  const f = fixture();
  try {
    const result = f.run();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /Preflight passed/);
    assert.match(result.stdout, /No database dump, encryption, or object-storage operation/);
    assert.doesNotMatch(result.stdout + result.stderr, /do-not-print/);
    const call = fs.readFileSync(f.calls, "utf8");
    assert.match(call, /SELECT/);
    assert.doesNotMatch(call, /--dbname=/);
    assert.doesNotMatch(call, /^\\s*(?:INSERT|UPDATE|DELETE|CREATE|DROP|ALTER)\\b/im);
  } finally { f.cleanup(); }
});

test("preflight rejects an unexpected role", () => {
  const f = fixture("neondb|neondb_owner|false|false|false|false|true|false|0|true|false|0|0|1|0|0|0|0");
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /identity/);
  } finally { f.cleanup(); }
});

test("preflight rejects elevated role attributes", () => {
  const f = fixture("neondb|schoolmis_backup_reader|false|true|false|false|true|true|0|true|false|0|0|1|0|0|0|0");
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /role attributes/);
  } finally { f.cleanup(); }
});

test("preflight rejects inherited role memberships", () => {
  const f = fixture("neondb|schoolmis_backup_reader|false|false|false|false|true|true|1|true|false|0|0|1|0|0|0|0");
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /role attributes/);
  } finally { f.cleanup(); }
});

test("preflight rejects missing schema or table read privileges", () => {
  const f = fixture("neondb|schoolmis_backup_reader|false|false|false|false|true|true|0|true|false|1|0|1|0|0|0|0");
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /schema privileges/);
  } finally { f.cleanup(); }
});

test("preflight rejects table write privileges", () => {
  const f = fixture("neondb|schoolmis_backup_reader|false|false|false|false|true|true|0|true|false|0|0|1|0|0|1|0");
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /read-only/);
  } finally { f.cleanup(); }
});

test("preflight rejects sequence write privileges", () => {
  const f = fixture("neondb|schoolmis_backup_reader|false|false|false|false|true|true|0|true|false|0|0|1|0|0|0|1");
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /read-only/);
  } finally { f.cleanup(); }
});

test("preflight rejects an empty non-system database", () => {
  const empty = "neondb|schoolmis_backup_reader|false|false|false|false|true|true|0|true|false|0|0|0|0|0|0|0";
  const f = fixture(empty);
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /no non-system tables/);
  } finally { f.cleanup(); }
});

test("preflight rejects a pooled Neon endpoint before connecting", () => {
  const f = fixture();
  try {
    const env = {
      ...process.env,
      PATH: `${path.join(f.dir, "bin")}:${process.env.PATH}`,
      BACKUP_DATABASE_URL: "postgresql://schoolmis_backup_reader:secret@ep-frosty-base-biwfaser-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
      BACKUP_EXPECTED_HOST: "ep-frosty-base-biwfaser-pooler.c-5.ap-southeast-1.aws.neon.tech",
      BACKUP_EXPECTED_DATABASE: "neondb",
      PSQL_CALL_LOG: f.calls,
      PSQL_RESULT: good,
    };
    const result = spawnSync("bash", [script], { cwd: root, env, encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /non-pooled/);
    assert.equal(fs.existsSync(f.calls), false);
  } finally { f.cleanup(); }
});
