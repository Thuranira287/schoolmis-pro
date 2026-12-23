import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { shouldAcceptRemote } from '../www/sync/conflict-resolution.js';

describe('sync/conflict-resolution.js — last-write-wins', () => {
  test('no local record at all → always accept the remote one', () => {
    assert.equal(shouldAcceptRemote(null, { id: '1', _syncedAt: '2026-01-01T00:00:00.000Z' }), true);
    assert.equal(shouldAcceptRemote(undefined, { id: '1', _syncedAt: '2026-01-01T00:00:00.000Z' }), true);
  });

  test('remote strictly newer than local → accept (remote wins)', () => {
    const local = { id: '1', _syncedAt: '2026-01-01T00:00:00.000Z' };
    const remote = { id: '1', _syncedAt: '2026-01-02T00:00:00.000Z' };
    assert.equal(shouldAcceptRemote(local, remote), true);
  });

  test('remote strictly older than local → reject (local wins, not overwritten)', () => {
    const local = { id: '1', _syncedAt: '2026-01-02T00:00:00.000Z' };
    const remote = { id: '1', _syncedAt: '2026-01-01T00:00:00.000Z' };
    assert.equal(shouldAcceptRemote(local, remote), false);
  });

  test('identical timestamps → reject — strictly-greater-than means a tie does not thrash the record', () => {
    const ts = '2026-01-01T12:00:00.000Z';
    const local = { id: '1', _syncedAt: ts };
    const remote = { id: '1', _syncedAt: ts };
    assert.equal(shouldAcceptRemote(local, remote), false);
  });

  test('local has no _syncedAt at all (never synced before) → any timestamped remote wins', () => {
    const local = { id: '1' }; 
    const remote = { id: '1', _syncedAt: '2026-01-01T00:00:00.000Z' };
    assert.equal(shouldAcceptRemote(local, remote), true);
  });

  test('remote missing _syncedAt entirely → defensively rejected, never overwrites a real local record', () => {
    const local = { id: '1', _syncedAt: '2026-01-01T00:00:00.000Z' };
    const remote = { id: '1' };
    assert.equal(shouldAcceptRemote(local, remote), false);
  });

  test('ISO 8601 timestamps sort correctly as plain strings across a year boundary', () => {
    const local = { id: '1', _syncedAt: '2025-12-31T23:59:59.000Z' };
    const remote = { id: '1', _syncedAt: '2026-01-01T00:00:00.000Z' };
    assert.equal(shouldAcceptRemote(local, remote), true);
  });
});
