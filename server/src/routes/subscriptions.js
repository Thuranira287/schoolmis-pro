import { issueLicenceForSchool } from '../utils/licence.js';
import { featuresForPlan } from '../utils/plan-features.js';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { withTenantContext, withSuperAdminContext } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { applyTenant } from '../middleware/tenant.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getSubscriptionAccess } from '../utils/subscription-access.js';
import { encryptForSchool, decryptForSchool } from '../utils/encryption.js';
import { normalizeMpesaCode, hashTransactionCode, safeTokenEquals, darajaResultMatches, darajaConversationMatches } from '../utils/subscription-security.js';

const router = Router();
const callbackRouter = Router();
const PLANS = new Set(['basic', 'premium']);
const paymentSubmitLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 8, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many payment submissions. Try again later.' } });
const normalizeCode = value => String(value || '').replace(/\s+/g, '').toUpperCase();
const codeHash = value => hashTransactionCode(value);
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const isSuper = req => req.user?.role === 'super_admin';
const requireSuper = (req, res, next) => isSuper(req) ? next() : res.status(403).json({ error: 'Super Admin access required.' });
const darajaConfigured = () => ['DARAJA_CONSUMER_KEY','DARAJA_CONSUMER_SECRET','DARAJA_INITIATOR_NAME','DARAJA_SECURITY_CREDENTIAL','DARAJA_SHORTCODE'].every(k => !!process.env[k]) && String(process.env.DARAJA_CALLBACK_TOKEN || '').length >= 32 && String(process.env.PUBLIC_API_URL || '').startsWith('https://');

async function darajaAccessToken() {
  const base = process.env.DARAJA_ENV === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';
  const auth = Buffer.from(`${process.env.DARAJA_CONSUMER_KEY}:${process.env.DARAJA_CONSUMER_SECRET}`).toString('base64');
  const response = await fetch(`${base}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${auth}` }, signal: AbortSignal.timeout(10000) });
  const data = await response.json();
  if (!response.ok || !data.access_token) throw new Error('Daraja authentication failed.');
  return { token: data.access_token, base };
}

