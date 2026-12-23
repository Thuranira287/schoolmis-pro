import { dbPut, dbGetAll, dbQueryByIndex } from './db.js';
export async function writeAuditLog(userId, action, meta = {}) {
  try {
    return await dbPut('audit_logs', {
      userId,
      action,
      meta,
      timestamp: new Date().toISOString()
    });
  } catch {
    return null;
  }
}

// Full log
export async function getAuditLogs() {
  const logs = await dbGetAll('audit_logs');
  return logs.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
}

// Logs for a single user
export async function getAuditLogsForUser(userId) {
  const logs = await dbQueryByIndex('audit_logs', 'userId', userId);
  return logs.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
}
