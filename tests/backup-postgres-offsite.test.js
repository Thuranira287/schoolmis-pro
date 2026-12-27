import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "scripts", "backup-postgres-offsite.sh");

function fixture(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "schoolmis-backup-test-"));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const calls = path.join(dir, "aws-calls.log");
  const capturedManifest = path.join(dir, "captured-manifest.json");
  const stubs = {
    pg_dump: [
      "#!/usr/bin/env bash",
      'if [[ "${1:-}" == "--version" ]]; then echo \'pg_dump (PostgreSQL) 18.1\'; exit 0; fi',
      'for arg in "$@"; do case "$arg" in --file=*) file="${arg#--file=}";; esac; done',
      '[[ -n "${file:-}" ]] || exit 1',
      "printf 'fake-postgres-archive\\n' > \"$file\"",
    ].join("\n"),
    pg_restore: [
      "#!/usr/bin/env bash",
      '[[ "${1:-}" == "--list" ]] && exit 0',
      "exit 1",
    ].join("\n"),
    age: [
      "#!/usr/bin/env bash",
      'while (($#)); do if [[ "$1" == "--output" ]]; then shift; output="$1"; fi; shift; done',
      "printf 'fake-encrypted-payload' > \"$output\"",
    ].join("\n"),
    aws: [
      "#!/usr/bin/env bash",
      'printf \'%s\\n\' "$*" >> "$AWS_CALL_LOG"',
      'if [[ "$3" == *.manifest.json ]]; then cp "$3" "$AWS_CAPTURE_MANIFEST"; fi',
    ].join("\n"),
  };
  for (const [name, body] of Object.entries(stubs)) {
    fs.writeFileSync(path.join(bin, name), body, { mode: 0o700 });
  }
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    BACKUP_DATABASE_URL: "postgresql://backup-user:never-log-this@ep-schoolmis.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
    BACKUP_EXPECTED_HOST: "ep-schoolmis.ap-southeast-1.aws.neon.tech",
    BACKUP_EXPECTED_DATABASE: "neondb",
    BACKUP_AGE_RECIPIENT: "age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq",
    BACKUP_S3_ENDPOINT: "https://s3.example.invalid",
    BACKUP_S3_BUCKET: "schoolmis-backups",
    BACKUP_S3_REGION: "us-east-1",
    AWS_ACCESS_KEY_ID: "test-access-key",
    AWS_SECRET_ACCESS_KEY: "test-secret-key",
    AWS_CALL_LOG: calls,
    AWS_CAPTURE_MANIFEST: capturedManifest,
    RUNNER_TEMP: dir,
    GITHUB_RUN_ID: "test-run-123",
    ...overrides,
  };
  return {
    dir, calls, capturedManifest,
    run() { return spawnSync("bash", [script], { cwd: root, env, encoding: "utf8" }); },
    cleanup() { fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

test("off-site backup validates, encrypts, writes a manifest, and uploads only ciphertext plus manifest", () => {
  const f = fixture();
  try {
    const result = f.run();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /Encrypted backup and manifest uploaded/);
    assert.doesNotMatch(result.stdout + result.stderr, /never-log-this/);
    const calls = fs.readFileSync(f.calls, "utf8").trim().split("\n");
    assert.equal(calls.length, 2);
    assert.match(calls[0], /\.dump\.age/);
    assert.match(calls[1], /\.manifest\.json/);
    const manifest = JSON.parse(fs.readFileSync(f.capturedManifest, "utf8"));
    assert.equal(manifest.format, "school-mis-pro-postgres-backup-manifest/v1");
    assert.equal(manifest.database_name, "neondb");
    assert.equal(manifest.client_side_encryption, "age");
    assert.equal(manifest.encrypted_bytes, Buffer.byteLength("fake-encrypted-payload"));
    assert.equal(manifest.encrypted_sha256, crypto.createHash("sha256").update("fake-encrypted-payload").digest("hex"));
    assert.equal(Object.hasOwn(manifest, "connection_string"), false);
    assert.equal(Object.hasOwn(manifest, "password"), false);
  } finally { f.cleanup(); }
});

test("off-site backup refuses an unexpected database host before dumping or uploading", () => {
  const f = fixture({
    BACKUP_DATABASE_URL: "postgresql://backup-user:secret@ep-wrong.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
  });
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /host does not match/);
    assert.equal(fs.existsSync(f.calls), false);
  } finally { f.cleanup(); }
});

test("off-site backup refuses pooled Neon endpoints", () => {
  const host = "ep-schoolmis-pooler.ap-southeast-1.aws.neon.tech";
  const f = fixture({
    BACKUP_DATABASE_URL: `postgresql://backup-user:secret@${host}/neondb?sslmode=require`,
    BACKUP_EXPECTED_HOST: host,
  });
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /non-pooled endpoint/);
    assert.equal(fs.existsSync(f.calls), false);
  } finally { f.cleanup(); }
});

test("off-site backup refuses a connection URI that disables TLS", () => {
  const f = fixture({
    BACKUP_DATABASE_URL: "postgresql://backup-user:secret@ep-schoolmis.ap-southeast-1.aws.neon.tech/neondb?sslmode=disable",
  });
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /must not disable TLS/);
    assert.equal(fs.existsSync(f.calls), false);
  } finally { f.cleanup(); }
});
