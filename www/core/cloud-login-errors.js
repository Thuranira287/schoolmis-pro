export function createCloudLoginHttpError(status, body = {}) {
  const numericStatus = Number(status);
  const error = new Error(String(body?.error || `Cloud login failed (${numericStatus}).`));
  error.status = numericStatus;
  if (body?.code) error.code = String(body.code);
  return error;
}