async function requestDarajaTransactionStatus(payment) {
  const { token, base } = await darajaAccessToken();
  const callbackBase = `${process.env.PUBLIC_API_URL.replace(/\/$/, '')}/subscriptions/daraja/${encodeURIComponent(process.env.DARAJA_CALLBACK_TOKEN)}/${payment.id}`;
  const response = await fetch(`${base}/mpesa/transactionstatus/v1/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      Initiator: process.env.DARAJA_INITIATOR_NAME,
      SecurityCredential: process.env.DARAJA_SECURITY_CREDENTIAL,
      CommandID: 'TransactionStatusQuery',
      TransactionID: payment.transactionCode,
      PartyA: process.env.DARAJA_SHORTCODE,
      IdentifierType: process.env.DARAJA_IDENTIFIER_TYPE || '4',
      ResultURL: `${callbackBase}/result`,
      QueueTimeOutURL: `${callbackBase}/timeout`,
      Remarks: `SchoolMIS subscription ${payment.id}`,
      Occasion: 'Subscription'
    }),
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json();
  if (!response.ok || String(data.ResponseCode) !== '0') throw new Error(data.errorMessage || data.ResponseDescription || 'Daraja status query could not be initiated.');
  return data;
}

async function activatePayment(client, payment, actorId, eventType, reviewNote = null) {
  const { rows: schools } = await client.query('SELECT * FROM schools WHERE admin_key = $1 FOR UPDATE', [payment.school_id]);
  if (!schools.length) throw fail('School not found.', 404);
  const currentExpiry = schools[0].subscription_expires_at;
    await client.query(
    `UPDATE schools
     SET plan = $1,
         status = 'active',
         active = true,
         subscription_expires_at =
           GREATEST(COALESCE(subscription_expires_at, now()), now()) + interval '1 month',
         updated_at = now()
     WHERE admin_key = $2`,
    [payment.plan, payment.school_id]
  );
  await client.query(`UPDATE subscription_payments SET status = 'verified', reviewed_by = $1, review_note = COALESCE($2, review_note),
    reviewed_at = now(), activated_at = now() WHERE id = $3`, [actorId || null, reviewNote, payment.id]);
  await client.query(`INSERT INTO subscription_audit_events(school_id,payment_id,actor_user_id,event_type,event_data)
    VALUES($1,$2,$3,$4,$5)`, [payment.school_id, payment.id, actorId || null, eventType,
      JSON.stringify({ plan: payment.plan, amountKes: payment.expected_amount_kes, previousExpiry: currentExpiry })]);
}

router.use(requireAuth, applyTenant);

// Signed offline licence
router.get('/licence', asyncHandler(async (req, res) => {
  let schoolId = req.tenant.schoolId;

  if (req.tenant.isSuperAdmin && req.query.schoolId) {
    schoolId = String(req.query.schoolId).trim();
  }

  if (!schoolId) {
    return res.status(400).json({
      error: 'School context required to issue a licence.'
    });
  }

  const school = await withTenantContext(
    req.tenant.isSuperAdmin
      ? { schoolId: null, isSuperAdmin: true }
      : req.tenant,
    async (client) => {
      const { rows } = await client.query(
        `SELECT
           admin_key,
           name,
           plan,
           status,
           active,
           trial_ends_at,
           subscription_expires_at
         FROM schools
         WHERE admin_key = $1`,
        [schoolId]
      );

      return rows[0] || null;
    }
  );

  if (!school) {
    return res.status(404).json({
      error: 'School not found.'
    });
  }

  const access = getSubscriptionAccess(school);

  if (!access.allowed) {
    const suspended = access.reason === 'suspended';

    return res.status(suspended ? 403 : 402).json({
      error: 'This school is not eligible for a new active licence.',
      subscriptionExpired: !suspended,
      subscription: access
    });
  }

  const licence = issueLicenceForSchool(school);

  return res.json(licence);
}));

router.get('/plan-features', asyncHandler(async (_req, res) => {
  res.json({ trial: featuresForPlan('trial'), basic: featuresForPlan('basic'), premium: featuresForPlan('premium') });
}));


router.get('/events', asyncHandler(async (req, res) => {
  if (!isSuper(req) && !['admin','principal'].includes(req.user.role)) throw fail('Subscription audit access denied.', 403);
  const rows = await withTenantContext(req.tenant, client => client.query(`SELECT id,payment_id,event_type,event_data,created_at
    FROM subscription_audit_events WHERE ($1::boolean OR school_id=$2) ORDER BY created_at DESC LIMIT 200`,
    [isSuper(req), req.user.schoolId || null]).then(r => r.rows));
  res.json(rows);
}));

router.get('/plans', asyncHandler(async (req, res) => {
  const rows = await withSuperAdminContext(client => client.query('SELECT plan, monthly_price_kes, updated_at FROM subscription_plan_prices ORDER BY plan').then(r => r.rows));
  res.json(rows.map(row => ({
    ...row,
    id: row.plan,
    name: row.plan === 'basic' ? 'Basic' : 'Premium'
  })));
}));

router.get('/me', asyncHandler(async (req, res) => {
  if (isSuper(req)) return res.json({ role: 'super_admin', platformWide: true });
  const result = await withTenantContext(req.tenant, async client => {
    const { rows: schools } = await client.query(`SELECT admin_key,name,plan,status,trial_started_at,trial_ends_at,subscription_expires_at
      FROM schools WHERE admin_key = $1`, [req.user.schoolId]);
    if (!schools.length) throw fail('School subscription not found.', 404);
    const { rows: payments } = await client.query(`SELECT id,plan,expected_amount_kes,status,verification_method,created_at,reviewed_at,review_note
      FROM subscription_payments WHERE school_id = $1 ORDER BY created_at DESC LIMIT 10`, [req.user.schoolId]);
    return { role: req.user.role, school: schools[0], payments };
  });
  res.json(result);
}));

router.post('/payments', paymentSubmitLimiter, asyncHandler(async (req, res) => {
  if (isSuper(req) || !req.user.schoolId || !['admin','principal'].includes(req.user.role)) throw fail('Only a school Admin or Principal can submit a subscription payment.', 403);
  const plan = String(req.body.plan || '').toLowerCase();
  if (!PLANS.has(plan)) throw fail('Choose the Basic or Premium plan.');
  let transactionCode;
  try { transactionCode = normalizeMpesaCode(req.body.transactionCode); } catch (error) { throw fail(error.message); }

  const created = await withTenantContext(req.tenant, async client => {
    const { rows: prices } = await client.query('SELECT monthly_price_kes FROM subscription_plan_prices WHERE plan = $1', [plan]);
    if (!prices.length) throw fail('The selected plan is not configured.', 503);
    const amount = prices[0].monthly_price_kes;
    if (!Number.isSafeInteger(amount) || amount < 1) throw fail('The selected plan price has not yet been configured by the platform administrator.', 503);
    let rows;
    try {
      ({ rows } = await client.query(`INSERT INTO subscription_payments
        (school_id,plan,expected_amount_kes,transaction_code_hash,transaction_code_enc,status,verification_method,submitted_by)
        VALUES($1,$2,$3,$4,$5,'pending',$6,$7) RETURNING id,school_id,plan,expected_amount_kes,status,created_at`,
        [req.user.schoolId, plan, amount, codeHash(transactionCode), encryptForSchool(req.user.schoolId, transactionCode),
          darajaConfigured() ? 'daraja_transaction_status' : 'manual', req.user.id]));
    } catch (error) {
      if (error.code === '23505') throw fail('This M-Pesa transaction code has already been submitted.', 409);
      throw error;
    }
    await client.query(`INSERT INTO subscription_audit_events(school_id,payment_id,actor_user_id,event_type,event_data)
      VALUES($1,$2,$3,'payment_submitted',$4)`, [req.user.schoolId, rows[0].id, req.user.id, JSON.stringify({ plan, amountKes: amount })]);
    return { ...rows[0], transactionCode };
  });

  if (darajaConfigured()) {
    try {
      const response = await requestDarajaTransactionStatus(created);
      await withTenantContext(req.tenant, client => client.query(`UPDATE subscription_payments SET status='verification_requested',
        daraja_conversation_id=$1,daraja_originator_conversation_id=$2 WHERE id=$3 AND status='pending'`,
        [response.ConversationID || null, response.OriginatorConversationID || null, created.id]));
      return res.status(202).json({ id: created.id, status: 'verification_requested', message: 'M-Pesa verification request sent to Safaricom. You can still request manual review if the callback is delayed.' });
    } catch (error) {
      await withTenantContext(req.tenant, client => client.query(`UPDATE subscription_payments SET status='manual_review',review_note=$1 WHERE id=$2`,
        [String(error.message).slice(0, 250), created.id]));
    }
  }
  res.status(201).json({ id: created.id, status: 'pending', message: 'Payment reference submitted for Super Admin verification.' });
}));

// Dashboard billing data
router.get('/dashboard', asyncHandler(async (req, res) => {
  if (isSuper(req)) {
    const data = await withSuperAdminContext(async client => {
      const [summary, byPlan, recent, schoolOverview, expiringSchools] = await Promise.all([
        client.query(`SELECT
          COUNT(*) FILTER (WHERE status IN ('pending','verification_requested','manual_review','amount_mismatch'))::int AS pending_count,
          COUNT(*) FILTER (WHERE status='verified')::int AS verified_count,
          COUNT(*) FILTER (WHERE status='rejected')::int AS rejected_count,
          COALESCE(SUM(expected_amount_kes) FILTER (WHERE status='verified'),0)::bigint AS verified_revenue_kes,
          COUNT(DISTINCT school_id) FILTER (WHERE status='verified')::int AS paying_schools
          FROM subscription_payments`),
        client.query(`SELECT plan,COUNT(*) FILTER (WHERE status='verified')::int AS verified_count,
          COALESCE(SUM(expected_amount_kes) FILTER (WHERE status='verified'),0)::bigint AS revenue_kes
          FROM subscription_payments GROUP BY plan ORDER BY plan`),
        client.query(`SELECT p.id,p.school_id,s.name AS school_name,p.plan,p.expected_amount_kes,p.status,
          p.verification_method,p.created_at,p.reviewed_at
          FROM subscription_payments p JOIN schools s ON s.admin_key=p.school_id
          ORDER BY p.created_at DESC LIMIT 12`),
        client.query(`SELECT COUNT(*)::int AS total_schools,
          COUNT(*) FILTER (WHERE active=true AND status='active' AND plan='trial' AND trial_ends_at>now())::int AS active_trials,
          COUNT(*) FILTER (WHERE active=true AND status='active' AND plan IN ('basic','premium') AND subscription_expires_at>now())::int AS active_paid,
          COUNT(*) FILTER (WHERE plan='trial' AND (status='trial_expired' OR trial_ends_at IS NULL OR trial_ends_at<=now()))::int AS expired_trials,
          COUNT(*) FILTER (WHERE plan IN ('basic','premium') AND (status<>'active' OR subscription_expires_at IS NULL OR subscription_expires_at<=now()))::int AS expired_paid,
          COUNT(*) FILTER (WHERE status='suspended' OR active=false)::int AS suspended_or_inactive,
          COUNT(*) FILTER (WHERE active=true AND status='active' AND
            CASE WHEN plan='trial' THEN trial_ends_at ELSE subscription_expires_at END > now() AND
            CASE WHEN plan='trial' THEN trial_ends_at ELSE subscription_expires_at END <= now()+interval '30 days')::int AS expiring_within_30_days,
          COALESCE((SELECT SUM(pp.monthly_price_kes) FROM schools ss
            JOIN subscription_plan_prices pp ON pp.plan=ss.plan
            WHERE ss.active=true AND ss.status='active' AND ss.plan IN ('basic','premium')
              AND ss.subscription_expires_at>now()),0)::bigint AS estimated_monthly_recurring_revenue_kes
          FROM schools`),
        client.query(`SELECT admin_key,name,plan,status,
          CASE WHEN plan='trial' THEN trial_ends_at ELSE subscription_expires_at END AS expires_at
          FROM schools WHERE active=true AND status='active'
            AND CASE WHEN plan='trial' THEN trial_ends_at ELSE subscription_expires_at END > now()
            AND CASE WHEN plan='trial' THEN trial_ends_at ELSE subscription_expires_at END <= now()+interval '30 days'
          ORDER BY expires_at ASC LIMIT 20`)
      ]);
      const overview = schoolOverview.rows[0] || {};
      const total = Number(overview.total_schools || 0);
      const paid = Number(overview.active_paid || 0);
      overview.paid_school_share = total ? Math.round((paid / total) * 1000) / 10 : 0;
      return {
        scope: 'platform', summary: summary.rows[0], byPlan: byPlan.rows,
        recentPayments: recent.rows, schoolOverview: overview, expiringSchools: expiringSchools.rows
      };
    });
    return res.json(data);
  }
  if (!req.user.schoolId || !['admin','principal'].includes(req.user.role)) throw fail('School Admin or Principal access required.', 403);
  const data = await withTenantContext(req.tenant, async client => {
    const { rows: schools } = await client.query(`SELECT admin_key,name,plan,status,trial_started_at,trial_ends_at,subscription_expires_at
      FROM schools WHERE admin_key=$1`, [req.user.schoolId]);
    if (!schools.length) throw fail('School subscription not found.', 404);
    const { rows: payments } = await client.query(`SELECT id,plan,expected_amount_kes,status,verification_method,created_at,reviewed_at,review_note
      FROM subscription_payments WHERE school_id=$1 ORDER BY created_at DESC LIMIT 8`, [req.user.schoolId]);
    return { scope: 'school', school: schools[0], payments };
  });
  res.json(data);
}));

router.get('/payments/pending', requireSuper, asyncHandler(async (req, res) => {
  const rows = await withSuperAdminContext(client => client.query(`SELECT p.id,p.school_id,s.name AS school_name,p.plan,p.expected_amount_kes,
    p.transaction_code_enc,p.status,p.verification_method,p.verified_amount_kes,p.verified_receipt,p.review_note,p.created_at
    FROM subscription_payments p JOIN schools s ON s.admin_key=p.school_id
    WHERE p.status IN ('pending','verification_requested','manual_review','amount_mismatch') ORDER BY p.created_at ASC`).then(r => r.rows));
  res.json(rows.map(row => { const code = decryptForSchool(row.school_id, row.transaction_code_enc); const { transaction_code_enc, ...safe } = row; return { ...safe, transactionCode: code }; }));
}));

router.patch('/payments/:id/review', requireSuper, asyncHandler(async (req, res) => {
  const decision = String(req.body.decision || '');
  const note = String(req.body.note || '').trim().slice(0, 500);
  if (!['approve','reject'].includes(decision)) throw fail('Decision must be approve or reject.');
  if (decision === 'approve' && note.length < 10) throw fail('For manual approval, record at least 10 characters of verification evidence (e.g. checked M-Pesa statement).');
  if (decision === 'reject' && note.length < 5) throw fail('Add a short reason for rejecting this payment.');
  const result = await withSuperAdminContext(async client => {
    const { rows } = await client.query('SELECT * FROM subscription_payments WHERE id=$1 FOR UPDATE', [req.params.id]);
    const payment = rows[0];
    if (!payment) throw fail('Payment request not found.', 404);
    if (['verified','rejected'].includes(payment.status)) throw fail('This payment has already been reviewed.', 409);
    if (decision === 'approve') {
      if (req.body.confirmedAmountKes !== payment.expected_amount_kes) throw fail('Confirmed payment amount must exactly match the configured plan price.');
      await activatePayment(client, payment, req.user.id, 'payment_manually_approved', note);
    } else {
      await client.query(`UPDATE subscription_payments SET status='rejected',reviewed_by=$1,reviewed_at=now(),review_note=$2 WHERE id=$3`, [req.user.id, note, payment.id]);
      await client.query(`INSERT INTO subscription_audit_events(school_id,payment_id,actor_user_id,event_type,event_data)
        VALUES($1,$2,$3,'payment_rejected',$4)`, [payment.school_id, payment.id, req.user.id, JSON.stringify({ decision: 'rejected' })]);
    }
    return { id: payment.id, status: decision === 'approve' ? 'verified' : 'rejected' };
  });
  res.json(result);
}));

router.put('/plans/:plan', requireSuper, asyncHandler(async (req, res) => {
  const plan = String(req.params.plan).toLowerCase();
  const amount = Number(req.body.monthlyPriceKes);
  if (!PLANS.has(plan) || !Number.isSafeInteger(amount) || amount < 1 || amount > 1_000_000) throw fail('Provide a valid plan and monthly price (KES 1–1,000,000).');
  const row = await withSuperAdminContext(async client => {
    const { rows } = await client.query(`INSERT INTO subscription_plan_prices(plan,monthly_price_kes,updated_at,updated_by)
      VALUES($1,$2,now(),$3) ON CONFLICT(plan) DO UPDATE SET monthly_price_kes=$2,updated_at=now(),updated_by=$3
      RETURNING plan,monthly_price_kes,updated_at`, [plan, amount, req.user.id]);
    await client.query(`INSERT INTO subscription_audit_events(school_id,actor_user_id,event_type,event_data)
      VALUES(NULL,$1,'plan_price_changed',$2)`, [req.user.id, JSON.stringify({ plan, monthlyPriceKes: amount })]);
    return rows[0];
  });
  res.json(row);
}));

// Daraja callbacks
callbackRouter.post('/daraja/:callbackToken/:paymentId/:kind', asyncHandler(async (req, res) => {
  const expected = process.env.DARAJA_CALLBACK_TOKEN || '';
  const supplied = String(req.params.callbackToken || '');
  if (!safeTokenEquals(supplied, expected)) return res.status(404).end();
  if (!['result','timeout'].includes(req.params.kind)) return res.status(404).end();
  const callback = req.body?.Result || req.body || {};
  const resultCode = Number(callback.ResultCode);
  await withSuperAdminContext(async client => {
    const { rows } = await client.query('SELECT * FROM subscription_payments WHERE id=$1 FOR UPDATE', [req.params.paymentId]);
    const payment = rows[0];
    if (!payment || ['verified','rejected'].includes(payment.status)) return;
    const conversationMatches = darajaConversationMatches(payment, callback);
    if (!conversationMatches) {
      await client.query(`UPDATE subscription_payments SET status='manual_review',review_note='Daraja callback conversation identifiers did not match the server request.' WHERE id=$1`, [payment.id]);
      await client.query(`INSERT INTO subscription_audit_events(school_id,payment_id,event_type,event_data) VALUES($1,$2,'daraja_callback_mismatch',$3)`,
        [payment.school_id, payment.id, JSON.stringify({ conversationMismatch: true })]);
      return;
    }
    if (req.params.kind === 'timeout' || resultCode !== 0) {
      await client.query(`UPDATE subscription_payments SET status='manual_review',review_note=$1 WHERE id=$2`,
        [String(callback.ResultDesc || 'Daraja verification timed out or failed.').slice(0,250), payment.id]);
      await client.query(`INSERT INTO subscription_audit_events(school_id,payment_id,event_type,event_data) VALUES($1,$2,'daraja_verification_inconclusive',$3)`,
        [payment.school_id, payment.id, JSON.stringify({ resultCode: Number.isFinite(resultCode) ? resultCode : null })]);
      return;
    }
    const rawParams = callback.ResultParameters?.ResultParameter;
    const params = Array.isArray(rawParams) ? rawParams : (rawParams ? [rawParams] : []);
    const pick = (...keys) => params.find(p => keys.includes(String(p.Key).toLowerCase()))?.Value;
    const amount = Number(pick('amount','transactionamount'));
    const receipt = normalizeCode(pick('receiptno','receipt number','receiptnumber','transactionreceipt'));
    const verificationMatches = darajaResultMatches({ resultCode, amount, receipt, expectedAmount: payment.expected_amount_kes, expectedCodeHash: payment.transaction_code_hash });
    if (!verificationMatches) {
      await client.query(`UPDATE subscription_payments SET status='amount_mismatch',verified_amount_kes=$1,verified_receipt=$2,
        review_note='Daraja result did not match expected amount and transaction code; manual review required.' WHERE id=$3`,
        [Number.isFinite(amount) ? amount : null, receipt ? encryptForSchool(payment.school_id, receipt) : null, payment.id]);
      await client.query(`INSERT INTO subscription_audit_events(school_id,payment_id,event_type,event_data) VALUES($1,$2,'daraja_mismatch',$3)`,
        [payment.school_id, payment.id, JSON.stringify({ amount: Number.isFinite(amount) ? amount : null, receiptPresent: !!receipt })]);
      return;
    }
    await client.query(`UPDATE subscription_payments SET verified_amount_kes=$1,verified_receipt=$2 WHERE id=$3`, [amount, encryptForSchool(payment.school_id, receipt), payment.id]);
    await activatePayment(client, payment, null, 'payment_automatically_verified');
  });
  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
}));

export { callbackRouter };
export default router;
