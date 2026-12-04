const http = require('node:http');
const crypto = require('node:crypto');
const { Pool } = require('pg');
const { loadConfig } = require('./config');
const { createOtpDelivery } = require('./otp');
const { normalizePhone, digest, codeDigest, equalHash } = require('./utils');
const { clientAddress, limit } = require('./auth-rate-limit');
const { createRedemptionAdapter } = require('./redemption-adapter');
const { validateGtin, normalizeChappiCode, normalizeProductName, lookupGs1Registry } = require('./gs1');

const config = loadConfig();
const pool = new Pool({ connectionString: config.databaseUrl });
const otpDelivery = createOtpDelivery(config);
const redemptionAdapter = createRedemptionAdapter(config);

function pinDigest(pin) {
  return crypto.createHmac('sha256', config.otpSecret).update(`chappi-pin:${pin}`).digest('hex');
}

function pinIsValid(pin) {
  return typeof pin === 'string' && /^\d{4}$/.test(pin);
}

function failure(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function bodyJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (Buffer.byteLength(body) > 16384) throw failure(413, 'Request is too large');
  }
  try {
    const parsed = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected object');
    return parsed;
  } catch {
    throw failure(400, 'Invalid JSON body');
  }
}

async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function authenticatedUser(req) {
  const match = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '');
  if (!match) throw failure(401, 'Please sign in');
  const result = await pool.query(
    'SELECT users.id, users.phone FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = $1 AND sessions.expires_at > now() AND users.deleted_at IS NULL',
    [digest(match[1])]
  );
  if (!result.rows[0]) throw failure(401, 'Session expired. Please sign in again');
  return { ...result.rows[0], tokenHash: digest(match[1]) };
}

async function authenticatedMerchant(req) {
  const match = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '');
  if (!match) throw failure(401, 'Merchant authentication required');
  const keyHash = digest(match[1]);
  const result = await pool.query('SELECT id FROM merchants WHERE api_key_hash = $1 AND active = true', [keyHash]);
  if (!result.rows[0]) throw failure(401, 'Invalid merchant credentials');
  return { ...result.rows[0], keyHash };
}

async function lockMerchant(client, merchant) {
  const result = await client.query('SELECT id FROM merchants WHERE id = $1 AND api_key_hash = $2 AND active = true FOR SHARE', [merchant.id, merchant.keyHash]);
  if (!result.rows.length) throw failure(401, 'Invalid merchant credentials');
}

async function getAccount(user) {
  let result;
  try {
    result = await pool.query(`
    SELECT
      COALESCE((SELECT SUM(half_points) FROM ledger_entries WHERE user_id = $1), 0)::text AS half_points,
      COALESCE(point_balance_kobo($1), 0)::text AS balance_kobo,
      EXISTS (
        SELECT 1 FROM ledger_entries_v2 l
        JOIN ledger_accounts a ON a.owner_user_id = $1 AND a.account_type = 'shopper'
        WHERE l.credit_account_id = a.id OR l.debit_account_id = a.id
      ) AS has_v2_entries,
      (SELECT streak FROM checkins WHERE user_id = $1 AND checkin_date >= (now() AT TIME ZONE 'Africa/Lagos')::date - 1 ORDER BY checkin_date DESC LIMIT 1) AS streak,
      EXISTS (SELECT 1 FROM checkins WHERE user_id = $1 AND checkin_date = (now() AT TIME ZONE 'Africa/Lagos')::date) AS checked_in_today,
      (SELECT COUNT(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL)::text AS unread_count,
      (SELECT name FROM users WHERE id = $1) AS name,
      (SELECT home_area FROM users WHERE id = $1) AS home_area,
      (SELECT consent_at FROM users WHERE id = $1) AS consent_at,
      (SELECT consent_policy_version FROM users WHERE id = $1) AS consent_policy_version,
      (SELECT profile_completed_at FROM users WHERE id = $1) AS profile_completed_at,
      (SELECT last_login_at FROM users WHERE id = $1) AS last_login_at
    `, [user.id]);
  } catch (error) {
    if (error.code === 'P0001' && error.message === 'Points balance requires credit-lot reconciliation') {
      throw failure(503, 'Points balance is unavailable pending ledger reconciliation');
    }
    throw error;
  }
  const row = result.rows[0];
  return {
    phone: user.phone,
    name: row.name || null,
    homeArea: row.home_area || null,
    consentAt: row.consent_at,
    consentPolicyVersion: row.consent_policy_version || null,
    profileCompletedAt: row.profile_completed_at,
    lastLoginAt: row.last_login_at,
    points: row.has_v2_entries ? Number(row.balance_kobo) / 100 : 0,
    streak: row.streak || 0,
    checkedInToday: row.checked_in_today,
    unreadCount: Number(row.unread_count)
  };
}

async function requestCode(phone) {
  if (config.otpProvider === 'disabled') throw failure(503, 'Phone verification is not configured');
  await transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [phone]);
    const previous = await client.query('SELECT requested_at > now() - interval \'60 seconds\' AS recent FROM verification_codes WHERE phone = $1', [phone]);
    if (previous.rows[0]?.recent) throw failure(429, 'Please wait one minute before requesting another code');
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    await client.query(`
      INSERT INTO verification_codes (phone, code_hash, expires_at, requested_at, attempts)
      VALUES ($1, $2, now() + interval '10 minutes', now(), 0)
      ON CONFLICT (phone) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, requested_at = now(), attempts = 0
    `, [phone, codeDigest(config.otpSecret, phone, code)]);
    await otpDelivery.send(phone, code);
  });
}

async function verifyCode(phone, code) {
  return transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [phone]);
    const result = await client.query('SELECT code_hash, attempts, expires_at > now() AS valid FROM verification_codes WHERE phone = $1 FOR UPDATE', [phone]);
    const entry = result.rows[0];
    if (!entry || !entry.valid || entry.attempts >= 5) return null;
    if (!equalHash(entry.code_hash, codeDigest(config.otpSecret, phone, code))) {
      await client.query('UPDATE verification_codes SET attempts = attempts + 1 WHERE phone = $1', [phone]);
      return null;
    }
    await client.query('DELETE FROM verification_codes WHERE phone = $1', [phone]);
    const user = await client.query(`
      INSERT INTO users (phone, last_login_at)
      VALUES ($1, now())
      ON CONFLICT (phone) DO UPDATE SET
        last_login_at = now(),
        deleted_at = NULL,
        account_deleted_at = NULL,
        phone = EXCLUDED.phone
      WHERE users.deleted_at IS NULL
      RETURNING id
    `, [phone]);
    if (!user.rows.length) {
      const created = await client.query('INSERT INTO users (phone, last_login_at) VALUES ($1, now()) RETURNING id', [phone]);
      user.rows = created.rows;
    }
    const token = crypto.randomBytes(32).toString('hex');
    await client.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval \'30 days\')', [digest(token), user.rows[0].id]);
    return token;
  });
}

async function issuePurchase(merchant, reference, amountKobo) {
  return transaction(async client => {
    await lockMerchant(client, merchant);
    await client.query(`
      INSERT INTO purchases (merchant_id, external_reference, amount_kobo)
      VALUES ($1, $2, $3) ON CONFLICT (merchant_id, external_reference) DO NOTHING
    `, [merchant.id, reference, amountKobo]);
    const result = await client.query(`
      SELECT id, amount_kobo::text, claimed_by_user_id, reversed_at, expires_at, expires_at > now() AS valid
      FROM purchases WHERE merchant_id = $1 AND external_reference = $2 FOR UPDATE
    `, [merchant.id, reference]);
    const purchase = result.rows[0];
    if (Number(purchase.amount_kobo) !== amountKobo) throw failure(409, 'Reference already exists with a different amount');
    if (purchase.reversed_at) throw failure(409, 'Purchase has been reversed');
    if (purchase.claimed_by_user_id) throw failure(409, 'Purchase has already been claimed');
    if (!purchase.valid) throw failure(410, 'Purchase QR has expired');
    const token = crypto.randomBytes(32).toString('hex');
    await client.query('INSERT INTO purchase_qr_tokens (token_hash, purchase_id) VALUES ($1, $2)', [digest(token), purchase.id]);
    return { qrPayload: `chappi:purchase:${token}`, expiresAt: purchase.expires_at };
  });
}

