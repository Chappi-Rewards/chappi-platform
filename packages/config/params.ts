// docs/spec/params.md and docs/spec/revenue.md; rates are basis points.
export const REWARDS_FEE_BPS = 50;
export const ONLINE_ORDER_COMMISSION_BPS = 400;
export const MERCHANT_MONTHLY_FEE_CAP_BPS = 250;
export const PRO_PLAN_MONTHLY_KOBO = 500000;
export const BASIC_PLAN_MONTHLY_KOBO = 0;
export const CAMPAIGN_MIN_REWARDS_SHARE_BPS = 6000;
export const CAMPAIGN_SETUP_FEE_KOBO = 25000000;
export const VERIFIED_BUYER_FEE_KOBO = 8000;
// docs/spec/params.md and docs/spec/model.md: Brand campaigns.
export const MIN_REWARD_PER_BUYER_DAY_KOBO = 12000;
// docs/spec/model.md sample campaign: 75,000 units over 50,000 buyer-days, so 150 units per 100.
export const CAMPAIGN_UNITS_PER_100_BUYER_DAYS = 150;
// docs/spec/params.md: campaign holdout and placement attribution.
export const CAMPAIGN_HOLDOUT_BPS = 1000;
export const PLACEMENT_ATTRIBUTION_DAYS = 7;
export const MERCHANT_POINTS_DEFAULT_BPS = 100;
export const MERCHANT_POINTS_MIN_BPS = 50;
export const MERCHANT_POINTS_MAX_BPS = 500;
export const POINT_VALUE_KOBO = 100;
export const POINT_EXPIRY_MONTHS = 12;
export const OLD_POINTS_PER_NEW_POINT = 10;
// docs/spec/params.md: points issued before launch.
export const OLD_POINTS_ROUNDING = 'up';
export const ORDER_ACCEPTANCE_MINUTES = 10;
export const CATALOGUE_REVIEW_HOURS = 24;
export const SALE_QR_EXPIRY_MINUTES = 15;
export const SALE_QR_SINGLE_USE = true;
// T08 Verification: the till's one-time code for a shopper without the app (in-store-sale.md,
// step 4). It lives as long as the sale QR; five wrong tries end it, as sign-in codes do.
export const SALE_PHONE_CODE_DIGITS = 4;
export const SALE_PHONE_CODE_TTL_MINUTES = 15;
export const SALE_PHONE_CODE_MAX_ATTEMPTS = 5;
export const TRANSACTION_PIN_DIGITS = 4;
// docs/spec/params.md: spending points.
export const TRANSACTION_PIN_MAX_ATTEMPTS = 5;
// docs/spec/params.md: spending points.
export const TRANSACTION_PIN_LOCK_MINUTES = 30;
export const EXPIRED_BRAND_POINTS_DESTINATION = 'brand_campaign_credit';
export const DELIVERY_FEE_POLICY = 'shopper_at_cost';
export const CHAPPI_STORE_FEE_POLICY = 'merchant_list_rate';
export const POINT_SPENDING_APPROVAL_METHODS = ['pin', 'fingerprint'] as const;
export const LEGACY_POINTS_FUNDER = 'chappi_launch_budget';
// docs/spec/params.md: daily check-in. Points a day until the streak reaches CHECK_IN_STREAK_DAYS
// check-ins in a row, then CHECK_IN_STREAK_DAILY_POINTS a day while it lasts; a missed day restarts it.
export const CHECK_IN_DAILY_POINTS = 1;
export const CHECK_IN_STREAK_DAYS = 10;
export const CHECK_IN_STREAK_DAILY_POINTS = 2;
export const CHECK_IN_POINTS_FUNDER = 'chappi_engagement_budget';
// docs/spec/params.md: field follow-up visits, in days after a shop is onboarded.
export const FOLLOW_UP_VISIT_DAYS = [7, 14] as const;

