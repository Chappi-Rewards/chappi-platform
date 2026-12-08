import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile('packages/config/params.ts', 'utf8');
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const params = await import(`data:text/javascript,${encodeURIComponent(javascript)}`);

test('all launch parameters have the specified values and units', () => {
  const expected = {
    REWARDS_FEE_BPS: 50,
    ONLINE_ORDER_COMMISSION_BPS: 400,
    PRO_PLAN_MONTHLY_KOBO: 500000,
    BASIC_PLAN_MONTHLY_KOBO: 0,
    CAMPAIGN_MIN_REWARDS_SHARE_BPS: 6000,
    CAMPAIGN_SETUP_FEE_KOBO: 25000000,
    POINT_VALUE_KOBO: 100,
    POINT_EXPIRY_MONTHS: 12,
    EXPIRED_BRAND_POINTS_DESTINATION: 'brand_campaign_credit',
    ORDER_ACCEPTANCE_MINUTES: 10,
    CATALOGUE_REVIEW_HOURS: 24,
    DELIVERY_FEE_POLICY: 'shopper_at_cost',
    SUPPLY_MIN_MARGIN_BPS: 600,
    CHAPPI_STORE_FEE_POLICY: 'merchant_list_rate',
    CHAPPI_STORE_SHARE_MAX_BPS: 500,
    CHAPPI_STORE_LEASE_MAX_YEARS: 3,
    CHAPPI_STORE_FITOUT_PAYBACK_MONTHS: 12,
    VERIFIED_BUYER_FEE_KOBO: 8000,
    MIN_REWARD_PER_BUYER_DAY_KOBO: 12000,
    MERCHANT_POINTS_DEFAULT_BPS: 100,
    MERCHANT_POINTS_MIN_BPS: 50,
    MERCHANT_POINTS_MAX_BPS: 500,
    SALE_QR_SINGLE_USE: true,
    SALE_QR_EXPIRY_MINUTES: 15,
    TRANSACTION_PIN_DIGITS: 4,
    TRANSACTION_PIN_MAX_ATTEMPTS: 5,
    TRANSACTION_PIN_LOCK_MINUTES: 30,
    POINT_SPENDING_APPROVAL_METHODS: ['pin', 'fingerprint'],
    OLD_POINTS_PER_NEW_POINT: 10,
    OLD_POINTS_ROUNDING: 'up',
    LEGACY_POINTS_FUNDER: 'chappi_launch_budget',
    CHECK_IN_DAILY_POINTS: 1,
    CHECK_IN_STREAK_DAYS: 10,
    CHECK_IN_STREAK_DAILY_POINTS: 2,
    CHECK_IN_POINTS_FUNDER: 'chappi_engagement_budget',
    FOLLOW_UP_VISIT_DAYS: [7, 14],
    SALE_SYNC_RETRY_SECONDS: 30,
    FIELD_WORK_SYNC_RETRY_SECONDS: 30,
    PHOTO_MAX_EDGE_PX: 1280,
    PHOTO_JPEG_QUALITY_PERCENT: 70,
    PHOTO_MAX_BYTES: 600000,
    AUDIT_MAX_PHOTOS: 10,
    PAYOUT_RUN_APPROVALS: 2,
    SIGN_IN_CODE_DIGITS: 6,
    SIGN_IN_CODE_TTL_SECONDS: 300,
    SIGN_IN_CODE_MAX_ATTEMPTS: 5,
    SIGN_IN_CODE_RESEND_SECONDS: 60,
    SIGN_IN_CODES_PER_PHONE_PER_HOUR: 5,
    SIGN_IN_CODES_PER_DEVICE_PER_HOUR: 10,
    ACCESS_TOKEN_MINUTES: 15,
    REFRESH_TOKEN_DAYS: 30,
    STAFF_PIN_DIGITS: 4,
    STAFF_PIN_MAX_ATTEMPTS: 5,
    STAFF_PIN_LOCK_MINUTES: 30,
    WEB_SIGNING_KEYS_CACHE_SECONDS: 600,
    WEB_SIGNING_KEYS_MIN_REFETCH_SECONDS: 60,
    NOTIFY_CODE_CHANNEL_TIMEOUT_SECONDS: 5,
    RATE_LIMIT_SIGNED_IN_PER_MINUTE: 120,
    RATE_LIMIT_ANONYMOUS_PER_MINUTE: 30,
    RATE_LIMIT_WINDOW_SECONDS: 60,
    RELAY_MAX_ATTEMPTS: 10,
    RELAY_FIRST_RETRY_SECONDS: 5,
    RELAY_RETRY_MULTIPLIER: 2,
    RELAY_MAX_RETRY_DELAY_SECONDS: 600,
    RELAY_RETRY_JITTER_BPS: 2000,
    PARTNER_STORE_MIN_MONTHS: 6,
    PARTNER_STORE_MIN_AVERAGE_MONTHLY_SALES_KOBO: 150000000,
    PARTNER_STORE_MIN_AVERAGE_MONTHLY_REDEMPTIONS: 100,
    PARTNER_STORE_MAX_FRAUD_FLAG_BPS: 200,
    PARTNER_STORE_MIN_ORDER_ACCEPTANCE_BPS: 9500,
    PARTNER_STORE_BELOW_STANDARD_MONTHS_TO_REMOVE: 2,
    GROWTH_CREDIT_MAX_MONTHS_OF_SALES: 3,
    GROWTH_CREDIT_MAX_KOBO: 500000000,
    GROWTH_CREDIT_MAX_TERM_MONTHS: 12,
    CREDIT_REPAYMENT_MAX_PAYOUT_BPS: 2000,
    CAMPAIGN_HOLDOUT_BPS: 1000,
    PLACEMENT_ATTRIBUTION_DAYS: 7,
    SHOP_ACTIVATION_BONUS_KOBO: 500000,
    CITY_LAUNCH_MIN_DISTRIBUTORS: 2,
  };
  for (const [key, value] of Object.entries(expected)) {
    assert.deepEqual(params[key], value, key);
    assert.equal((source.match(new RegExp(`export const ${key}\\b`, 'g')) ?? []).length, 1, key);
  }
});

test('all monetary and percentage values are integers', () => {
  for (const [key, value] of Object.entries(params)) {
    if (key.endsWith('_KOBO') || key.endsWith('_BPS')) {
      assert.equal(Number.isSafeInteger(value), true, key);
    }
  }
});
