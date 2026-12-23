
import crypto from 'node:crypto';

// Keep all tests in an isolated test environment.
process.env.NODE_ENV = 'test';

// Stable, non-production key for local automated tests only.
// Do not copy this value into production configuration.
process.env.DATA_ENCRYPTION_KEY =
  'school-mis-pro-integration-test-key-only-2026';

// Generate a temporary Ed25519 key pair for licence tests.
// These keys exist only in this Node.js test process.
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');

process.env.LICENCE_PRIVATE_KEY_PEM = privateKey.export({
  type: 'pkcs8',
  format: 'pem'
});

process.env.LICENCE_TEST_PUBLIC_KEY_PEM = publicKey.export({
  type: 'spki',
  format: 'pem'
});