import { dbGet } from '../core/db.js';

export function normalizeTerm(value) {
  return String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function termsMatch(a, b) {
  const na = normalizeTerm(a);
  const nb = normalizeTerm(b);
  return !!na && !!nb && na === nb;
}

function paymentDate(payment) {
  const value = payment?.paidAt || payment?.createdAt;
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(time) ? time : null;
}

/**
 * Calculates the selected term's outstanding balance and remaining credit.
 * Payment-term groups are ordered by their earliest recorded payment. Terms
 * after the selected term are deliberately excluded from the calculation.
 * The same configured term fee is applied to each preceding term.
 */
export function calculateTermFees(payments, selectedTerm, termFee) {
  const fee = Math.max(0, Number(termFee) || 0);
  const selected = normalizeTerm(selectedTerm);
  if (!selected) return { balance: fee, credit: 0, paid: 0, termFee: fee };

  const groups = new Map();
  for (const payment of Array.isArray(payments) ? payments : []) {
    const label = String(payment?.term || '').trim();
    const key = normalizeTerm(label);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, { label, paid: 0, firstPaidAt: null });
    const group = groups.get(key);
    const amount = Number(payment?.net_amount ?? payment?.netAmount ?? payment?.amount);
    if (Number.isFinite(amount) && amount > 0) group.paid += amount;
    const date = paymentDate(payment);
    if (date !== null && (group.firstPaidAt === null || date < group.firstPaidAt)) group.firstPaidAt = date;
  }

  if (!groups.has(selected)) groups.set(selected, { label: String(selectedTerm).trim(), paid: 0, firstPaidAt: null });
  const ordered = [...groups.entries()].sort((a, b) => {
    const at = a[1].firstPaidAt;
    const bt = b[1].firstPaidAt;
    if (at !== null && bt !== null && at !== bt) return at - bt;
    if (at !== null && bt === null) return -1;
    if (at === null && bt !== null) return 1;
    return a[0].localeCompare(b[0]);
  });

  let credit = 0;
  for (const [key, group] of ordered) {
    const available = credit + group.paid;
    if (key === selected) {
      return {
        balance: Math.max(0, fee - available),
        credit: Math.max(0, available - fee),
        paid: group.paid,
        termFee: fee
      };
    }
    credit = Math.max(0, available - fee);
  }
  return { balance: fee, credit: 0, paid: 0, termFee: fee };
}

export async function getPaymentsForReport(user, studentId) {
  if (!user || !studentId) return [];
  const { getPaymentsForStudent } = await import('./payments.js');
  // Do not bypass the payments module's permission and tenant checks by
  // reading the IndexedDB payments store directly after an authorization error.
  return getPaymentsForStudent(user, studentId);
}

function resolveTermFee(student, config) {
  const amounts = config?.feeAmounts || {};
  const level = String(student?.level || '').toLowerCase();
  if (level && amounts[level] != null && amounts[level] !== '') return Math.max(0, Number(amounts[level]) || 0);
  const grade = Number.parseInt(String(student?.grade ?? '').replace(/\D/g, ''), 10);
  if (grade >= 10) return Math.max(0, Number(amounts.senior) || 0);
  if (grade >= 7) return Math.max(0, Number(amounts.junior) || 0);
  if (grade >= 4) return Math.max(0, Number(amounts.upper_primary) || 0);
  return Math.max(0, Number(amounts.lower_primary) || 0);
}

function resolveNextTermFee(student, config) {
  const amounts = config?.nextTermFeeAmounts;
  if (amounts && typeof amounts === 'object') {
    const level = String(student?.level || '').toLowerCase();
    const grade = Number.parseInt(String(student?.grade ?? '').replace(/\D/g, ''), 10);
    const fallbackLevel = level || (grade >= 10 ? 'senior' : grade >= 7 ? 'junior' : grade >= 4 ? 'upper_primary' : 'lower_primary');
    const value = amounts[fallbackLevel] ?? amounts.default;
    if (value !== undefined && value !== null && value !== '') return Math.max(0, Number(value) || 0);
  }
  if (config?.nextTermFee == null || config.nextTermFee === '') return null;
  return Math.max(0, Number(config.nextTermFee) || 0);
}

export async function feeFieldsForReport(user, student, term, config = {}) {
  const termFee = resolveTermFee(student, config);
  const nextBase = resolveNextTermFee(student, config);
  let feeBalance = termFee > 0 ? termFee : null;
  let nextTermCredit = 0;
  let paidThisTerm = 0;

  try {
    const payments = await getPaymentsForReport(user, student?.id);
    const allocation = calculateTermFees(payments, term, termFee);
    feeBalance = allocation.balance;
    nextTermCredit = allocation.credit;
    paidThisTerm = allocation.paid || 0;
  } catch (err) {
    console.warn('feeFieldsForReport: unable to load authorized payment history', err);
  }

  return {
    feeBalance,
    nextTermFee: nextBase == null ? null : Math.max(0, nextBase - nextTermCredit),
    nextTermCredit,
    paidThisTerm,
    termFee,
    nextTermName: config.nextTermName || '',
    nextTermBegins: config.nextTermBegins || config.termStart || '',
    nextTermEnds: config.nextTermEnds || config.termEnd || ''
  };
}
