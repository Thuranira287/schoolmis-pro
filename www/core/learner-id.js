export const KNEC_NUMBER_MAX_LENGTH = 30;
const KNEC_NUMBER_PATTERN = /^[A-Z0-9][A-Z0-9/-]*$/;

export function normalizeKnecNumber(value) {
  return String(value ?? '').replace(/\s+/g, '').toUpperCase();
}

export function knecNumberProblem(value) {
  const normalized = normalizeKnecNumber(value);
  if (!normalized) return null;
  if (normalized.length > KNEC_NUMBER_MAX_LENGTH || !KNEC_NUMBER_PATTERN.test(normalized)) {
    return `The KNEC assessment number may use only letters, digits, hyphens and slashes, up to ${KNEC_NUMBER_MAX_LENGTH} characters.`;
  }
  return null;
}