async function issueSaleQr(merchant, reference, channel, lines) {
  if (!reference || !/^[A-Za-z0-9._:-]{1,128}$/.test(reference)) throw failure(400, 'Invalid transaction reference');
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > 500) throw failure(400, 'Sale must contain 1 to 500 product lines');
  if (!['in_store', 'pickup', 'delivery'].includes(channel)) throw failure(400, 'Invalid sale channel');

  return transaction(async client => {
    await lockMerchant(client, merchant);
    let amountKobo = 0;
    for (const line of lines) {
      if (!line || !Number.isSafeInteger(line.productId) || line.productId <= 0) throw failure(400, 'Invalid sale product');
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) throw failure(400, 'Sale quantities must be positive integers');
      if (!Number.isSafeInteger(line.unitPriceKobo) || line.unitPriceKobo < 0) throw failure(400, 'Invalid sale unit price');
      const product = await client.query('SELECT id, gtin, name FROM master_products WHERE id = $1 AND status = $2', [line.productId, 'active']);
      if (!product.rows.length) throw failure(404, 'Sale product is not active in the catalogue');
      line._product = product.rows[0];
      line._lineTotal = line.quantity * line.unitPriceKobo;
      if (!Number.isSafeInteger(line._lineTotal) || amountKobo + line._lineTotal > Number.MAX_SAFE_INTEGER) throw failure(400, 'Sale total is too large');
      amountKobo += line._lineTotal;
    }

    const merchantRow = await client.query('SELECT points_rate_basis_points FROM merchants WHERE id = $1 FOR SHARE', [merchant.id]);
    const rate = merchantRow.rows[0].points_rate_basis_points;
    if (!Number.isSafeInteger(rate) || rate < 50 || rate > 500) throw failure(409, 'Merchant points rate is outside the 0.5% to 5% launch range');

    const sale = await client.query(`
      INSERT INTO sales (
        external_reference, merchant_id, channel, verification_method,
        status, amount_kobo, merchant_points_rate_basis_points,
        expires_at
      )
      VALUES ($1, $2, $3, 'sale_qr', 'pending', $4, $5, now() + interval '15 minutes')
      ON CONFLICT (merchant_id, external_reference) DO NOTHING
      RETURNING id, expires_at
    `, [reference, merchant.id, channel, amountKobo, rate]);

    let saleRow;
    if (sale.rows.length) saleRow = sale.rows[0];
    else {
      const existing = await client.query(`
        SELECT id, amount_kobo::text, status, expires_at
        FROM sales WHERE merchant_id = $1 AND external_reference = $2 FOR UPDATE
      `, [merchant.id, reference]);
      saleRow = existing.rows[0];
      if (!saleRow || Number(saleRow.amount_kobo) !== amountKobo) throw failure(409, 'Reference already exists with a different amount');
      if (saleRow.status === 'reversed') throw failure(409, 'Sale has been reversed');
      if (saleRow.status === 'verified') throw failure(409, 'Sale has already been claimed');
    }

    if (sale.rows.length) {
      for (const line of lines) {
        await client.query(`
          INSERT INTO sale_lines (
            sale_id, product_id, quantity, unit_price_kobo,
            line_total_kobo, gtin_snapshot, name_snapshot
          ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        `, [saleRow.id, line.productId, line.quantity, line.unitPriceKobo,
          line._lineTotal, line._product.gtin, line._product.name]);
      }
    }

    await client.query('DELETE FROM sale_qr_tokens WHERE sale_id = $1', [saleRow.id]);
    const token = crypto.randomBytes(32).toString('hex');
    await client.query('INSERT INTO sale_qr_tokens (token_hash, sale_id, expires_at) VALUES ($1, $2, $3)', [digest(token), saleRow.id, saleRow.expires_at]);
    return { qrPayload: `chappi:sale:${token}`, expiresAt: saleRow.expires_at };
  });
}

async function applyVerifiedCampaigns(client, sale, user, lines) {
  for (const line of lines.rows) {
    if (!line.product_id) continue;
    const campaigns = await client.query(`
      SELECT c.*, p.name AS product_name
      FROM campaigns c JOIN master_products p ON p.id = c.product_id
      WHERE c.product_id = $1 AND c.status = 'active'
        AND (c.starts_at IS NULL OR c.starts_at <= now())
        AND (c.ends_at IS NULL OR c.ends_at >= now())
        AND c.wallet_kobo > 0
      ORDER BY c.id
    `, [line.product_id]);

    for (const campaign of campaigns.rows) {
      const daily = await client.query(`
        SELECT COALESCE(SUM(units), 0)::text AS units
        FROM campaign_claim_events
        WHERE campaign_id = $1 AND user_id = $2
          AND created_at >= date_trunc('day', now())
          AND status IN ('pending', 'verified')
      `, [campaign.id, user.id]);
      const weekly = await client.query(`
        SELECT COALESCE(SUM(units), 0)::text AS units
        FROM campaign_claim_events
        WHERE campaign_id = $1 AND user_id = $2
          AND created_at >= now() - interval '7 days'
          AND status IN ('pending', 'verified')
      `, [campaign.id, user.id]);
      const sharedStores = await client.query(`
        SELECT COUNT(DISTINCT merchant_id)::text AS stores
        FROM campaign_claim_events
        WHERE user_id = $1 AND created_at >= date_trunc('day', now())
          AND status IN ('pending', 'verified')
      `, [user.id]);
      const priorUnits = Number(daily.rows[0].units);
      const priorWeek = Number(weekly.rows[0].units);
      const remainingDaily = Math.max(0, 3 - priorUnits);
      const remainingWeekly = Math.max(0, 10 - priorWeek);
      const rewardedUnits = Math.min(Number(line.quantity), remainingDaily, remainingWeekly);

      if (rewardedUnits <= 0 || Number(sharedStores.rows[0].stores) >= 2) continue;

      const shopperKobo = Math.max(0, Number(campaign.rewards?.shopperKobo || 0) * rewardedUnits);
      const merchantKobo = Math.max(0, Number(campaign.rewards?.merchantKobo || 0) * rewardedUnits);
      const totalCost = shopperKobo + merchantKobo;
      if (totalCost <= 0 || totalCost > Number(campaign.wallet_kobo)) continue;

      const brandAccount = await client.query(`
        INSERT INTO ledger_accounts (account_type, owner_brand_id, name)
        VALUES ('brand', $1, $2)
        ON CONFLICT (owner_brand_id) DO UPDATE SET name = EXCLUDED.name
        RETURNING id
      `, [campaign.brand_id, `Brand ${campaign.brand_id}`]);
      const shopperAccount = await client.query('SELECT id FROM ledger_accounts WHERE account_type = $1 AND owner_user_id = $2', ['shopper', user.id]);
      const merchantAccount = await client.query(`
        INSERT INTO ledger_accounts (account_type, owner_merchant_id, name)
        VALUES ('merchant', $1, $2)
        ON CONFLICT (owner_merchant_id) DO UPDATE SET name = EXCLUDED.name
        RETURNING id
      `, [sale.merchant_id, sale.merchant_name]);

      if (shopperKobo > 0 && shopperAccount.rows.length) {
        await client.query(`
          INSERT INTO ledger_entries_v2 (
            debit_account_id, credit_account_id, amount_kobo,
            source_type, source_id, funder_type, funder_id,
            expires_at, idempotency_key
          ) VALUES ($1, $2, $3, 'campaign', $4, 'brand', $5, now() + interval '12 months', $6)
        `, [brandAccount.rows[0].id, shopperAccount.rows[0].id, shopperKobo,
          String(sale.id), campaign.brand_id, `campaign:${campaign.id}:sale:${sale.id}:shopper`]);
      }
      if (merchantKobo > 0 && merchantAccount.rows.length) {
        await client.query(`
          INSERT INTO ledger_entries_v2 (
            debit_account_id, credit_account_id, amount_kobo,
            source_type, source_id, funder_type, funder_id,
            expires_at, idempotency_key
          ) VALUES ($1, $2, $3, 'campaign', $4, 'brand', $5, now() + interval '12 months', $6)
        `, [brandAccount.rows[0].id, merchantAccount.rows[0].id, merchantKobo,
          String(sale.id), campaign.brand_id, `campaign:${campaign.id}:sale:${sale.id}:merchant`]);
      }

      await client.query(`UPDATE campaigns SET wallet_kobo = wallet_kobo - $2, updated_at = now() WHERE id = $1`, [campaign.id, totalCost]);
      await client.query(`
        INSERT INTO campaign_wallet_transactions (
          campaign_id, amount_kobo, transaction_type, source_type, source_id
        ) VALUES ($1, $2, 'reward', 'sale', $3)
      `, [campaign.id, totalCost, String(sale.id)]);
      await client.query(`
        INSERT INTO campaign_claim_events (
          campaign_id, sale_id, user_id, merchant_id, product_id,
          units, shopper_points_kobo, merchant_points_kobo, status, fraud_flags
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'verified', '[]'::jsonb)
      `, [campaign.id, sale.id, user.id, sale.merchant_id, line.product_id,
        rewardedUnits, shopperKobo, merchantKobo]);
    }
  }
}

async function claimSale(user, qrPayload) {
  const match = /^chappi:sale:([a-f0-9]{64})$/.exec(qrPayload);
  if (!match) throw failure(400, 'This is not a valid Chappi sale QR code');

  return transaction(async client => {
    const result = await client.query(`
      SELECT s.id, s.amount_kobo::text, s.status, s.expires_at,
             s.merchant_points_rate_basis_points, m.id AS merchant_id, m.name AS merchant_name
      FROM sale_qr_tokens q
      JOIN sales s ON s.id = q.sale_id
      JOIN merchants m ON m.id = s.merchant_id
      WHERE q.token_hash = $1 AND m.active = true AND q.expires_at > now()
      FOR UPDATE OF s
    `, [digest(match[1])]);
    const sale = result.rows[0];
    if (!sale) throw failure(404, 'Sale QR not found or expired');
    if (sale.status === 'reversed') throw failure(409, 'Sale has been reversed');
    if (sale.status === 'verified') throw failure(409, 'Sale QR has already been claimed');

    const rewardKobo = Math.floor(Number(sale.amount_kobo) * sale.merchant_points_rate_basis_points / 10000);
    const rewardPoints = rewardKobo / 100;

    const merchantAccount = await client.query(`
      INSERT INTO ledger_accounts (account_type, owner_merchant_id, name)
      VALUES ('merchant', $1, $2)
      ON CONFLICT (owner_merchant_id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `, [sale.merchant_id, sale.merchant_name]);
    const shopperAccount = await client.query('SELECT id FROM ledger_accounts WHERE account_type = $1 AND owner_user_id = $2', ['shopper', user.id]);
    if (!shopperAccount.rows.length) throw new Error('Shopper ledger account missing');

    if (rewardKobo > 0) {
      await client.query(`
        INSERT INTO ledger_entries_v2 (
          debit_account_id, credit_account_id, amount_kobo,
          source_type, source_id, funder_type, funder_id, expires_at
        ) VALUES ($1, $2, $3, 'sale', $4, 'merchant', $5, now() + interval '12 months')
      `, [merchantAccount.rows[0].id, shopperAccount.rows[0].id,
        rewardKobo, String(sale.id), String(sale.merchant_id)]);
    }

    await client.query(`
      UPDATE sales
      SET customer_user_id = $1, status = 'verified', merchant_reward_kobo = $2,
          verified_at = now(), verification_method = 'sale_qr'
      WHERE id = $3
    `, [user.id, rewardKobo, sale.id]);

    const lines = await client.query('SELECT product_id, quantity FROM sale_lines WHERE sale_id = $1', [sale.id]);
    await applyVerifiedCampaigns(client, { ...sale, merchant_name: sale.merchant_name }, user, lines);

    for (const line of lines.rows) {
      await client.query(`
        UPDATE store_offers
        SET stock_count = GREATEST(stock_count - $2, 0), updated_at = now()
        WHERE merchant_id = $1 AND product_id = $3
      `, [sale.merchant_id, line.quantity, line.product_id]);
    }

    await client.query(`
      INSERT INTO notifications (user_id, title, message)
      VALUES ($1, 'Purchase verified', $2)
    `, [user.id, `You earned ${rewardPoints.toLocaleString('en-NG')} points at ${sale.merchant_name}.`]);

    return { awarded: rewardPoints, merchantName: sale.merchant_name };
  });
}

