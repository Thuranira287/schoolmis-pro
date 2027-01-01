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

function runBash(scriptPath, binPath, env, forwardedKeys, pathKeys = []) {
  if (process.platform !== "win32") {
    return spawnSync("bash", [scriptPath], {
      cwd: root,
      env,
      encoding: "utf8",
    });
  }

  const wslProbe = spawnSync(
    "wsl.exe",
    ["-e", "wslpath", "-u", scriptPath],
    { encoding: "utf8" }
  );

  if (wslProbe.status === 0 && wslProbe.stdout.trim()) {
    const wslPath = (windowsPath) => {
      const result = spawnSync(
        "wsl.exe",
        ["-e", "wslpath", "-u", windowsPath],
        { encoding: "utf8" }
      );
      if (result.status !== 0 || !result.stdout.trim()) {
        throw new Error(`Unable to convert path to WSL: ${result.stderr || result.error || windowsPath}`);
      }
      return result.stdout.trim();
    };

    const linuxEnv = {};
    for (const key of forwardedKeys) {
      if (env[key] !== undefined && env[key] !== null) {
        linuxEnv[key] = env[key];
      }
    }
    for (const key of pathKeys) {
      if (linuxEnv[key]) linuxEnv[key] = wslPath(linuxEnv[key]);
    }
    linuxEnv.PATH = [
      wslPath(binPath),
      "/usr/local/sbin",
      "/usr/local/bin",
      "/usr/sbin",
      "/usr/bin",
      "/sbin",
      "/bin",
    ].join(":");

    const envArgs = Object.entries(linuxEnv).map(
      ([key, value]) => `${key}=${value}`
    );
    return spawnSync(
      "wsl.exe",
      ["-e", "env", ...envArgs, "bash", wslPath(scriptPath)],
      { encoding: "utf8" }
    );
  }

  // GitHub-hosted Windows runners do not include a WSL distribution.
  // Fall back to the Git for Windows Bash installation.
  const gitRoot = path.join(process.env.ProgramFiles || "C:\\Program Files", "Git");
  const bashPath = path.join(gitRoot, "bin", "bash.exe");
  const cygpathPath = path.join(gitRoot, "usr", "bin", "cygpath.exe");
  if (!fs.existsSync(bashPath) || !fs.existsSync(cygpathPath)) {
    throw new Error("Neither a usable WSL distribution nor Git for Windows Bash is available.");
  }

  const gitPath = (windowsPath) => {
    const result = spawnSync(cygpathPath, ["-u", windowsPath], {
      encoding: "utf8",
    });
    if (result.status !== 0 || !result.stdout.trim()) {
      throw new Error(`Unable to convert path for Git Bash: ${result.stderr || result.error || windowsPath}`);
    }
    return result.stdout.trim();
  };

  const bashEnv = { ...env };
  for (const key of pathKeys) {
    if (bashEnv[key]) bashEnv[key] = gitPath(bashEnv[key]);
  }
  // Keep the Windows runner's toolchain (notably Python installed by
  // the hosted image) visible to Git Bash after converting its PATH list.
  const inheritedPath = spawnSync(cygpathPath, ["-u", "-p", process.env.PATH || ""], {
    encoding: "utf8",
  });
  if (inheritedPath.status !== 0 || !inheritedPath.stdout.trim()) {
    throw new Error("Unable to convert the Windows runner PATH for Git Bash.");
  }
  bashEnv.PATH = [
    gitPath(binPath),
    gitPath(path.join(gitRoot, "usr", "bin")),
    "/usr/bin",
    "/bin",
    inheritedPath.stdout.trim(),
  ].join(":");

  return spawnSync(bashPath, [gitPath(scriptPath)], {
    cwd: root,
    env: bashEnv,
    encoding: "utf8",
  });
}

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
      'output=""',
      'while (($#)); do if [[ "$1" == "--output" ]]; then shift; output="$1"; fi; shift; done',
      'if [[ -z "$output" ]]; then exit 0; fi',
      "head -c \"${FAKE_AGE_PAYLOAD_BYTES:-23}\" /dev/zero > \"$output\"",
    ].join("\n"),
    aws: [
      "#!/usr/bin/env bash",
      'printf \'%s\\n\' "$*" >> "$AWS_CALL_LOG"',
      'operation="${2:-}"',
      'if [[ "$operation" == "put-object" ]]; then',
      '  body="" key=""',
      '  while (($#)); do case "$1" in --body) shift; body="$1";; --key) shift; key="$1";; esac; shift; done',
      '  if [[ "$key" == *.manifest.json ]]; then cp "$body" "$AWS_CAPTURE_MANIFEST"; fi',
      '  printf \'{}\\n\'',
      'elif [[ "$operation" == "create-multipart-upload" ]]; then printf \'{"UploadId":"test-upload-id"}\\n\'',
      'elif [[ "$operation" == "upload-part" ]]; then printf \'{"ETag":"test-etag"}\\n\'',
      'elif [[ "$operation" == "complete-multipart-upload" || "$operation" == "abort-multipart-upload" ]]; then printf \'{}\\n\'',
      'else echo "unexpected AWS operation" >&2; exit 9; fi',
    ].join("\n"),
  };
  for (const [name, body] of Object.entries(stubs)) {
    fs.writeFileSync(path.join(bin, name), body, { mode: 0o700 });
  }
  const env = {
    ...process.env,
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    BACKUP_DATABASE_URL: "postgresql://schoolmis_backup_reader:never-log-this@ep-frosty-base-biwfaser.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
    BACKUP_EXPECTED_HOST: "ep-frosty-base-biwfaser.c-5.ap-southeast-1.aws.neon.tech",
    BACKUP_EXPECTED_DATABASE: "neondb",
    BACKUP_AGE_RECIPIENT: `age1pq1${"a".repeat(1900)}`,
    BACKUP_S3_ENDPOINT: "https://s3.example.invalid",
    BACKUP_S3_BUCKET: "schoolmis-backups",
    BACKUP_S3_REGION: "us-east-005",
    BACKUP_S3_PREFIX: "schoolmis-pro/postgres",
    AWS_ACCESS_KEY_ID: "test-access-key",
    AWS_SECRET_ACCESS_KEY: "test-secret-key",
    AWS_CALL_LOG: calls,
    AWS_CAPTURE_MANIFEST: capturedManifest,
    SCHOOLMIS_AWS_BIN: path.join(bin, "aws"),
    SCHOOLMIS_AWS_TEST_MODE: "1",
    RUNNER_TEMP: dir,
    GITHUB_RUN_ID: "test-run-123",
    GITHUB_RUN_ATTEMPT: "1",
    ...overrides,
  };
  return {
    dir, calls, capturedManifest,
    run() {
      return runBash(script, bin, env, ["BACKUP_DATABASE_URL","BACKUP_EXPECTED_HOST","BACKUP_EXPECTED_DATABASE","BACKUP_AGE_RECIPIENT","BACKUP_S3_ENDPOINT","BACKUP_S3_BUCKET","BACKUP_S3_REGION","BACKUP_S3_PREFIX","BACKUP_S3_MULTIPART_THRESHOLD_BYTES","BACKUP_S3_MULTIPART_PART_SIZE_BYTES","AWS_ACCESS_KEY_ID","AWS_SECRET_ACCESS_KEY","AWS_CALL_LOG","AWS_CAPTURE_MANIFEST","SCHOOLMIS_AWS_BIN","SCHOOLMIS_AWS_TEST_MODE","RUNNER_TEMP","GITHUB_RUN_ID","GITHUB_RUN_ATTEMPT","FAKE_AGE_PAYLOAD_BYTES"], [
        "AWS_CALL_LOG",
        "AWS_CAPTURE_MANIFEST",
        "SCHOOLMIS_AWS_BIN",
        "RUNNER_TEMP",
      ]);
    },
    cleanup() { fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

test("backup validates, dumps, encrypts, and uploads only ciphertext plus manifest", () => {
  const f = fixture();
  try {
    const result = f.run();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /Encrypted backup and manifest uploaded/);
    assert.doesNotMatch(result.stdout + result.stderr, /never-log-this/);
    const calls = fs.readFileSync(f.calls, "utf8").trim().split("\n");
    assert.equal(calls.length, 2);
    assert.match(calls[0], /^s3api put-object /);
    assert.match(calls[0], /\.dump\.age/);
    assert.match(calls[1], /^s3api put-object /);
    assert.match(calls[1], /\.manifest\.json/);
    assert.doesNotMatch(calls.join("\n"), /list-buckets|head-bucket|list-objects|list-multipart-uploads|list-parts/);
    const manifest = JSON.parse(fs.readFileSync(f.capturedManifest, "utf8"));
    assert.equal(manifest.format, "school-mis-pro-postgres-backup-manifest/v1");
    assert.equal(manifest.database_name, "neondb");
    assert.equal(manifest.client_side_encryption, "age");
    assert.equal(manifest.age_recipient_type, "post-quantum-hybrid-ml-kem-768-x25519");
    assert.equal(manifest.encrypted_bytes, 23);
    assert.equal(manifest.encrypted_sha256, crypto.createHash("sha256").update(Buffer.alloc(23)).digest("hex"));
    assert.equal(Object.hasOwn(manifest, "connection_string"), false);
    assert.equal(Object.hasOwn(manifest, "password"), false);
  } finally { f.cleanup(); }
});

test("large objects use multipart create/upload/complete without bucket or parts listing", () => {
  const f = fixture({
    BACKUP_S3_MULTIPART_THRESHOLD_BYTES: "1000",
    BACKUP_S3_MULTIPART_PART_SIZE_BYTES: String(5 * 1024 * 1024),
    FAKE_AGE_PAYLOAD_BYTES: "2048",
  });
  try {
    const result = f.run();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const calls = fs.readFileSync(f.calls, "utf8").trim().split("\n");
    assert.equal(calls.length, 4);
    assert.match(calls[0], /^s3api create-multipart-upload /);
    assert.match(calls[1], /^s3api upload-part /);
    assert.match(calls[2], /^s3api complete-multipart-upload /);
    assert.match(calls[3], /^s3api put-object /);
    assert.match(calls[3], /\.manifest\.json/);
    assert.doesNotMatch(calls.join("\n"), /list-buckets|head-bucket|list-objects|list-multipart-uploads|list-parts/);
  } finally { f.cleanup(); }
});

test("backup refuses an unexpected database host before dumping or uploading", () => {
  const f = fixture({
    BACKUP_DATABASE_URL: "postgresql://schoolmis_backup_reader:secret@ep-wrong.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
  });
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /host does not match/);
    assert.equal(fs.existsSync(f.calls), false);
  } finally { f.cleanup(); }
});

