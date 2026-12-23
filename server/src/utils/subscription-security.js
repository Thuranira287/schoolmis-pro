import crypto from 'node:crypto';

export function normalizeMpesaCode(value) {
  const code = String(value || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z0-9]{8,12}$/.test(code)) throw new Error('Enter a valid M-Pesa transaction code (8–12 letters or numbers).');
  return code;
}

export function hashTransactionCode(code) {
  return crypto.createHash('sha256').update(normalizeMpesaCode(code)).digest('hex');
}

export function safeTokenEquals(supplied, expected) {
  const left = Buffer.from(String(supplied || ''));
  const right = Buffer.from(String(expected || ''));
  return right.length >= 32 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

export function darajaResultMatches({ resultCode, amount, receipt, expectedAmount, expectedCodeHash }) {
  const normalizedReceipt = String(receipt || '').replace(/\s+/g, '').toUpperCase();
  if (Number(resultCode) !== 0 || !Number.isFinite(Number(amount)) || Number(amount) !== Number(expectedAmount) || !normalizedReceipt) return false;
  try { return hashTransactionCode(normalizedReceipt) === expectedCodeHash; } catch { return false; }
}

export function darajaConversationMatches(payment, callback) {
  return !!payment?.daraja_conversation_id && !!payment?.daraja_originator_conversation_id
    && callback?.ConversationID === payment.daraja_conversation_id
    && callback?.OriginatorConversationID === payment.daraja_originator_conversation_id;
}