async function claimPurchase(user, qrPayload) {
  if (typeof qrPayload === 'string' && qrPayload.startsWith('chappi:sale:')) {
    throw failure(503, 'Sale rewards are unavailable until funding and ledger reconciliation are connected');
  }
  throw failure(410, 'Amount-only purchase QR codes are retired. Scan a Chappi sale QR with product lines.');
  /* Legacy purchase fallback removed; this block is unreachable. */
  const match = /^chappi:purchase:([a-f0-9]{64})$/.exec(qrPayload);
  if (!match) throw failure(400, 'This is not a valid Chappi purchase QR code');
  return transaction(async client => {
    const merchant = await client.query(`
      SELECT m.id FROM purchase_qr_tokens q JOIN purchases p ON p.id = q.purchase_id
      JOIN merchants m ON m.id = p.merchant_id
      WHERE q.token_hash = $1 AND m.active = true FOR SHARE OF m
    `, [digest(match[1])]);
    if (!merchant.rows.length) throw failure(404, 'Purchase QR not found');
    const result = await client.query(`
      SELECT p.id, p.amount_kobo::text, p.claimed_by_user_id, p.reversed_at, p.expires_at > now() AS valid, m.name
      FROM purchase_qr_tokens q JOIN purchases p ON p.id = q.purchase_id
      JOIN merchants m ON m.id = p.merchant_id
      WHERE q.token_hash = $1 AND m.active = true FOR UPDATE OF p
    `, [digest(match[1])]);
    const purchase = result.rows[0];
    if (!purchase) throw failure(404, 'Purchase QR not found');
    if (purchase.reversed_at) throw failure(409, 'Purchase has been reversed');
    if (purchase.claimed_by_user_id) throw failure(409, 'Purchase has already been claimed');
    if (!purchase.valid) throw failure(410, 'Purchase QR has expired');
    const points = Math.floor(Number(purchase.amount_kobo) / 1000);
    const entry = await client.query('INSERT INTO ledger_entries (user_id, half_points, description) VALUES ($1, $2, $3) RETURNING id', [user.id, points * 2, `Purchase at ${purchase.name}`]);
    await client.query('UPDATE purchases SET claimed_by_user_id = $1, ledger_entry_id = $2 WHERE id = $3', [user.id, entry.rows[0].id, purchase.id]);
    await client.query('INSERT INTO notifications (user_id, title, message) VALUES ($1, $2, $3)', [user.id, 'Purchase verified', `You earned ${points} points at ${purchase.name}.`]);
    return { awarded: points, merchantName: purchase.name };
  });
}

async function reverseSale(merchant, reference) {
  return transaction(async client => {
    await lockMerchant(client, merchant);
    const sale = await client.query(`
      SELECT id, customer_user_id, status, merchant_reward_kobo::text, merchant_id
      FROM sales WHERE merchant_id = $1 AND external_reference = $2 FOR UPDATE
    `, [merchant.id, reference]);
    const row = sale.rows[0];
    if (!row) throw failure(404, 'Sale not found');
    if (row.status === 'reversed') return { message: 'Sale already reversed' };
    if (row.status === 'verified') {
      throw failure(503, 'Verified sale reversals are unavailable pending ledger reconciliation');
    }

    if (row.status === 'verified' && row.customer_user_id) {
      const shopperAccount = await client.query('SELECT id FROM ledger_accounts WHERE account_type = $1 AND owner_user_id = $2', ['shopper', row.customer_user_id]);
      const merchantAccount = await client.query('SELECT id FROM ledger_accounts WHERE account_type = $1 AND owner_merchant_id = $2', ['merchant', row.merchant_id]);
      const rewardKobo = Number(row.merchant_reward_kobo || 0);
      if (rewardKobo > 0 && shopperAccount.rows.length && merchantAccount.rows.length) {
        await client.query(`
          INSERT INTO ledger_entries_v2 (
            debit_account_id, credit_account_id, amount_kobo,
            source_type, source_id, funder_type, funder_id, expires_at
          ) VALUES ($1, $2, $3, 'refund', $4, 'merchant', $5, NULL)
        `, [shopperAccount.rows[0].id, merchantAccount.rows[0].id,
          rewardKobo, String(row.id), String(row.merchant_id)]);
        await client.query(`
          INSERT INTO notifications (user_id, title, message)
          VALUES ($1, 'Purchase reversed', 'Points earned from a refunded purchase have been reversed.')
        `, [row.customer_user_id]);
      }
    }

    await client.query("UPDATE sales SET status = 'reversed', reversed_at = now() WHERE id = $1", [row.id]);

    const lines = await client.query('SELECT product_id, quantity FROM sale_lines WHERE sale_id = $1', [row.id]);
    for (const line of lines.rows) {
      await client.query(`
        UPDATE store_offers SET stock_count = stock_count + $2, updated_at = now()
        WHERE merchant_id = $1 AND product_id = $3
      `, [row.merchant_id, line.quantity, line.product_id]);
    }
    return { message: 'Sale reversed' };
  });
}

async function reversePurchase(merchant, reference) {
  return transaction(async client => {
    await lockMerchant(client, merchant);
    const result = await client.query(`
      SELECT id, claimed_by_user_id, ledger_entry_id, reversed_at
      FROM purchases WHERE merchant_id = $1 AND external_reference = $2 FOR UPDATE
    `, [merchant.id, reference]);
    const purchase = result.rows[0];
    if (!purchase) throw failure(404, 'Purchase not found');
    if (purchase.reversed_at) return { message: 'Purchase already reversed' };
    let reversalId = null;
    if (purchase.claimed_by_user_id) {
      const original = await client.query('SELECT half_points FROM ledger_entries WHERE id = $1 AND user_id = $2', [purchase.ledger_entry_id, purchase.claimed_by_user_id]);
      if (!original.rows.length) throw new Error('Claimed purchase has no matching ledger entry');
      const entry = await client.query('INSERT INTO ledger_entries (user_id, half_points, description) VALUES ($1, -$2::bigint, $3) RETURNING id', [purchase.claimed_by_user_id, original.rows[0].half_points, 'Purchase refund']);
      reversalId = entry.rows[0].id;
      await client.query('INSERT INTO notifications (user_id, title, message) VALUES ($1, $2, $3)', [purchase.claimed_by_user_id, 'Purchase reversed', 'Points earned from a refunded purchase have been reversed.']);
    }
    await client.query('UPDATE purchases SET reversed_at = now(), reversal_ledger_entry_id = $1 WHERE id = $2', [reversalId, purchase.id]);
    return { message: 'Purchase reversed' };
  });
}

function safeNumber(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new Error('Amount exceeds supported range');
  return number;
}

async function shoppingList(user) {
  const result = await pool.query(`
    SELECT p.id::text, p.name, p.price_kobo::text, p.active, i.quantity
    FROM shopping_list_items i JOIN products p ON p.id = i.product_id
    WHERE i.user_id = $1 ORDER BY p.name, p.id
  `, [user.id]);
  const items = result.rows.map(row => ({ id: row.id, name: row.name, priceKobo: safeNumber(row.price_kobo), available: row.active, quantity: row.quantity }));
  const total = result.rows.reduce((sum, row) => sum + BigInt(row.price_kobo) * BigInt(row.quantity), 0n);
  const estimate = items.some(item => !item.available) ? null : {
    totalKobo: safeNumber(total),
    points: safeNumber(total / 1000n),
  };
  return { items, estimate };
}