test("backup refuses any database role other than the dedicated backup role", () => {
  const f = fixture({
    BACKUP_DATABASE_URL: "postgresql://neondb_owner:secret@ep-frosty-base-biwfaser.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
  });
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /schoolmis_backup_reader/);
    assert.equal(fs.existsSync(f.calls), false);
  } finally { f.cleanup(); }
});

test("backup refuses pooled Neon endpoints", () => {
  const host = "ep-frosty-base-biwfaser-pooler.c-5.ap-southeast-1.aws.neon.tech";
  const f = fixture({
    BACKUP_DATABASE_URL: `postgresql://schoolmis_backup_reader:secret@${host}/neondb?sslmode=require`,
    BACKUP_EXPECTED_HOST: host,
  });
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /non-pooled/);
    assert.equal(fs.existsSync(f.calls), false);
  } finally { f.cleanup(); }
});

test("backup refuses a connection URI that does not explicitly require TLS", () => {
  const f = fixture({
    BACKUP_DATABASE_URL: "postgresql://schoolmis_backup_reader:secret@ep-frosty-base-biwfaser.c-5.ap-southeast-1.aws.neon.tech/neondb",
  });
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /explicitly require TLS/);
    assert.equal(fs.existsSync(f.calls), false);
  } finally { f.cleanup(); }
});

test("backup refuses legacy non-post-quantum age recipients", () => {
  const f = fixture({ BACKUP_AGE_RECIPIENT: `age1${"a".repeat(60)}` });
  try {
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /post-quantum age1pq1/);
    assert.equal(fs.existsSync(f.calls), false);
  } finally { f.cleanup(); }
});