// docs/spec/model.md: fraud limits and operating rules.
export const CAMPAIGN_PRODUCT_SHOPPER_DAILY_UNITS = 3;
export const CAMPAIGN_PRODUCT_SHOPPER_WEEKLY_UNITS = 10;
export const PHONE_REWARDED_STORES_PER_DAY = 2;
export const MERCHANT_PRODUCT_WEEKLY_SALES_MULTIPLIER = 3;
export const MERCHANT_BASELINE_WEEKS = 4;
export const BONUS_HOLD_DAYS = 7;
// T09 Fraud limits: the payment-confirmed share shown on a case covers the store's checked sales
// over this many days (evidence only; it never relaxes a limit).
export const FRAUD_PAYMENT_EVIDENCE_DAYS = 30;
// docs/spec/model.md: Distributors, rule 5; paid to a field agent or distributor rep on the shop's first verified sale.
export const SHOP_ACTIVATION_BONUS_KOBO = 500000;
// docs/spec/model.md: Distributors, rule 7; no city opens with fewer distributors signed.
export const CITY_LAUNCH_MIN_DISTRIBUTORS = 2;
export const MONTHLY_STORE_AUDIT_BPS = 200;
export const MISSED_ORDER_CONFIRMATIONS_BEFORE_HIDE = 3;
export const OFFER_CONFIRMATION_EXPIRY_DAYS = 7;
export const SUPPLY_SWITCH_ON_CONSECUTIVE_MONTHS = 3;
export const SUPPLY_SWITCH_OFF_CONSECUTIVE_MONTHS = 2;
export const SUPPLY_MIN_ACTIVE_WEEKLY_STORES = 300;
export const SUPPLIER_CREDIT_MIN_DAYS = 21;
export const SUPPLY_MIN_MARGIN_BPS = 600;
export const MERCHANT_CREDIT_MAX_AVERAGE_PURCHASE_WEEKS = 2;
// docs/spec/params.md: Chappi Partner Store qualification and standard, growth credit.
export const PARTNER_STORE_MIN_MONTHS = 6;
export const PARTNER_STORE_MIN_AVERAGE_MONTHLY_SALES_KOBO = 150000000;
export const PARTNER_STORE_MIN_AVERAGE_MONTHLY_REDEMPTIONS = 100;
export const PARTNER_STORE_MAX_FRAUD_FLAG_BPS = 200;
export const PARTNER_STORE_MIN_ORDER_ACCEPTANCE_BPS = 9500;
export const PARTNER_STORE_BELOW_STANDARD_MONTHS_TO_REMOVE = 2;
export const GROWTH_CREDIT_MAX_MONTHS_OF_SALES = 3;
export const GROWTH_CREDIT_MAX_KOBO = 500000000;
export const GROWTH_CREDIT_MAX_TERM_MONTHS = 12;
export const CREDIT_REPAYMENT_MAX_PAYOUT_BPS = 2000;
export const CHAPPI_STORE_SEARCH_GAP_MIN_BPS = 1500;
export const CHAPPI_STORE_SEARCH_RADIUS_METRES = 1000;
export const CHAPPI_STORE_SEARCH_GAP_CONSECUTIVE_MONTHS = 3;
export const CHAPPI_STORE_OFFER_AREA_DAYS = 60;
export const CHAPPI_STORE_COMPETITOR_RADIUS_METRES = 500;
export const CHAPPI_STORE_SHARE_MAX_BPS = 500;
export const CHAPPI_STORE_LEASE_MAX_YEARS = 3;
export const CHAPPI_STORE_FITOUT_PAYBACK_MONTHS = 12;
export const CHAPPI_STORE_NEGATIVE_CONTRIBUTION_MONTHS = 3;
export const CHAPPI_STORE_CLOSURE_AFTER_MONTH = 9;

// docs/spec/revenue.md: published fees.
export const COLLECTIONS_FEE_BPS = 20;
export const BILLS_COMMISSION_BPS = 100;
export const RESTOCK_ROUTING_FEE_BPS = 100;
export const CATALOGUE_CLAIM_ANNUAL_KOBO = 5000000;
export const SELLOUT_REPORT_MONTHLY_CATEGORY_KOBO = 15000000;
export const CREDIT_REFERRAL_BPS = 100;
export const REVENUE_LINE_MAX_BPS = 3500;
export const BRAND_REVENUE_MAX_BPS = 4000;
export const REVENUE_DIVERSIFICATION_START_MONTH = 12;