async function route(req, res) {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (req.method === 'GET' && path === '/health') {
    await pool.query('SELECT 1');
    return send(res, 200, { status: 'ok' });
  }
  if (req.method === 'POST' && path === '/auth/request-code') {
    await limit(pool, config.otpSecret, 'request', 'ip', clientAddress(req, config.trustedProxyIp), 20);
    const body = await bodyJson(req);
    const phone = normalizePhone(body.phone);
    if (!phone) throw failure(400, 'Enter a valid Nigerian mobile number');
    await limit(pool, config.otpSecret, 'request', 'phone', phone, 5);
    await requestCode(phone);
    return send(res, 200, { message: 'Verification code requested' });
  }
  if (req.method === 'POST' && path === '/auth/verify-code') {
    if (config.otpProvider === 'disabled') throw failure(503, 'Phone verification is not configured');
    await limit(pool, config.otpSecret, 'verify', 'ip', clientAddress(req, config.trustedProxyIp), 60);
    const body = await bodyJson(req);
    const phone = normalizePhone(body.phone);
    if (!phone || typeof body.code !== 'string' || !/^\d{6}$/.test(body.code)) throw failure(400, 'Enter a valid phone number and six-digit code');
    await limit(pool, config.otpSecret, 'verify', 'phone', phone, 20);
    const token = await verifyCode(phone, body.code);
    if (!token) throw failure(401, 'Invalid or expired verification code');
    return send(res, 200, { token });
  }
  if (req.method === 'POST' && path === '/merchant/purchases') {
    throw failure(410, 'Amount-only purchases are retired. Use POST /merchant/sales with canonical product lines.');
  }
  if (req.method === 'POST' && path === '/ops/payouts/generate') {
    if (!config.opsSecret || req.headers['x-chappi-ops-secret'] !== config.opsSecret) throw failure(403, 'Operator secret is required');
    const body = await bodyJson(req);
    if (!Number.isSafeInteger(body.merchantId) || body.merchantId <= 0) throw failure(400, 'Invalid merchant');
    const result = await transaction(async client => {
      await client.query(`
        INSERT INTO payouts (merchant_id, period_start, period_end, gross_kobo, fees_kobo, held_kobo, net_kobo, status)
        SELECT m.id,
               COALESCE(date_trunc('day', now()) - interval '1 day', now()),
               date_trunc('day', now()),
               COALESCE(SUM(CASE WHEN s.status = 'verified' THEN s.amount_kobo ELSE 0 END), 0),
               COALESCE(SUM(CASE WHEN s.status = 'verified' THEN s.amount_kobo * 5 / 1000 ELSE 0 END), 0),
               COALESCE(SUM(CASE WHEN s.status = 'verified' AND s.verified_at > now() - interval '7 days' THEN s.merchant_reward_kobo ELSE 0 END), 0),
               COALESCE(SUM(CASE WHEN s.status = 'verified' THEN s.amount_kobo ELSE 0 END) -
                        SUM(CASE WHEN s.status = 'verified' THEN s.amount_kobo * 5 / 1000 ELSE 0 END), 0),
               'pending'
        FROM merchants m LEFT JOIN sales s ON s.merchant_id = m.id
        WHERE m.id = $1 AND s.status = 'verified'
        GROUP BY m.id
        ON CONFLICT DO NOTHING
        RETURNING id::text
      `, [body.merchantId]);
      const payout = result.rows[0];
      if (!payout) throw failure(409, 'Payout already exists or no verified sales are available');
      return payout;
    });
    return send(res, 200, { payout: result });
  }
  if (req.method === 'GET' && path === '/merchant/payouts') {
    const merchant = await authenticatedMerchant(req);
    const result = await pool.query(`
      SELECT id::text, period_start, period_end, gross_kobo::text, fees_kobo::text,
             held_kobo::text, net_kobo::text, bank_reference, status, paid_at
      FROM payouts WHERE merchant_id = $1 ORDER BY period_start DESC LIMIT 100
    `, [merchant.id]);
    return send(res, 200, { payouts: result.rows });
  }
  if (req.method === 'POST' && path === '/merchant/offers') {
    const merchant = await authenticatedMerchant(req);
    const body = await bodyJson(req);
    if (!Number.isSafeInteger(body.productId) || body.productId <= 0) throw failure(400, 'Invalid catalogue product');
    if (!Number.isSafeInteger(body.priceKobo) || body.priceKobo <= 0) throw failure(400, 'Offer price must be a positive safe integer in kobo');
    if (!Number.isSafeInteger(body.stockCount) || body.stockCount < 0) throw failure(400, 'Stock count must be a non-negative integer');
    const result = await pool.query(`
      INSERT INTO store_offers (merchant_id, product_id, price_kobo, stock_count, last_confirmed_at)
      SELECT $1, id, $3, $4, now() FROM master_products WHERE id = $2 AND status = 'active'
      ON CONFLICT (merchant_id, product_id) DO UPDATE SET
        price_kobo = EXCLUDED.price_kobo,
        stock_count = EXCLUDED.stock_count,
        last_confirmed_at = now(),
        hidden_reason = NULL,
        active = true,
        updated_at = now()
      RETURNING id::text, price_kobo::text, stock_count::text, last_confirmed_at
    `, [merchant.id, body.productId, body.priceKobo, body.stockCount]);
    if (!result.rows.length) throw failure(404, 'Catalogue product is unavailable');
    return send(res, 200, { offer: result.rows[0] });
  }
  if (req.method === 'POST' && /^\/merchant\/offers\/([1-9]\d*)\/confirm$/.test(path)) {
    const merchant = await authenticatedMerchant(req);
    const offerId = Number(path.match(/^\/merchant\/offers\/([1-9]\d*)\/confirm$/)[1]);
    const body = await bodyJson(req);
    if (!Number.isSafeInteger(body.stockCount) || body.stockCount < 0) throw failure(400, 'Stock count must be a non-negative integer');
    const result = await pool.query(`
      UPDATE store_offers SET
        stock_count = $3,
        last_confirmed_at = now(),
        stock_check_required_at = NULL,
        hidden_reason = NULL,
        active = true,
        updated_at = now()
      WHERE id = $1 AND merchant_id = $2
      RETURNING id::text, stock_count::text, last_confirmed_at
    `, [offerId, merchant.id, body.stockCount]);
    if (!result.rows.length) throw failure(404, 'Offer not found');
    return send(res, 200, { offer: result.rows[0] });
  }
  if (req.method === 'POST' && path === '/merchant/sales') {
    const merchant = await authenticatedMerchant(req);
    const body = await bodyJson(req);
    return send(res, 200, await issueSaleQr(
      merchant,
      body.reference,
      body.channel || 'in_store',
      body.lines
    ));
  }
  if (req.method === 'POST' && path === '/merchant/sales/reverse') {
    const merchant = await authenticatedMerchant(req);
    const body = await bodyJson(req);
    if (typeof body.reference !== 'string') throw failure(400, 'Invalid transaction reference');
    return send(res, 200, await reverseSale(merchant, body.reference));
  }
  if (req.method === 'POST' && path === '/merchant/purchases/reverse') {
    throw failure(410, 'Amount-only reversals are retired. Use POST /merchant/sales/reverse with a canonical sale reference.');
  }
  if (req.method === 'POST' && path === '/catalogue/lookup') {
    const body = await bodyJson(req);
    const gtin = typeof body.gtin === 'string' ? body.gtin.trim() : null;
    const chappiCode = normalizeChappiCode(body.chappiCode);
    if (!gtin && !chappiCode) throw failure(400, 'Provide a GTIN or Chappi code');

    if (gtin) {
      const validation = validateGtin(gtin);
      if (!validation.valid) throw failure(400, validation.reason);
      const local = await pool.query(`
        SELECT id::text, gtin, chappi_code, brand, name, size, unit, category, photos,
               status, registry_status, registry_reference
        FROM master_products WHERE gtin = $1 LIMIT 1
      `, [gtin]);
      if (local.rows.length) return send(res, 200, { found: true, source: 'master_catalogue', product: local.rows[0] });

      let registry;
      try { registry = await lookupGs1Registry(gtin, config); }
      catch (error) { return send(res, 503, { found: false, source: 'gs1_registry', error: error.message }); }
      return send(res, 200, {
        found: registry.verified,
        source: 'gs1_registry',
        registryAvailable: registry.available,
        product: registry.verified ? registry.record : null,
      });
    }

    const local = await pool.query(`
      SELECT id::text, gtin, chappi_code, brand, name, size, unit, category, photos,
             status, registry_status, registry_reference
      FROM master_products WHERE chappi_code = $1 LIMIT 1
    `, [chappiCode]);
    return send(res, 200, { found: local.rows.length > 0, source: 'master_catalogue', product: local.rows[0] || null });
  }
  if (req.method === 'POST' && path === '/merchant/catalogue/review') {
    const merchant = await authenticatedMerchant(req);
    const body = await bodyJson(req);
    const name = normalizeProductName(body.name);
    if (!name) throw failure(400, 'Product name is required and must be 2 to 160 characters');

    let gtin = typeof body.gtin === 'string' ? body.gtin.trim() : null;
    let chappiCode = normalizeChappiCode(body.chappiCode);
    if (gtin) {
      const validation = validateGtin(gtin);
      if (!validation.valid) throw failure(400, validation.reason);
      const existing = await pool.query('SELECT id::text FROM master_products WHERE gtin = $1 LIMIT 1', [gtin]);
      if (existing.rows.length) throw failure(409, 'This GTIN already exists in the master catalogue');
    } else {
      chappiCode = chappiCode || `CHP-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
    }

    if (chappiCode) {
      const existingCode = await pool.query('SELECT id::text FROM master_products WHERE chappi_code = $1 LIMIT 1', [chappiCode]);
      if (existingCode.rows.length) throw failure(409, 'This Chappi code already exists in the master catalogue');
    }

    const photos = Array.isArray(body.photos) ? body.photos.filter(photo => typeof photo === 'string' && /^https?:\/\//.test(photo)).slice(0, 10) : [];
    const sourceType = gtin ? 'merchant_scan' : 'unbarcoded';
    const result = await pool.query(`
      INSERT INTO catalogue_review_items (
        merchant_id, gtin, chappi_code, name, brand, size, unit, category,
        photos, source_type, reason, review_sla_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, now() + interval '24 hours')
      RETURNING id::text, status, submitted_at, review_sla_at
    `, [merchant.id, gtin, chappiCode, name,
      typeof body.brand === 'string' ? body.brand.trim().slice(0, 100) : null,
      typeof body.size === 'string' ? body.size.trim().slice(0, 50) : null,
      typeof body.unit === 'string' ? body.unit.trim().slice(0, 30) : null,
      typeof body.category === 'string' ? body.category.trim().slice(0, 100) : null,
      JSON.stringify(photos), sourceType,
      typeof body.reason === 'string' ? body.reason.trim().slice(0, 240) : 'Merchant submitted a catalogue item']);
    return send(res, 201, { review: result.rows[0] });
  }
  if (req.method === 'GET' && path === '/ops/catalogue/reviews') {
    if (!config.opsSecret || req.headers['x-chappi-ops-secret'] !== config.opsSecret) throw failure(403, 'Catalogue operator secret is required');
    const result = await pool.query(`
      SELECT id::text, merchant_id::text, gtin, chappi_code, name, brand, size, unit,
             category, photos, status, source_type, reason, submitted_at, review_sla_at,
             master_product_id::text
      FROM catalogue_review_items
      WHERE status = 'review'
      ORDER BY review_sla_at ASC, id ASC
      LIMIT 500
    `);
    return send(res, 200, { reviews: result.rows });
  }
  if (req.method === 'POST' && /^\/ops\/catalogue\/reviews\/([1-9]\d*)\/(approve|reject)$/.test(path)) {
    if (!config.opsSecret || req.headers['x-chappi-ops-secret'] !== config.opsSecret) throw failure(403, 'Catalogue operator secret is required');
    const match = path.match(/^\/ops\/catalogue\/reviews\/([1-9]\d*)\/(approve|reject)$/);
    const reviewId = Number(match[1]);
    const action = match[2];
    const body = await bodyJson(req);

    return transaction(async client => {
      const reviewResult = await client.query('SELECT * FROM catalogue_review_items WHERE id = $1 FOR UPDATE', [reviewId]);
      const review = reviewResult.rows[0];
      if (!review) throw failure(404, 'Catalogue review item not found');
      if (review.status !== 'review') throw failure(409, 'Catalogue review item is already resolved');
      if (action === 'approve' && review.review_sla_at && review.review_sla_at < new Date()) throw failure(409, 'Catalogue review SLA has expired; re-submit the item');

      if (action === 'reject') {
        await client.query(`
          UPDATE catalogue_review_items
          SET status = 'rejected', reviewed_at = now(), reviewed_by = 'catalogue-operator', reason = COALESCE($2, reason)
          WHERE id = $1
        `, [reviewId, typeof body.reason === 'string' ? body.reason.trim().slice(0, 240) : null]);
        return send(res, 200, { reviewId: String(reviewId), status: 'rejected' });
      }

      let productResult;
      if (review.gtin) {
        productResult = await client.query(`
          INSERT INTO master_products (
            gtin, chappi_code, brand, name, size, unit, category, photos,
            status, registry_status, source_type, submitted_by_merchant_id,
            barcode_verified_at, review_sla_at, reviewed_at
          ) VALUES ($1, NULL, $2, $3, $4, $5, $6, $7::jsonb,
                    'active', 'gs1_verified', 'merchant_scan', $8,
                    now(), $9, now())
          ON CONFLICT (gtin) DO UPDATE SET
            brand = COALESCE(EXCLUDED.brand, master_products.brand),
            name = EXCLUDED.name,
            size = COALESCE(EXCLUDED.size, master_products.size),
            unit = COALESCE(EXCLUDED.unit, master_products.unit),
            category = COALESCE(EXCLUDED.category, master_products.category),
            photos = EXCLUDED.photos,
            status = 'active', registry_status = 'gs1_verified', updated_at = now()
          RETURNING id::text
        `, [review.gtin, review.brand, review.name, review.size, review.unit,
          review.category, JSON.stringify(review.photos), review.merchant_id, review.review_sla_at]);
      } else {
        productResult = await client.query(`
          INSERT INTO master_products (
            gtin, chappi_code, brand, name, size, unit, category, photos,
            status, registry_status, source_type, submitted_by_merchant_id,
            review_sla_at, reviewed_at
          ) VALUES (NULL, $1, $2, $3, $4, $5, $6, $7::jsonb,
                    'active', 'chappi_code', 'unbarcoded', $8, $9, now())
          ON CONFLICT (chappi_code) DO UPDATE SET
            brand = COALESCE(EXCLUDED.brand, master_products.brand),
            name = EXCLUDED.name,
            size = COALESCE(EXCLUDED.size, master_products.size),
            unit = COALESCE(EXCLUDED.unit, master_products.unit),
            category = COALESCE(EXCLUDED.category, master_products.category),
            photos = EXCLUDED.photos,
            status = 'active', updated_at = now()
          RETURNING id::text
        `, [review.chappi_code, review.brand, review.name, review.size, review.unit,
          review.category, JSON.stringify(review.photos), review.merchant_id, review.review_sla_at]);
      }

      await client.query(`
        UPDATE catalogue_review_items
        SET status = 'approved', reviewed_at = now(), reviewed_by = 'catalogue-operator', master_product_id = $2
        WHERE id = $1
      `, [reviewId, Number(productResult.rows[0].id)]);
      return send(res, 200, { reviewId: String(reviewId), status: 'approved', productId: productResult.rows[0].id });
    });
  }
  const user = await authenticatedUser(req);
  if (req.method === 'GET' && path === '/account') return send(res, 200, await getAccount(user));
  if (req.method === 'PATCH' && path === '/account') {
    const body = await bodyJson(req);
    if (!Object.prototype.hasOwnProperty.call(body, 'name') && !Object.prototype.hasOwnProperty.call(body, 'homeArea') && !Object.prototype.hasOwnProperty.call(body, 'consent')) {
      throw failure(400, 'Provide name, home area or consent changes');
    }

    const current = await pool.query('SELECT name, home_area, consent_at, consent_policy_version FROM users WHERE id = $1', [user.id]);
    const row = current.rows[0];
    const name = body.name === undefined ? row.name : (typeof body.name === 'string' ? body.name.trim() : null);
    const homeArea = body.homeArea === undefined ? row.home_area : (typeof body.homeArea === 'string' ? body.homeArea.trim() : null);

    if (name !== null && (name.length < 2 || name.length > 100)) throw failure(400, 'Name must contain 2 to 100 characters');
    if (homeArea !== null && (homeArea.length < 2 || homeArea.length > 160)) throw failure(400, 'Home area must contain 2 to 160 characters');

    let consentVersion = row.consent_policy_version;
    if (body.consent === true) {
      consentVersion = typeof body.policyVersion === 'string' ? body.policyVersion.trim() : 'ndpa-2026-v1';
      if (!name || !homeArea) throw failure(400, 'Name and home area are required before data-protection consent');
      const policy = await pool.query('SELECT version FROM policy_versions WHERE version = $1 AND effective_at <= now()', [consentVersion]);
      if (!policy.rows.length) throw failure(400, 'Unknown or not-yet-effective privacy policy version');
    }

    await transaction(async client => {
      await client.query(`
        UPDATE users SET
          name = $2::text,
          home_area = $3::text,
          consent_at = CASE WHEN $4::boolean THEN now() ELSE consent_at END,
          consent_policy_version = CASE WHEN $4::boolean THEN $5::text ELSE consent_policy_version END,
          consent_source = CASE WHEN $4::boolean THEN 'shopper_app' ELSE consent_source END,
          profile_completed_at = CASE WHEN $2 IS NOT NULL AND $3 IS NOT NULL THEN COALESCE(profile_completed_at, now()) ELSE profile_completed_at END
        WHERE id = $1
      `, [user.id, name, homeArea, body.consent === true, consentVersion]);

      if (body.consent === true) {
        await client.query(`
          INSERT INTO consent_records (user_id, policy_version, consented, source)
          VALUES ($1, $2, true, 'shopper_app')
        `, [user.id, consentVersion]);
      } else if (body.consent === false) {
        await client.query(`
          UPDATE consent_records SET withdrawn_at = now()
          WHERE user_id = $1 AND withdrawn_at IS NULL
        `, [user.id]);
        await client.query(`
          INSERT INTO consent_records (user_id, policy_version, consented, withdrawn_at, source)
          VALUES ($1, $2, false, now(), 'shopper_app')
        `, [user.id, consentVersion || 'ndpa-2026-v1']);
        await client.query(`
          UPDATE users SET consent_at = NULL, consent_policy_version = NULL, consent_source = NULL
          WHERE id = $1
        `, [user.id]);
      }
    });
    return send(res, 200, await getAccount(user));
  }
  if (req.method === 'GET' && path === '/account/consent') {
    const result = await pool.query(`
      SELECT consent_at, consent_policy_version, consent_source,
             EXISTS (SELECT 1 FROM consent_records c WHERE c.user_id = $1 AND c.consented = false AND c.withdrawn_at IS NOT NULL) AS withdrawn
      FROM users WHERE id = $1
    `, [user.id]);
    return send(res, 200, result.rows[0]);
  }
  if (req.method === 'POST' && path === '/account/consent/withdraw') {
    await transaction(async client => {
      await client.query(`UPDATE consent_records SET withdrawn_at = now() WHERE user_id = $1 AND consented = true AND withdrawn_at IS NULL`, [user.id]);
      await client.query(`INSERT INTO consent_records (user_id, policy_version, consented, withdrawn_at, source) VALUES ($1, COALESCE((SELECT consent_policy_version FROM users WHERE id = $1), 'ndpa-2026-v1'), false, now(), 'shopper_app')`, [user.id]);
      await client.query('UPDATE users SET consent_at = NULL, consent_policy_version = NULL, consent_source = NULL WHERE id = $1', [user.id]);
    });
    return send(res, 200, { consent: false });
  }
  if (req.method === 'GET' && path === '/account/export') {
    const [profile, consent, history, notifications, shopping] = await Promise.all([
      pool.query(`SELECT id::text, phone, name, home_area, consent_at, consent_policy_version, profile_completed_at, created_at FROM users WHERE id = $1`, [user.id]),
      pool.query(`SELECT policy_version, consented, consented_at, withdrawn_at, source FROM consent_records WHERE user_id = $1 ORDER BY consented_at DESC`, [user.id]),
      pool.query(`SELECT id::text, description, half_points::text, created_at FROM ledger_entries WHERE user_id = $1 ORDER BY id DESC`, [user.id]),
      pool.query(`SELECT id::text, title, message, created_at, read_at FROM notifications WHERE user_id = $1 ORDER BY id DESC`, [user.id]),
      pool.query(`SELECT p.id::text, p.name, i.quantity FROM shopping_list_items i JOIN products p ON p.id = i.product_id WHERE i.user_id = $1`, [user.id]),
    ]);
    await pool.query('UPDATE users SET data_export_requested_at = now() WHERE id = $1', [user.id]);
    return send(res, 200, {
      exportedAt: new Date().toISOString(),
      profile: profile.rows[0],
      consent: consent.rows,
      ledger: history.rows,
      notifications: notifications.rows,
      shoppingList: shopping.rows,
    });
  }
  if (req.method === 'GET' && path === '/account/pin') {
    const result = await pool.query('SELECT transaction_pin_hash IS NOT NULL AS configured, pin_locked_until > now() AS locked FROM users WHERE id = $1', [user.id]);
    return send(res, 200, { configured: result.rows[0]?.configured || false, locked: result.rows[0]?.locked || false });
  }
  if (req.method === 'POST' && path === '/account/pin') {
    const body = await bodyJson(req);
    if (!pinIsValid(body.pin)) throw failure(400, 'Transaction PIN must contain exactly 4 digits');
    if (typeof body.currentPin === 'string' && !pinIsValid(body.currentPin)) throw failure(400, 'Current PIN must contain exactly 4 digits');
    const result = await pool.query('SELECT transaction_pin_hash, pin_attempts, pin_locked_until > now() AS locked FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const row = result.rows[0];
    if (row.locked) throw failure(423, 'Transaction PIN is temporarily locked');
    if (row.transaction_pin_hash && typeof body.currentPin !== 'string') throw failure(400, 'Current PIN is required');
    if (row.transaction_pin_hash && !equalHash(row.transaction_pin_hash, pinDigest(body.currentPin))) {
      const attempts = (row.pin_attempts || 0) + 1;
      await pool.query('UPDATE users SET pin_attempts = $2, pin_locked_until = CASE WHEN $2 >= 5 THEN now() + interval \'15 minutes\' ELSE pin_locked_until END WHERE id = $1', [user.id, attempts]);
      throw failure(401, 'Current PIN is incorrect');
    }
    await pool.query('UPDATE users SET transaction_pin_hash = $2, pin_attempts = 0, pin_locked_until = NULL WHERE id = $1', [user.id, pinDigest(body.pin)]);
    return send(res, 200, { message: 'Transaction PIN updated' });
  }
  if (req.method === 'POST' && path === '/account/pin/verify') {
    const body = await bodyJson(req);
    if (!pinIsValid(body.pin)) throw failure(400, 'Transaction PIN must contain exactly 4 digits');
    const result = await pool.query('SELECT transaction_pin_hash, pin_attempts, pin_locked_until > now() AS locked FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const row = result.rows[0];
    if (!row?.transaction_pin_hash) throw failure(409, 'Transaction PIN is not configured');
    if (row.locked) throw failure(423, 'Transaction PIN is temporarily locked');
    if (!equalHash(row.transaction_pin_hash, pinDigest(body.pin))) {
      const attempts = row.pin_attempts + 1;
      await pool.query('UPDATE users SET pin_attempts = $2, pin_locked_until = CASE WHEN $2 >= 5 THEN now() + interval \'15 minutes\' ELSE pin_locked_until END WHERE id = $1', [user.id, attempts]);
      throw failure(401, 'Transaction PIN is incorrect');
    }
    await pool.query('UPDATE users SET pin_attempts = 0, pin_locked_until = NULL WHERE id = $1', [user.id]);
    return send(res, 200, { verified: true });
  }
  if (req.method === 'POST' && path === '/redemptions/preview') {
    throw failure(503, 'Redemptions are unavailable pending ledger reconciliation');
    const body = await bodyJson(req);
    const amountKobo = typeof body.amount === 'number' ? Math.round(body.amount * 100) : 0;
    if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) throw failure(400, 'Redemption amount must be positive');
    if (!['airtime', 'data', 'electricity'].includes(body.type)) throw failure(400, 'Invalid redemption type');
    if (typeof body.provider !== 'string' || !body.provider.trim()) throw failure(400, 'Provider is required');
    if (typeof body.destination !== 'string' || !body.destination.trim()) throw failure(400, 'Destination is required');
    const pointsRequired = amountKobo / 100;
    const account = await getAccount(user);
    if (pointsRequired > account.points) throw failure(409, 'Insufficient points');
    return send(res, 200, { preview: true, pointsRequired, amountKobo, provider: body.provider.trim(), destination: body.destination.trim() });
  }
  if (req.method === 'POST' && path === '/redemptions/execute') {
    throw failure(503, 'Redemptions are unavailable pending ledger reconciliation');
    const body = await bodyJson(req);
    if (!pinIsValid(body.pin)) throw failure(400, 'Transaction PIN must contain exactly 4 digits');
    const pinResult = await pool.query('SELECT transaction_pin_hash, pin_attempts, pin_locked_until > now() AS locked FROM users WHERE id = $1', [user.id]);
    if (!pinResult.rows[0]?.transaction_pin_hash) throw failure(409, 'Transaction PIN is not configured');
    if (pinResult.rows[0].locked) throw failure(423, 'Transaction PIN is temporarily locked');
    if (!equalHash(pinResult.rows[0].transaction_pin_hash, pinDigest(body.pin))) {
      const attempts = (pinResult.rows[0].pin_attempts || 0) + 1;
      await pool.query('UPDATE users SET pin_attempts = $2, pin_locked_until = CASE WHEN $2 >= 5 THEN now() + interval \'15 minutes\' ELSE pin_locked_until END WHERE id = $1', [user.id, attempts]);
      throw failure(401, 'Transaction PIN is incorrect');
    }
    if (!redemptionAdapter.available) throw failure(503, 'Live redemption provider is not connected');

    const amountKobo = typeof body.amount === 'number' ? Math.round(body.amount * 100) : 0;
    if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) throw failure(400, 'Redemption amount must be positive');
    if (!['airtime', 'data', 'electricity'].includes(body.type)) throw failure(400, 'Invalid redemption type');
    if (typeof body.provider !== 'string' || !body.provider.trim()) throw failure(400, 'Provider is required');
    if (typeof body.destination !== 'string' || !body.destination.trim()) throw failure(400, 'Destination is required');

    const idempotencyKey = typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 128)
      : crypto.randomUUID();

    return transaction(async client => {
      const existing = await client.query('SELECT id::text, status, provider_reference FROM redemptions WHERE idempotency_key = $1 AND user_id = $2', [idempotencyKey, user.id]);
      if (existing.rows.length) return send(res, 200, { redemptionId: existing.rows[0].id, status: existing.rows[0].status, providerReference: existing.rows[0].provider_reference });

      const account = await getAccount(user);
      const pointsRequired = amountKobo / 100;
      if (pointsRequired > account.points) throw failure(409, 'Insufficient points');

      const partner = await client.query(`
        INSERT INTO redemption_partners (code, name, active)
        VALUES ('vtpass', 'VTpass', true)
        ON CONFLICT (code) DO UPDATE SET active = true, name = EXCLUDED.name
        RETURNING id
      `);
      const shopperAccount = await client.query('SELECT id FROM ledger_accounts WHERE account_type = $1 AND owner_user_id = $2', ['shopper', user.id]);
      if (!shopperAccount.rows.length) throw new Error('Shopper ledger account missing');
      const platformAccount = await client.query(`
        INSERT INTO ledger_accounts (account_type, name)
        VALUES ('platform', 'Chappi platform redemption account')
        ON CONFLICT DO NOTHING
        RETURNING id
      `);

      const redemption = await client.query(`
        INSERT INTO redemptions (
          user_id, partner_id, redemption_type, provider, destination,
          amount_kobo, status, idempotency_key, reserved_points_kobo
        ) VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8)
        RETURNING id::text
      `, [user.id, partner.rows[0].id, body.type, body.provider.trim(), body.destination.trim(), amountKobo, idempotencyKey, amountKobo]);

      let ledgerEntryId = null;
      if (platformAccount.rows.length) {
        const entry = await client.query(`
          INSERT INTO ledger_entries_v2 (
            debit_account_id, credit_account_id, amount_kobo, source_type,
            source_id, funder_type, funder_id, idempotency_key
          ) VALUES ($1, $2, $3, 'redemption', $4, 'chappi_launch', 'redemption', $5)
          RETURNING id
        `, [shopperAccount.rows[0].id, platformAccount.rows[0].id, amountKobo,
          redemption.rows[0].id, `redemption:${redemption.rows[0].id}:debit`]);
        ledgerEntryId = entry.rows[0].id;
        await client.query('UPDATE redemptions SET ledger_entry_id = $2 WHERE id::text = $1', [redemption.rows[0].id, ledgerEntryId]);
      }

      let providerResult;
      try {
        providerResult = await redemptionAdapter.purchase({
          idempotency_key: idempotencyKey,
          redemption_type: body.type,
          provider: body.provider.trim(),
          destination: body.destination.trim(),
          amount_kobo: amountKobo,
        });
      } catch (error) {
        await client.query("UPDATE redemptions SET status = 'failed', failure_reason = $2 WHERE id::text = $1", [redemption.rows[0].id, error.message || 'Provider failed']);
        if (ledgerEntryId) {
          await client.query(`
            INSERT INTO ledger_entries_v2 (
              debit_account_id, credit_account_id, amount_kobo, source_type,
              source_id, funder_type, funder_id, reversal_of
            ) SELECT credit_account_id, debit_account_id, amount_kobo, 'refund', $2,
                     funder_type, funder_id, id
            FROM ledger_entries_v2 WHERE id = $1
          `, [ledgerEntryId, redemption.rows[0].id]);
        }
        throw failure(502, 'Redemption provider failed; reserved points were restored');
      }

      await client.query(`
        UPDATE redemptions
        SET status = $2, provider_reference = $3,
            fulfilled_at = CASE WHEN $2 = 'fulfilled' THEN now() ELSE fulfilled_at END
        WHERE id::text = $1
      `, [redemption.rows[0].id, providerResult.fulfilled ? 'fulfilled' : 'pending', providerResult.providerReference]);

      return send(res, providerResult.fulfilled ? 200 : 202, {
        redemptionId: redemption.rows[0].id,
        status: providerResult.fulfilled ? 'fulfilled' : 'pending',
        providerReference: providerResult.providerReference,
      });
    });
  }
  if (req.method === 'POST' && path === '/account/privacy-request') {
    const body = await bodyJson(req);
    if (!['export', 'deletion', 'correction', 'withdraw_consent'].includes(body.type)) throw failure(400, 'Invalid privacy request type');
    const result = await pool.query(`
      INSERT INTO privacy_requests (user_id, request_type)
      VALUES ($1, $2) RETURNING id::text, status, requested_at
    `, [user.id, body.type]);
    return send(res, 200, { request: result.rows[0] });
  }
  if (req.method === 'POST' && path === '/account/delete') {
    await transaction(async client => {
      const replacementPhone = `deleted-${crypto.randomBytes(16).toString('hex')}@deleted.invalid`;
      await client.query(`
        UPDATE users SET
          phone = $2,
          name = NULL,
          home_area = NULL,
          consent_at = NULL,
          consent_policy_version = NULL,
          transaction_pin_hash = NULL,
          pin_attempts = 0,
          pin_locked_until = NULL,
          deleted_at = now(),
          account_deleted_at = now()
        WHERE id = $1
      `, [user.id, replacementPhone]);
      await client.query('INSERT INTO consent_records (user_id, policy_version, consented, withdrawn_at, source) VALUES ($1, $2, false, now(), $3)', [user.id, 'account_deletion', 'shopper_app']);
      await client.query('DELETE FROM sessions WHERE user_id = $1', [user.id]);
      await client.query('DELETE FROM verification_codes WHERE phone = $1', [user.phone]);
    });
    return send(res, 200, { message: 'Account deleted and personal profile fields removed' });
  }
  if (req.method === 'GET' && path === '/notifications') {
    const result = await pool.query('SELECT id::text, title, message, created_at, read_at FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 100', [user.id]);
    return send(res, 200, { notifications: result.rows.map(row => ({ id: row.id, title: row.title, message: row.message, createdAt: row.created_at, read: row.read_at !== null })) });
  }
  if (req.method === 'POST' && path === '/notifications/read') {
    await pool.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [user.id]);
    return send(res, 200, { account: await getAccount(user) });
  }
  if (req.method === 'GET' && path === '/stores') {
    const result = await pool.query(`
      SELECT id::text, name, address, latitude::text, longitude::text,
             opening_hours, pickup_enabled, delivery_enabled, store_type
      FROM merchants WHERE active = true ORDER BY name, id
    `);
    return send(res, 200, { stores: result.rows.map(row => ({
      id: row.id,
      name: row.name,
      address: row.address,
      latitude: row.latitude === null ? null : Number(row.latitude),
      longitude: row.longitude === null ? null : Number(row.longitude),
      openingHours: row.opening_hours,
      pickupEnabled: row.pickup_enabled,
      deliveryEnabled: row.delivery_enabled,
      storeType: row.store_type,
    })) });
  }
  if (req.method === 'POST' && path === '/ops/supply/refresh') {
    if (!config.opsSecret || req.headers['x-chappi-ops-secret'] !== config.opsSecret) throw failure(403, 'Operator secret is required');
    const body = await bodyJson(req);
    if (typeof body.category !== 'string' || typeof body.city !== 'string') throw failure(400, 'Category and city are required');
    const result = await pool.query(`
      INSERT INTO managed_supply_switches (
        category, city, active_store_count, gross_margin_basis_points,
        supplier_agreement, finance_partner, measured_from, status
      ) VALUES (
        $1, $2, $3, $4, $5, $6, now()::date,
        CASE WHEN $3 >= 300 AND $4 >= 600 AND $5 AND $6 THEN 'on' ELSE 'candidate' END
      )
      ON CONFLICT (category, city) DO UPDATE SET
        active_store_count = EXCLUDED.active_store_count,
        gross_margin_basis_points = EXCLUDED.gross_margin_basis_points,
        supplier_agreement = EXCLUDED.supplier_agreement,
        finance_partner = EXCLUDED.finance_partner,
        measured_from = EXCLUDED.measured_from,
        status = CASE WHEN EXCLUDED.active_store_count >= 300
          AND EXCLUDED.gross_margin_basis_points >= 600
          AND EXCLUDED.supplier_agreement AND EXCLUDED.finance_partner THEN 'on' ELSE 'candidate' END,
        updated_at = now()
      RETURNING category, city, status
    `, [body.category.trim(), body.city.trim(), Number(body.activeStoreCount) || 0,
      Number(body.grossMarginBasisPoints) || 0, body.supplierAgreement === true, body.financePartner === true]);
    return send(res, 200, { switch: result.rows[0] });
  }
  if (req.method === 'GET' && path === '/supply/switches') {
    const result = await pool.query(`
      SELECT category, city, active_store_count, gross_margin_basis_points,
             supplier_agreement, finance_partner, measured_from, status, updated_at
      FROM managed_supply_switches ORDER BY city, category
    `);
    return send(res, 200, { switches: result.rows });
  }
  if (req.method === 'GET' && path === '/offers') {
    await pool.query(`
      UPDATE store_offers
      SET active = false, hidden_reason = 'stock_confirmation_due', updated_at = now()
      WHERE active = true AND last_confirmed_at < now() - interval '7 days'
    `);
    const result = await pool.query(`
      SELECT o.id::text, o.merchant_id::text, o.product_id::text,
             o.price_kobo::text, o.stock_count::text,
             o.last_confirmed_at, m.name AS merchant_name,
             p.gtin, p.chappi_code, p.brand, p.name AS product_name,
             p.size, p.unit, p.category, p.photos,
             m.address, m.latitude::text, m.longitude::text,
             m.opening_hours
      FROM store_offers o
      JOIN merchants m ON m.id = o.merchant_id
      JOIN master_products p ON p.id = o.product_id
      WHERE o.active = true AND o.stock_count > 0
        AND m.active = true AND p.status = 'active'
      ORDER BY p.name, o.price_kobo, m.name
    `);
    return send(res, 200, { offers: result.rows.map(row => ({
      id: row.id,
      merchantId: row.merchant_id,
      merchantName: row.merchant_name,
      productId: row.product_id,
      gtin: row.gtin,
      chappiCode: row.chappi_code,
      brand: row.brand,
      name: row.product_name,
      size: row.size,
      unit: row.unit,
      category: row.category,
      photos: row.photos,
      priceKobo: safeNumber(row.price_kobo),
      stockCount: safeNumber(row.stock_count),
      lastConfirmedAt: row.last_confirmed_at,
      address: row.address,
      latitude: row.latitude === null ? null : Number(row.latitude),
      longitude: row.longitude === null ? null : Number(row.longitude),
      openingHours: row.opening_hours,
    })) });
  }
  if (req.method === 'GET' && path === '/campaigns') {
    const result = await pool.query(`
      SELECT c.id::text, c.name, c.campaign_type, c.rewards, c.area_codes,
             c.starts_at, c.ends_at, c.wallet_kobo::text, c.status,
             p.id::text AS product_id, p.name AS product_name,
             p.gtin, p.chappi_code
      FROM campaigns c JOIN master_products p ON p.id = c.product_id
      WHERE c.status = 'active' AND (c.starts_at IS NULL OR c.starts_at <= now())
        AND (c.ends_at IS NULL OR c.ends_at >= now())
      ORDER BY c.updated_at DESC
    `);
    return send(res, 200, { campaigns: result.rows.map(row => ({
      id: row.id, name: row.name, campaignType: row.campaign_type,
      rewards: row.rewards, areaCodes: row.area_codes,
      startsAt: row.starts_at, endsAt: row.ends_at,
      walletKobo: safeNumber(row.wallet_kobo), status: row.status,
      product: { id: row.product_id, name: row.product_name, gtin: row.gtin, chappiCode: row.chappi_code },
    })) });
  }
  if (req.method === 'POST' && path === '/ops/campaigns') {
    if (!config.opsSecret || req.headers['x-chappi-ops-secret'] !== config.opsSecret) throw failure(403, 'Operator secret is required');
    throw failure(503, 'Campaign funding is unavailable until payment-partner funding can be verified');
    const body = await bodyJson(req);
    const allowedTypes = ['points_on_purchase', 'instant_discount', 'bundle', 'trial', 'repeat_purchase', 'sell_through_target', 'stocking', 'display'];
    if (!allowedTypes.includes(body.campaignType)) throw failure(400, 'Invalid campaign type');
    if (!Number.isSafeInteger(body.productId) || body.productId <= 0) throw failure(400, 'Invalid product');
    if (!Number.isSafeInteger(body.walletKobo) || body.walletKobo <= 0) throw failure(400, 'Campaign wallet must be positive');
    if (typeof body.name !== 'string' || !body.name.trim()) throw failure(400, 'Campaign name is required');
    const result = await pool.query(`
      INSERT INTO campaigns (brand_id, product_id, campaign_type, name, rewards, area_codes, wallet_kobo, status)
      SELECT $1, id, $3, $4, $5::jsonb, $6::jsonb, $7, 'draft'
      FROM master_products WHERE id = $2 AND status = 'active'
      RETURNING id::text, status
    `, [typeof body.brandId === 'string' && body.brandId.trim() ? body.brandId.trim() : 'launch-brand', body.productId,
      body.campaignType, body.name.trim().slice(0, 160), JSON.stringify(body.rewards || {}),
      JSON.stringify(body.areaCodes || []), body.walletKobo]);
    if (!result.rows.length) throw failure(404, 'Active catalogue product not found');
    await pool.query("INSERT INTO campaign_wallet_transactions (campaign_id, amount_kobo, transaction_type, source_type, source_id) VALUES ($1, $2, 'prefund', 'operator', 'campaign-creation')", [Number(result.rows[0].id), body.walletKobo]);
    return send(res, 201, { campaign: result.rows[0] });
  }
  if (req.method === 'POST' && /^\/ops\/campaign-claims\/([1-9]\d*)\/clawback$/.test(path)) {
    if (!config.opsSecret || req.headers['x-chappi-ops-secret'] !== config.opsSecret) throw failure(403, 'Operator secret is required');
    throw failure(503, 'Campaign clawbacks are unavailable pending ledger reconciliation');
    const claimId = Number(path.match(/^\/ops\/campaign-claims\/([1-9]\d*)\/clawback$/)[1]);
    await transaction(async client => {
      const claim = await client.query('SELECT * FROM campaign_claim_events WHERE id = $1 FOR UPDATE', [claimId]);
      if (!claim.rows.length) throw failure(404, 'Campaign claim not found');
      if (claim.rows[0].status === 'clawed_back') return;
      await client.query(`UPDATE campaign_claim_events SET status = 'clawed_back', fraud_flags = fraud_flags || '["operator_clawback"]'::jsonb WHERE id = $1`, [claimId]);
      const shopperAccount = await client.query('SELECT id FROM ledger_accounts WHERE account_type = $1 AND owner_user_id = $2', ['shopper', claim.rows[0].user_id]);
      const campaign = await client.query('SELECT brand_id FROM campaigns WHERE id = $1', [claim.rows[0].campaign_id]);
      const brandAccount = await client.query('SELECT id FROM ledger_accounts WHERE account_type = $1 AND owner_brand_id = $2', ['brand', campaign.rows[0]?.brand_id || '']);
      const amount = Number(claim.rows[0].shopper_points_kobo || 0);
      if (amount > 0 && shopperAccount.rows.length && brandAccount.rows.length) {
        await client.query(`INSERT INTO ledger_entries_v2 (debit_account_id, credit_account_id, amount_kobo, source_type, source_id, funder_type, funder_id, reversal_of) VALUES ($1,$2,$3,'refund',$4,'brand',$5,NULL)`, [shopperAccount.rows[0].id, brandAccount.rows[0].id, amount, String(claimId), String(claim.rows[0].campaign_id)]);
      }
    });
    return send(res, 200, { claimId: String(claimId), status: 'clawed_back' });
  }
  if (req.method === 'POST' && /^\/campaigns\/([1-9]\d*)\/submit$/.test(path)) {
    const body = await bodyJson(req);
    const campaignId = Number(path.match(/^\/campaigns\/([1-9]\d*)\/submit$/)[1]);
    if (typeof body.fccpcCertificate !== 'string' || !body.fccpcCertificate.trim()) throw failure(400, 'FCCPC certificate is required before campaign publication');
    await transaction(async client => {
      const result = await client.query(`
        UPDATE campaigns SET fccpc_certificate = $2, status = 'pending_approval', updated_at = now()
        WHERE id = $1 AND status = 'draft' AND wallet_kobo > 0
        RETURNING id::text
      `, [campaignId, body.fccpcCertificate.trim().slice(0, 160)]);
      if (!result.rows.length) throw failure(409, 'Campaign is not draft, or it has no funded wallet');
      await client.query('INSERT INTO compliance_campaign_records (campaign_id, fccpc_certificate) VALUES ($1, $2)', [campaignId, body.fccpcCertificate.trim().slice(0, 160)]);
    });
    return send(res, 200, { campaignId: String(campaignId), status: 'pending_approval' });
  }
  if (req.method === 'POST' && /^\/ops\/campaigns\/([1-9]\d*)\/approve$/.test(path)) {
    if (!config.opsSecret || req.headers['x-chappi-ops-secret'] !== config.opsSecret) throw failure(403, 'Operator approval secret is required');
    const campaignId = Number(path.match(/^\/ops\/campaigns\/([1-9]\d*)\/approve$/)[1]);
    const body = await bodyJson(req);
    const startsAt = typeof body.startsAt === 'string' ? body.startsAt : null;
    const endsAt = typeof body.endsAt === 'string' ? body.endsAt : null;
    const result = await pool.query(`
      UPDATE campaigns SET status = 'active', starts_at = COALESCE($2::timestamptz, starts_at), ends_at = $3::timestamptz, updated_at = now()
      WHERE id = $1 AND status = 'pending_approval'
        AND fccpc_certificate IS NOT NULL
        AND wallet_kobo > 0
      RETURNING id::text
    `, [campaignId, startsAt, endsAt]);
    if (!result.rows.length) throw failure(409, 'Campaign cannot be activated');
    return send(res, 200, { campaignId: result.rows[0].id, status: 'active' });
  }
  if (req.method === 'GET' && path === '/catalogue') {
    const result = await pool.query(`
      SELECT id::text, gtin, chappi_code, brand, name, size, unit, category, photos
      FROM master_products WHERE status = 'active' ORDER BY name, id
    `);
    return send(res, 200, { products: result.rows });
  }
  if (req.method === 'GET' && path === '/products') {
    const result = await pool.query('SELECT id::text, name, price_kobo::text FROM products WHERE active = true ORDER BY name, id');
    return send(res, 200, { products: result.rows.map(row => ({ id: row.id, name: row.name, priceKobo: safeNumber(row.price_kobo) })) });
  }
  if (req.method === 'GET' && path === '/shopping-list-v2') {
    const list = await pool.query(`
      SELECT id::text, name, status FROM shopper_shopping_lists
      WHERE user_id = $1 AND status = 'active' ORDER BY id DESC LIMIT 1
    `, [user.id]);
    if (!list.rows.length) {
      const created = await pool.query(`INSERT INTO shopper_shopping_lists (user_id) VALUES ($1) RETURNING id::text, name, status`, [user.id]);
      list.rows = created.rows;
    }
    const items = await pool.query(`
      SELECT i.id::text, i.product_id::text, i.quantity,
             p.gtin, p.chappi_code, p.brand, p.name, p.size, p.unit, p.category, p.photos
      FROM shopper_shopping_list_items i
      JOIN master_products p ON p.id = i.product_id
      WHERE i.list_id = $1 AND p.status = 'active'
      ORDER BY p.name
    `, [list.rows[0].id]);
    return send(res, 200, { list: list.rows[0], items: items.rows });
  }
  if (req.method === 'POST' && path === '/shopping-list-v2/items') {
    const body = await bodyJson(req);
    if (!Number.isSafeInteger(body.productId) || body.productId <= 0) throw failure(400, 'Invalid catalogue product');
    if (!Number.isInteger(body.quantity) || body.quantity < 0 || body.quantity > 2147483647) throw failure(400, 'Quantity must be a non-negative integer');
    let list = await pool.query(`SELECT id FROM shopper_shopping_lists WHERE user_id = $1 AND status = 'active' ORDER BY id DESC LIMIT 1`, [user.id]);
    if (!list.rows.length) {
      list = await pool.query('INSERT INTO shopper_shopping_lists (user_id) VALUES ($1) RETURNING id', [user.id]);
    }
    if (body.quantity === 0) {
      await pool.query('DELETE FROM shopper_shopping_list_items WHERE list_id = $1 AND product_id = $2', [list.rows[0].id, body.productId]);
    } else {
      const active = await pool.query("SELECT id FROM master_products WHERE id = $1 AND status = 'active'", [body.productId]);
      if (!active.rows.length) throw failure(404, 'Catalogue product is unavailable');
      await pool.query(`
        INSERT INTO shopper_shopping_list_items (list_id, product_id, quantity)
        VALUES ($1, $2, $3)
        ON CONFLICT (list_id, product_id) DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = now()
      `, [list.rows[0].id, body.productId, body.quantity]);
    }
    return send(res, 200, { message: 'Shopping list updated' });
  }
  if (req.method === 'GET' && path === '/shopping-list') return send(res, 200, await shoppingList(user));
  if (req.method === 'POST' && path === '/shopping-list/items') {
    const body = await bodyJson(req);
    if (typeof body.productId !== 'string' || !/^[1-9]\d{0,18}$/.test(body.productId) || BigInt(body.productId) > 9223372036854775807n) throw failure(400, 'Invalid product');
    if (!Number.isInteger(body.quantity) || body.quantity < 0 || body.quantity > 2147483647) throw failure(400, 'Quantity must be a non-negative whole number');
    if (body.quantity === 0) {
      await pool.query('DELETE FROM shopping_list_items WHERE user_id = $1 AND product_id = $2', [user.id, body.productId]);
    } else {
      const result = await pool.query(`
        INSERT INTO shopping_list_items (user_id, product_id, quantity)
        SELECT $1, id, $3 FROM products WHERE id = $2 AND active = true
        ON CONFLICT (user_id, product_id) DO UPDATE SET quantity = EXCLUDED.quantity RETURNING product_id
      `, [user.id, body.productId, body.quantity]);
      if (!result.rows.length) throw failure(404, 'Product is unavailable');
    }
    return send(res, 200, await shoppingList(user));
  }
  if (req.method === 'POST' && path === '/auth/logout') {
    await pool.query('DELETE FROM sessions WHERE token_hash = $1', [user.tokenHash]);
    return send(res, 200, { message: 'Signed out' });
  }
  if (req.method === 'POST' && path === '/checkins') {
    throw failure(410, 'Daily check-in points are no longer issued. Existing balances have been preserved.');
  }
  if (req.method === 'POST' && path === '/purchases/claim') {
    const body = await bodyJson(req);
    if (typeof body.qrPayload !== 'string') throw failure(400, 'Purchase QR is required');
    const result = await claimPurchase(user, body.qrPayload);
    return send(res, 200, { ...result, account: await getAccount(user) });
  }
  if (req.method === 'GET' && path === '/history') {
    const result = await pool.query(`
      SELECT l.id::text, l.amount_kobo::text, l.source_type, l.created_at, l.expires_at,
             l.funder_type, l.funder_id, l.credit_account_id = a.id AS is_credit,
             CASE WHEN l.credit_account_id = a.id THEN funding.name END AS funder_name
      FROM ledger_entries_v2 l
      JOIN ledger_accounts a ON a.account_type = 'shopper' AND a.owner_user_id = $1
        AND (l.credit_account_id = a.id OR l.debit_account_id = a.id)
      LEFT JOIN ledger_accounts funding ON funding.id = l.debit_account_id
      ORDER BY l.id DESC LIMIT 100
    `, [user.id]);
    const descriptions = {
      opening: 'Converted launch points', sale: 'Purchase reward', campaign: 'Campaign reward',
      redemption: 'Points redemption', refund: 'Refund adjustment', expiry: 'Points expiry', fee: 'Fee',
    };
    return send(res, 200, { entries: result.rows.map(row => ({
      id: row.id,
      points: (row.is_credit ? 1 : -1) * safeNumber(row.amount_kobo) / 100,
      description: descriptions[row.source_type],
      createdAt: row.created_at,
      funderType: row.is_credit && ['opening', 'sale', 'campaign'].includes(row.source_type) ? row.funder_type : null,
      funderName: row.is_credit && ['opening', 'sale', 'campaign'].includes(row.source_type) ? row.funder_name : null,
      expiresAt: row.is_credit && ['opening', 'sale', 'campaign'].includes(row.source_type) ? row.expires_at : null,
    })) });
  }
  throw failure(404, 'Not found');
}

const server = http.createServer((req, res) => {
  route(req, res).catch(error => {
    if (!error.status) console.error('Request failed:', error);
    if (!res.headersSent) send(res, error.status || 500, { error: error.status ? error.message : 'Service unavailable' });
    else res.destroy();
  });
});

const cleanup = setInterval(() => {
  pool.query("DELETE FROM auth_rate_limits WHERE window_started_at < now() - interval '2 hours'")
    .catch(error => console.error('Auth rate-limit cleanup failed:', error.message));
}, 15 * 60 * 1000);
cleanup.unref();

server.listen(config.port, config.host, () => {
  console.log(`Chappi backend listening on ${config.host}:${config.port} (OTP: ${config.otpProvider})`);
});