// docs/spec/nfr.md: availability, latency, recovery and capacity targets.
export const RATE_LIMIT_SIGNED_IN_PER_MINUTE = 120;
export const RATE_LIMIT_ANONYMOUS_PER_MINUTE = 30;
export const RATE_LIMIT_WINDOW_SECONDS = 60;
export const RELAY_MAX_ATTEMPTS = 10;
export const RELAY_FIRST_RETRY_SECONDS = 5;
export const RELAY_RETRY_MULTIPLIER = 2;
export const RELAY_MAX_RETRY_DELAY_SECONDS = 600;
export const RELAY_RETRY_JITTER_BPS = 2000;
export const CRITICAL_SERVICES_MONTHLY_AVAILABILITY_BPS = 9990;
export const OTHER_SERVICES_MONTHLY_AVAILABILITY_BPS = 9950;
export const LATENCY_TARGET_PERCENTILE = 95;
export const SALE_VERIFICATION_P95_UNDER_SECONDS = 2;
export const OTP_DELIVERY_P95_UNDER_SECONDS = 10;
export const SEARCH_P95_UNDER_SECONDS = 1;
export const COMMITTED_TRANSACTION_LOSS_MAX = 0;
export const BACKUP_RECOVERY_POINT_MAX_SECONDS = 60;
export const FAILOVER_MAX_SECONDS = 30;
export const BACKUP_RESTORE_MAX_HOURS = 1;
export const VERIFIED_SALES_PEAK_PER_SECOND = 50;
export const PRIVACY_AGGREGATE_MIN_SHOPPERS = 20;
export const OFFLINE_UNSYNCED_SALES_MAX_DAYS = 7;
export const SALE_SYNC_RETRY_SECONDS = 30;
export const FIELD_WORK_SYNC_RETRY_SECONDS = 30;
export const PHOTO_MAX_EDGE_PX = 1280;
export const PHOTO_JPEG_QUALITY_PERCENT = 70;
export const PHOTO_MAX_BYTES = 600000;
export const AUDIT_MAX_PHOTOS = 10;
export const PAYOUT_RUN_APPROVALS = 2;
export const SECURITY_EXTERNAL_TEST_INTERVAL_MONTHS = 6;
// T03 Identity: sign-in codes (5 minutes, 5 tries, from the T03 prompt), the request limits
// per phone and per device that nfr.md asks for, and token lifetimes (DECISIONS.md, T03).
export const SIGN_IN_CODE_DIGITS = 6;
export const SIGN_IN_CODE_TTL_SECONDS = 300;
export const SIGN_IN_CODE_MAX_ATTEMPTS = 5;
export const SIGN_IN_CODE_RESEND_SECONDS = 60;
export const SIGN_IN_CODES_PER_PHONE_PER_HOUR = 5;
export const SIGN_IN_CODES_PER_DEVICE_PER_HOUR = 10;
export const ACCESS_TOKEN_MINUTES = 15;
export const REFRESH_TOKEN_DAYS = 30;
// T03 Identity: shop staff PINs, locked like the shopper transaction PIN (DECISIONS.md, T03).
export const STAFF_PIN_DIGITS = 4;
export const STAFF_PIN_MAX_ATTEMPTS = 5;
export const STAFF_PIN_LOCK_MINUTES = 30;
// T03 Identity: how long the API keeps Keycloak's signing keys, and the shortest gap between
// fetches when a token names a key it does not have.
export const WEB_SIGNING_KEYS_CACHE_SECONDS = 600;
export const WEB_SIGNING_KEYS_MIN_REFETCH_SECONDS = 60;
// T07 Notifications: how long one channel has to take a code before the next is tried
// (T07 prompt); OTP_DELIVERY_P95_UNDER_SECONDS is the end-to-end target.
export const NOTIFY_CODE_CHANNEL_TIMEOUT_SECONDS = 5;
// Apps: how long one API call may wait before the app gives up and says Chappi is unreachable,
// so a sleeping or lost server never leaves a button spinning.
export const APP_REQUEST_TIMEOUT_SECONDS = 45;
// T10 Rewards posting: how long a queued message (a sale receipt) waits on one channel's provider.
export const NOTIFY_QUEUED_CHANNEL_TIMEOUT_SECONDS = 10;
// T06 Offers and stock: how far "nearby" reaches unless the shopper widens it, the widest it
// goes, and how many changes one offline sync batch may carry (DECISIONS.md, T06).
export const NEARBY_DEFAULT_RADIUS_METRES = 3000;
export const NEARBY_MIN_RADIUS_METRES = 100;
export const NEARBY_MAX_RADIUS_METRES = 50000;
export const SYNC_BATCH_MAX_CHANGES = 500;

// docs/spec/players.md and docs/spec/flows/in-store-sale.md: service targets.
export const POINTS_POSTING_MAX_SECONDS = 10;
export const MERCHANT_SUPPORT_MAX_MINUTES = 15;
export const MERCHANT_ONBOARDING_UNDER_HOURS = 1;
export const MERCHANT_PAYOUT_MAX_DAYS = 1;
export const DISTRIBUTOR_PAYMENT_MAX_DAYS = 1;
export const CASHIER_SALE_UNDER_SECONDS = 20;
export const STORE_CLOSE_RECONCILIATION_TOLERANCE_BPS = 50;
export const BRAND_RESULTS_MAX_MINUTES = 5;
export const OFFLINE_SALE_VERIFICATION_MAX_HOURS = 24;
export const FRAUD_CHECK_UNDER_MILLISECONDS = 200;

// Shopper app (U06e). Provisional until counsel and support confirm them (DECISIONS.md): the
// privacy policy version recorded with each consent answer, where the terms and the privacy
// policy are published, and the support number for WhatsApp and calls (empty: the app sends the
// shopper to the in-app chat instead).
export const PRIVACY_POLICY_VERSION = 'draft-2026-12';
export const TERMS_URL = 'https://chappi.store/terms';
export const PRIVACY_POLICY_URL = 'https://chappi.store/privacy';
export const SUPPORT_PHONE: string = '';
