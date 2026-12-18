import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OFFER_CONFIRMATION_EXPIRY_DAYS,
  ONLINE_ORDER_COMMISSION_BPS,
  CAMPAIGN_HOLDOUT_BPS,
  CITY_LAUNCH_MIN_DISTRIBUTORS,
  FOLLOW_UP_VISIT_DAYS,
  CAMPAIGN_MIN_REWARDS_SHARE_BPS,
  CAMPAIGN_SETUP_FEE_KOBO,
  CREDIT_REPAYMENT_MAX_PAYOUT_BPS,
  GROWTH_CREDIT_MAX_KOBO,
  GROWTH_CREDIT_MAX_MONTHS_OF_SALES,
  GROWTH_CREDIT_MAX_TERM_MONTHS,
  MERCHANT_CREDIT_MAX_AVERAGE_PURCHASE_WEEKS,
  MERCHANT_MONTHLY_FEE_CAP_BPS,
  ORDER_ACCEPTANCE_MINUTES,
  POINT_VALUE_KOBO,
  PRIVACY_AGGREGATE_MIN_SHOPPERS,
  REWARDS_FEE_BPS,
  SHOP_ACTIVATION_BONUS_KOBO,
  VERIFIED_BUYER_FEE_KOBO,
  RESTOCK_ROUTING_FEE_BPS,
  SALE_QR_EXPIRY_MINUTES,
  TRANSACTION_PIN_LOCK_MINUTES,
  TRANSACTION_PIN_MAX_ATTEMPTS,
} from '../../config/params.js';
import * as params from '../../config/params.js';
import contract from '../openapi.json' with { type: 'json' };
import { problems, type Schema } from './check.js';
import { apiMode, createApi, reachOrGiveUp, UNREACHABLE } from './client.js';
import {
  SAMPLE_PHONE_CODE,
  SAMPLE_SHOPPER_PIN,
  seed,
} from './mock/fixtures.js';
import { repaymentToday } from './mock/credit.js';
import { capRebate } from './mock/ledger.js';
import { pickHoldout } from './mock/rewards.js';
import { noteVerifiedSale } from './mock/fieldwork.js';
import { createMockFetch, handlers, routes } from './mock/router.js';

const root = contract as unknown as {
  components: { schemas: Record<string, Schema> };
};
const NOW = new Date('2026-12-06T08:00:00Z');

type Mock = typeof fetch;
const MERCHANT = 'mock-merchant';
const SHOPPER = 'mock-shopper';
const DISTRIBUTOR = 'mock-distributor';
const BRAND = 'mock-brand';
const SUPPORT = 'mock-ops-support';
const FRAUD = 'mock-ops-fraud';
const FINANCE = 'mock-ops-finance';
const ADMIN = 'mock-ops-admin';
const SALE = {
  clientSaleId: 'phone-sale-0001',
  lines: [
    { productId: 'p-malt', quantity: 2 },
    { productId: 'p-noodles', quantity: 3 },
  ],
};
const ORDER = {
  clientOrderId: 'phone-order-0001',
  storeId: 'st-alhaji-musa',
  fulfilment: 'pickup',
  lines: [
    { productId: 'p-milk', quantity: 2 },
    { productId: 'p-water', quantity: 4 },
  ],
};
const placeOrder = (mock: Mock) =>
  call(mock, 'post', '/v1/orders', ORDER, 'order-key', SHOPPER);
const accepted = async (mock: Mock) => {
  await placeOrder(mock);
  await call(mock, 'post', '/v1/orders/order-1/accept', {}, 'accept-key');
};
const ready = async (mock: Mock) => {
  await accepted(mock);
  await call(
    mock,
    'post',
    '/v1/orders/order-1/ready',
    { unavailableProductIds: [] },
    'ready-key',
  );
};
const RESTOCK = {
  clientOrderId: 'phone-restock-0001',
  supplierId: 'sup-northern-star',
  payment: 'pay_on_delivery',
  lines: [
    { productId: 'p-malt', quantity: 24 },
    { productId: 'p-milk', quantity: 12 },
  ],
};
const WINDOW = { from: '2026-12-07T09:00:00Z', to: '2026-12-07T13:00:00Z' };
const placeRestock = (mock: Mock) =>
  call(
    mock,
    'post',
    '/v1/stores/st-alhaji-musa/restock-orders',
    RESTOCK,
    'restock-key',
  );
const acceptedRestock = async (mock: Mock) => {
  await placeRestock(mock);
  await call(
    mock,
    'post',
    '/v1/restock-orders/restock-1/accept',
    WINDOW,
    'accept-restock',
    DISTRIBUTOR,
  );
};
const AIRTIME = {
  clientPurchaseId: 'phone-bill-0001',
  billerId: 'mtn-airtime',
  customerId: '+2348030000002',
  amountKobo: 100000,
  payWith: 'points',
  approval: { method: 'pin', pin: '1357' },
};
const STOCK_CREDIT = {
  type: 'stock',
  product: 'non_interest',
  consentToShareSalesHistory: true,
};
const CAMPAIGN = {
  clientCampaignId: 'brand-campaign-0001',
  name: 'Sunrise Malt December push',
  type: 'points_on_purchase',
  productIds: ['p-malt'],
  cities: ['abuja'],
  startsOn: '2026-12-06',
  endsOn: '2026-12-31',
  shopperPointsPerUnit: 60,
  merchantBonusPerUnitKobo: 2500,
  budgetKobo: 200_000_000,
};
const draftCampaign = (mock: Mock) =>
  call(mock, 'post', '/v1/campaigns', CAMPAIGN, 'campaign-key', BRAND);
const certified = async (mock: Mock) => {
  await draftCampaign(mock);
  await call(
    mock,
    'post',
    '/v1/campaigns/campaign-1/certificate',
    { certificateNumber: 'FCCPC-2026-0412' },
    'cert-key',
    BRAND,
  );
};
const launched = async (mock: Mock) => {
  await certified(mock);
  await call(
    mock,
    'post',
    '/v1/campaigns/campaign-1/launch',
    {},
    'launch-key',
    BRAND,
  );
};
const joinedCampaign = async (mock: Mock) => {
  await launched(mock);
  await call(
    mock,
    'post',
    '/v1/stores/st-alhaji-musa/campaigns/campaign-1/join',
    {},
    'join-key',
  );
};
const HOLD = {
  amountKobo: 8_650_000,
  note: 'Malt sales five times baseline; hold bonuses pending a visit',
};
const held = (mock: Mock) =>
  call(
    mock,
    'post',
    '/v1/ops/fraud-cases/case-1/hold',
    HOLD,
    'hold-key',
    FRAUD,
  );
const releaseRequested = async (mock: Mock) => {
  await held(mock);
  const body = {
    action: 'release_hold',
    note: 'Field visit found a wholesale buyer, not fraud',
  };
  await call(
    mock,
    'post',
    '/v1/ops/fraud-cases/case-1/actions',
    body,
    'request-key',
    FRAUD,
  );
};
const NEW_PRODUCT = {
  clientSubmissionId: 'store-product-0001',
  brand: 'Mama Hadiza',
  name: 'Kuli kuli',
  size: 'Small bag',
  category: 'Snacks',
  gtin: null,
};
const deletionRequested = (mock: Mock) =>
  call(
    mock,
    'post',
    '/v1/me/data-requests',
    { kind: 'deletion' },
    'data-key',
    SHOPPER,
  );
const makeSale = (mock: Mock) =>
  call(mock, 'post', '/v1/stores/st-alhaji-musa/sales', SALE);

// One working request per operation. A new route in the contract fails this test until it has
// an example here and a handler in the mock.
const AGENT = 'mock-field-agent';
const SUPERVISOR = 'mock-field-supervisor';
const CITY_MANAGER = 'mock-city-manager';
const AUDIT = {
  open: true,
  realTraffic: true,
  stripsOnShelf: true,
  photoUrls: ['https://media.chappi.store/shelf-1.jpg'],
  note: '',
};
const NEW_SHOP = {
  clientOnboardingId: 'phone-onb-0001',
  prospectId: 'pr-mararaba',
  shopName: 'Mararaba Mini Mart',
  ownerName: 'Malam Ibrahim',
  ownerPhone: '+2347030001180',
  shopType: 'provisions',
};
const SHOP_PLACE = {
  photoUrl: 'https://media.chappi.store/shop-front.jpg',
  lat: 9.0347,
  lng: 7.5926,
  accuracyMetres: 6,
  landmark: 'Near Mararaba junction',
};
const SHOP_KIT = {
  qrStand: true,
  shelfStrips: 10,
  doorSticker: true,
  productsAdded: 20,
};
const OB = '/v1/field/onboardings/ob-phone-onb-0001';
const onboard = async (mock: Mock, steps: ('location' | 'kit')[] = []) => {
  await call(
    mock,
    'post',
    '/v1/field/onboardings',
    NEW_SHOP,
    'onb-start',
    AGENT,
  );
  if (steps.includes('location'))
    await call(mock, 'put', `${OB}/location`, SHOP_PLACE, 'onb-place', AGENT);
  if (steps.includes('kit'))
    await call(mock, 'put', `${OB}/kit`, SHOP_KIT, 'onb-kit', AGENT);
};
const CASHIER = {
  phone: '+2348030000031',
  name: 'Hauwa',
  role: 'cashier',
  pin: '1234',
};
const shopDevice = (mock: Mock) =>
  call(
    mock,
    'post',
    '/v1/stores/st-alhaji-musa/devices',
    { platform: 'android' },
    'dev-setup',
  );
const addCashier = (mock: Mock) =>
  call(mock, 'post', '/v1/stores/st-alhaji-musa/staff', CASHIER, 'staff-setup');
const deviceWithCashier = async (mock: Mock) => {
  await addCashier(mock);
  await shopDevice(mock);
};
const claimMalt = (mock: Mock) =>
  call(
    mock,
    'post',
    '/v1/brands/br-sunrise/claims',
    { productId: 'p-malt' },
    'claim-setup',
    BRAND,
  );
const EXAMPLES: Record<
  string,
  {
    path: string;
    body?: unknown;
    token?: string;
    status?: number;
    setup?: (mock: Mock) => Promise<unknown>;
  }
> = {
  getMe: { path: '/v1/me' },
  setMyLanguage: { path: '/v1/me/language', body: { language: 'ha' } },
  getStore: { path: '/v1/stores/st-alhaji-musa' },
  listStoreOffers: {
    path: '/v1/stores/st-alhaji-musa/offers?includeHidden=true',
  },
  searchProducts: { path: '/v1/catalogue/products?barcode=2000000000015' },
  createSale: {
    path: '/v1/stores/st-alhaji-musa/sales',
    body: SALE,
    status: 201,
  },
  listStoreSales: { path: '/v1/stores/st-alhaji-musa/sales', setup: makeSale },
  getSale: { path: '/v1/sales/sale-1', setup: makeSale },
  sendSalePhoneCode: {
    path: '/v1/sales/sale-1/phone-code',
    body: { phone: '+2348030000002' },
    setup: makeSale,
  },
  confirmSalePhoneCode: {
    path: '/v1/sales/sale-1/phone-code/confirm',
    body: { code: SAMPLE_PHONE_CODE },
    setup: async (mock) => {
      await makeSale(mock);
      await call(
        mock,
        'post',
        '/v1/sales/sale-1/phone-code',
        { phone: '+2348030000002' },
        'code-key-1',
      );
    },
  },
  claimSale: {
    path: '/v1/sale-claims',
    body: { token: 'qr-sale-1', payWithPoints: false },
    token: SHOPPER,
    setup: makeSale,
  },
  placeOrder: { path: '/v1/orders', body: ORDER, token: SHOPPER, status: 201 },
  listMyOrders: { path: '/v1/me/orders', token: SHOPPER, setup: placeOrder },
  listStoreOrders: {
    path: '/v1/stores/st-alhaji-musa/orders?status=placed',
    setup: placeOrder,
  },
  getOrder: { path: '/v1/orders/order-1', setup: placeOrder },
  acceptOrder: {
    path: '/v1/orders/order-1/accept',
    body: {},
    setup: placeOrder,
  },
  markOrderReady: {
    path: '/v1/orders/order-1/ready',
    body: { unavailableProductIds: ['p-water'] },
    setup: accepted,
  },
  handOverOrder: {
    path: '/v1/orders/order-1/handover',
    body: { code: '107919' },
    setup: ready,
  },
  cancelOrder: {
    path: '/v1/orders/order-1/cancel',
    body: { reason: 'shop_closed' },
    setup: placeOrder,
  },
  listStoreSuppliers: { path: '/v1/stores/st-alhaji-musa/suppliers' },
  listSupplierOffers: { path: '/v1/suppliers/sup-northern-star/offers' },
  placeRestockOrder: {
    path: '/v1/stores/st-alhaji-musa/restock-orders',
    body: RESTOCK,
    status: 201,
  },
  listStoreRestockOrders: {
    path: '/v1/stores/st-alhaji-musa/restock-orders',
    setup: placeRestock,
  },
  listSupplierRestockOrders: {
    path: '/v1/suppliers/sup-northern-star/restock-orders?status=placed',
    token: DISTRIBUTOR,
    setup: placeRestock,
  },
  getRestockOrder: {
    path: '/v1/restock-orders/restock-1',
    token: DISTRIBUTOR,
    setup: placeRestock,
  },
  acceptRestockOrder: {
    path: '/v1/restock-orders/restock-1/accept',
    body: WINDOW,
    token: DISTRIBUTOR,
    setup: placeRestock,
  },
  declineRestockOrder: {
    path: '/v1/restock-orders/restock-1/decline',
    body: { reason: 'Malt out of stock until Thursday' },
    token: DISTRIBUTOR,
    setup: placeRestock,
  },
  dispatchRestockOrder: {
    path: '/v1/restock-orders/restock-1/dispatch',
    token: DISTRIBUTOR,
    setup: acceptedRestock,
  },
  confirmRestockDelivery: {
    path: '/v1/restock-orders/restock-1/confirm-delivery',
    body: {
      lines: [
        { productId: 'p-malt', receivedQuantity: 24 },
        { productId: 'p-milk', receivedQuantity: 12 },
      ],
    },
    setup: acceptedRestock,
  },
  getStoreWallet: { path: '/v1/stores/st-alhaji-musa/wallet', setup: makeSale },
  listBanks: { path: '/v1/banks' },
  uploadPhoto: {
    path: '/v1/photos',
    body: { contentType: 'image/jpeg', dataBase64: '/9j/4AAQSkZJRg==' },
    token: AGENT,
    status: 201,
  },
  listStorePayouts: { path: '/v1/stores/st-alhaji-musa/payouts' },
  getPayout: { path: '/v1/payouts/payout-2026-12-04' },
  listMonthlyStatements: { path: '/v1/stores/st-alhaji-musa/statements' },
  setPayoutAccount: {
    path: '/v1/stores/st-alhaji-musa/payout-account',
    body: { bankCode: '232', accountNumber: '0123457788' },
  },
  listBillers: { path: '/v1/bills/billers?kind=electricity' },
  buyBill: {
    path: '/v1/bill-purchases',
    body: AIRTIME,
    token: SHOPPER,
    status: 201,
  },
  listBillPurchases: {
    path: '/v1/bill-purchases',
    token: SHOPPER,
    setup: (mock) =>
      call(mock, 'post', '/v1/bill-purchases', AIRTIME, 'bill-setup', SHOPPER),
  },
  getStoreCredit: { path: '/v1/stores/st-alhaji-musa/credit' },
  applyForCredit: {
    path: '/v1/stores/st-alhaji-musa/credit/applications',
    body: STOCK_CREDIT,
    status: 201,
  },
  listCreditApplications: {
    path: '/v1/stores/st-alhaji-musa/credit/applications',
    setup: (mock) =>
      call(
        mock,
        'post',
        '/v1/stores/st-alhaji-musa/credit/applications',
        STOCK_CREDIT,
        'credit-setup',
      ),
  },
  createCampaign: {
    path: '/v1/campaigns',
    body: CAMPAIGN,
    token: BRAND,
    status: 201,
  },
  listCampaigns: { path: '/v1/campaigns', token: BRAND, setup: draftCampaign },
  getCampaign: {
    path: '/v1/campaigns/campaign-1',
    token: BRAND,
    setup: draftCampaign,
  },
  addCampaignCertificate: {
    path: '/v1/campaigns/campaign-1/certificate',
    body: { certificateNumber: 'FCCPC-2026-0412' },
    token: BRAND,
    setup: draftCampaign,
  },
  launchCampaign: {
    path: '/v1/campaigns/campaign-1/launch',
    body: {},
    token: BRAND,
    setup: certified,
  },
  pauseCampaign: {
    path: '/v1/campaigns/campaign-1/pause',
    body: {},
    token: BRAND,
    setup: launched,
  },
  resumeCampaign: {
    path: '/v1/campaigns/campaign-1/resume',
    body: {},
    token: BRAND,
    setup: async (mock) => {
      await launched(mock);
      await call(
        mock,
        'post',
        '/v1/campaigns/campaign-1/pause',
        {},
        'pause-key',
        BRAND,
      );
    },
  },
  endCampaign: {
    path: '/v1/campaigns/campaign-1/end',
    body: {},
    token: BRAND,
    setup: launched,
  },
  getBrandWallet: { path: '/v1/brand/wallet', token: BRAND },
  listStoreCampaigns: {
    path: '/v1/stores/st-alhaji-musa/campaigns',
    setup: launched,
  },
  joinCampaign: {
    path: '/v1/stores/st-alhaji-musa/campaigns/campaign-1/join',
    body: {},
    setup: launched,
  },
  getCampaignResults: {
    path: '/v1/campaigns/campaign-1/results',
    token: BRAND,
    setup: joinedCampaign,
  },
  listShopperOffers: {
    path: '/v1/offers',
    token: SHOPPER,
    setup: joinedCampaign,
  },
  getSupplierProfile: {
    path: '/v1/suppliers/sup-northern-star/profile',
    token: DISTRIBUTOR,
  },
  listSupplierStores: {
    path: '/v1/suppliers/sup-northern-star/stores',
    token: DISTRIBUTOR,
  },
  listSupplierSettlements: {
    path: '/v1/suppliers/sup-northern-star/settlements',
    token: DISTRIBUTOR,
  },
  setSupplierOffer: {
    path: '/v1/suppliers/sup-northern-star/offers/p-soap',
    body: { priceKobo: 52000, minimumQuantity: 12 },
    token: DISTRIBUTOR,
  },
  listSupplierCampaigns: {
    path: '/v1/suppliers/sup-northern-star/campaigns',
    token: DISTRIBUTOR,
    setup: launched,
  },
  listSupplierReps: {
    path: '/v1/suppliers/sup-northern-star/reps',
    token: DISTRIBUTOR,
  },
  listFraudCases: { path: '/v1/ops/fraud-cases?status=open', token: SUPPORT },
  getFraudCase: { path: '/v1/ops/fraud-cases/case-1', token: SUPPORT },
  addFraudCaseNote: {
    path: '/v1/ops/fraud-cases/case-1/notes',
    body: { note: 'Field agent found the shelf empty' },
    token: FRAUD,
  },
  holdFraudCase: {
    path: '/v1/ops/fraud-cases/case-1/hold',
    body: HOLD,
    token: FRAUD,
  },
  requestFraudAction: {
    path: '/v1/ops/fraud-cases/case-1/actions',
    body: {
      action: 'clawback',
      amountKobo: 4_000_000,
      note: 'Phone farm confirmed by field visit',
    },
    token: FRAUD,
    setup: held,
  },
  approveFraudAction: {
    path: '/v1/ops/fraud-cases/case-1/actions/approve',
    body: {},
    token: FINANCE,
    setup: releaseRequested,
  },
  rejectFraudAction: {
    path: '/v1/ops/fraud-cases/case-1/actions/reject',
    body: { note: 'Wait for the second visit' },
    token: ADMIN,
    setup: releaseRequested,
  },
  listPayoutRuns: { path: '/v1/ops/payout-runs', token: FINANCE },
  approvePayoutRun: {
    path: '/v1/ops/payout-runs/run-2026-12-05/approve',
    body: {},
    token: FINANCE,
  },
  listAuditLog: { path: '/v1/ops/audit-log', token: ADMIN, setup: held },
  listOpsMerchants: { path: '/v1/ops/merchants?q=nyanya', token: SUPPORT },
  getOpsMerchant: { path: '/v1/ops/merchants/st-dala', token: SUPPORT },
  addMerchantNote: {
    path: '/v1/ops/merchants/st-barka/notes',
    body: { note: 'Owner asked about the Pro plan' },
    token: SUPPORT,
  },
  setMerchantStatus: {
    path: '/v1/ops/merchants/st-dala/status',
    body: { status: 'suspended', note: 'Phone farm' },
    token: FRAUD,
  },
  findOpsShoppers: {
    path: '/v1/ops/shoppers?phone=%2B2348030000002',
    token: SUPPORT,
  },
  getShopperPointsHistory: {
    path: '/v1/ops/shoppers/u-aisha/points',
    token: SUPPORT,
  },
  requestMyData: {
    path: '/v1/me/data-requests',
    body: { kind: 'access' },
    token: SHOPPER,
    status: 201,
  },
  listDataRequests: {
    path: '/v1/ops/data-requests',
    token: SUPPORT,
    setup: deletionRequested,
  },
  completeDataRequest: {
    path: '/v1/ops/data-requests/data-1/complete',
    body: { note: 'Account and phone number deleted' },
    token: SUPPORT,
    setup: deletionRequested,
  },
  submitProduct: {
    path: '/v1/catalogue/submissions',
    body: NEW_PRODUCT,
    status: 201,
  },
  listCatalogueSubmissions: {
    path: '/v1/ops/catalogue/submissions',
    token: SUPPORT,
  },
  approveCatalogueSubmission: {
    path: '/v1/ops/catalogue/submissions/p-tomato/approve',
    body: {},
    token: SUPPORT,
  },
  rejectCatalogueSubmission: {
    path: '/v1/ops/catalogue/submissions/p-tomato/reject',
    body: { note: 'Add a photo of the basket' },
    token: ADMIN,
  },
  openSupportTicket: {
    path: '/v1/support/tickets',
    body: { subject: 'Payout not seen', text: 'My payout has not come today.' },
    status: 201,
  },
  listMySupportTickets: { path: '/v1/support/tickets' },
  replyToSupportTicket: {
    path: '/v1/support/tickets/tk-1/messages',
    body: { text: 'I can see it. The points are with your customer now.' },
    token: SUPPORT,
  },
  listSupportInbox: { path: '/v1/ops/support/tickets', token: SUPPORT },
  getSupportTicket: { path: '/v1/ops/support/tickets/tk-1', token: SUPPORT },
  resolveSupportTicket: {
    path: '/v1/ops/support/tickets/tk-1/resolve',
    body: { note: 'Offline sale synced; points posted' },
    token: SUPPORT,
  },
  getOpsSettings: { path: '/v1/ops/settings', token: SUPPORT },
  getFieldSummary: { path: '/v1/ops/field?city=abuja', token: ADMIN },
  getFieldAgent: { path: '/v1/ops/field/agents/fa-sani', token: ADMIN },
  assignRideAlong: {
    path: '/v1/ops/field/agents/fa-sani/ride-along',
    body: { on: '2026-12-08' },
    token: ADMIN,
  },
  listFieldHubs: { path: '/v1/ops/field/hubs?city=abuja', token: ADMIN },
  listCities: { path: '/v1/ops/cities', token: ADMIN },
  getCityChecklist: { path: '/v1/ops/cities/kaduna/checklist', token: ADMIN },
  completeChecklistItem: {
    path: '/v1/ops/cities/kaduna/checklist/launch_budget_released/done',
    body: { note: 'Budget approved by the board' },
    token: ADMIN,
  },
  getFieldToday: { path: '/v1/field/today', token: AGENT },
  getProspect: { path: '/v1/field/prospects/pr-mararaba', token: AGENT },

  startOnboarding: {
    path: '/v1/field/onboardings',
    body: NEW_SHOP,
    token: AGENT,
    status: 201,
  },
  getOnboarding: { path: OB, token: AGENT, setup: (mock) => onboard(mock) },
  setOnboardingLocation: {
    path: `${OB}/location`,
    body: SHOP_PLACE,
    token: AGENT,
    setup: (mock) => onboard(mock),
  },
  setOnboardingKit: {
    path: `${OB}/kit`,
    body: SHOP_KIT,
    token: AGENT,
    setup: (mock) => onboard(mock),
  },
  finishOnboarding: {
    path: `${OB}/finish`,
    body: {},
    token: AGENT,
    setup: (mock) => onboard(mock, ['location', 'kit']),
  },

  recordProspectOutcome: {
    path: '/v1/field/prospects/pr-sule/outcome',
    body: { outcome: 'not_interested', reason: 'fees' },
    token: AGENT,
  },
  getFieldKit: { path: '/v1/field/kit', token: AGENT },
  requestKit: {
    path: '/v1/field/kit-requests',
    body: { item: 'doorStickers', quantity: 20 },
    token: AGENT,
    status: 201,
  },
  listFollowUps: { path: '/v1/field/follow-ups', token: AGENT },
  recordFollowUpVisit: {
    path: '/v1/field/follow-ups/st-bello/visits',
    body: { actions: ['showed_sale', 'added_products'] },
    token: AGENT,
  },
  listFieldAudits: { path: '/v1/field/audits', token: AGENT },
  submitFieldAudit: {
    path: '/v1/field/audits/au-halima',
    body: AUDIT,
    token: AGENT,
  },
  getFieldTeam: { path: '/v1/field/team', token: SUPERVISOR },
  getTeamAgent: { path: '/v1/field/team/fa-sani', token: SUPERVISOR },
  sendSignInCode: {
    path: '/v1/auth/codes',
    body: { phone: '+2348030000001' },
    status: 202,
  },
  signIn: {
    path: '/v1/auth/sessions',
    body: { phone: '+2348030000001', code: SAMPLE_PHONE_CODE },
    status: 201,
  },
  refreshSession: {
    path: '/v1/auth/refresh',
    body: { refreshToken: 'refresh:mock-merchant' },
    status: 201,
  },
  signOut: {
    path: '/v1/auth/sign-out',
    body: { refreshToken: 'refresh:mock-merchant' },
  },
  setMyProfile: {
    path: '/v1/me/profile',
    body: { name: 'Aisha Bello', homeAreaId: null },
    token: SHOPPER,
  },
  getStarterList: { path: '/v1/catalogue/starter-lists/provisions' },
  listBrandClaims: {
    path: '/v1/brands/br-sunrise/claims',
    token: BRAND,
    setup: claimMalt,
  },
  requestBrandClaim: {
    path: '/v1/brands/br-sunrise/claims',
    body: { productId: 'p-malt' },
    token: BRAND,
    status: 201,
  },
  listClaimRequests: {
    path: '/v1/ops/catalogue/claims',
    token: ADMIN,
    setup: claimMalt,
  },
  approveBrandClaim: {
    path: '/v1/ops/catalogue/claims/claim-1/approve',
    token: ADMIN,
    setup: claimMalt,
  },
  rejectBrandClaim: {
    path: '/v1/ops/catalogue/claims/claim-1/reject',
    body: { note: 'Not made by this brand' },
    token: ADMIN,
    setup: claimMalt,
  },
  setMyPushToken: {
    path: '/v1/me/push-token',
    body: { token: 'fcm-token-12345', platform: 'android', app: 'merchant' },
  },
  getMyPinState: { path: '/v1/me/transaction-pin', token: SHOPPER },
  setMyTransactionPin: {
    path: '/v1/me/transaction-pin',
    body: { pin: '2468', currentPin: SAMPLE_SHOPPER_PIN },
    token: SHOPPER,
  },
  setMyFingerprint: {
    path: '/v1/me/fingerprint',
    body: { enabled: true, pin: SAMPLE_SHOPPER_PIN },
    token: SHOPPER,
  },
  listMyConsents: { path: '/v1/me/consents', token: SHOPPER },
  recordMyConsent: {
    path: '/v1/me/consents',
    body: {
      purpose: 'privacy',
      granted: true,
      policyVersion: '2026-12',
      source: 'shopper_app',
    },
    token: SHOPPER,
    status: 201,
  },
  registerShopDevice: {
    path: '/v1/stores/st-alhaji-musa/devices',
    body: { platform: 'android' },
    status: 201,
  },
  revokeShopDevice: {
    path: '/v1/stores/st-alhaji-musa/devices/dev-1',
    setup: shopDevice,
  },
  listStoreStaff: {
    path: '/v1/stores/st-alhaji-musa/staff',
    setup: addCashier,
  },
  addStoreStaff: {
    path: '/v1/stores/st-alhaji-musa/staff',
    body: CASHIER,
    status: 201,
  },
  setStaffPin: {
    path: '/v1/stores/st-alhaji-musa/staff/staff-1/pin',
    body: { pin: '4321' },
    setup: addCashier,
  },
  removeStoreStaff: {
    path: '/v1/stores/st-alhaji-musa/staff/staff-1',
    setup: addCashier,
  },
  listDeviceStaff: {
    path: '/v1/devices/dev-2/staff',
    setup: deviceWithCashier,
  },
  staffSignIn: {
    path: '/v1/auth/staff-sessions',
    body: {
      deviceId: 'dev-2',
      deviceSecret: 'secret-dev-2',
      userId: 'staff-1',
      pin: '1234',
    },
    status: 201,
    setup: deviceWithCashier,
  },
  setStoreOffer: {
    path: '/v1/stores/st-alhaji-musa/offers/p-malt',
    body: { priceKobo: 65000, stock: 40 },
  },
  getMyPoints: { path: '/v1/me/points', token: SHOPPER },
  listMyPointsHistory: { path: '/v1/me/points/history', token: SHOPPER },
  getMyCheckIn: { path: '/v1/me/check-ins', token: SHOPPER },
  checkIn: { path: '/v1/me/check-ins', token: SHOPPER, status: 201 },
  listStores: { path: '/v1/stores', token: SHOPPER },
  getMyShoppingList: { path: '/v1/me/shopping-list', token: SHOPPER },
  setMyShoppingListItem: {
    path: '/v1/me/shopping-list/items/p-malt',
    body: { quantity: 2 },
    token: SHOPPER,
  },
  listMyNotifications: { path: '/v1/me/notifications', token: SHOPPER },
  markMyNotificationsRead: {
    path: '/v1/me/notifications/read',
    token: SHOPPER,
  },
  getOrderPayment: {
    path: '/v1/orders/order-1/payment',
    token: SHOPPER,
    setup: placeOrder,
  },
  receivePaymentCallback: {
    path: '/v1/payments/callbacks/fake',
    body: {
      reference: 'order-1',
      transferId: 'tr-1',
      amountKobo: 120_000,
      paidAt: '2026-12-16T10:00:00.000Z',
    },
    token: SHOPPER,
    setup: placeOrder,
  },
  payOrderWithPoints: {
    path: '/v1/orders/order-1/pay-with-points',
    body: { approval: { method: 'pin', pin: SAMPLE_SHOPPER_PIN } },
    token: SHOPPER,
    setup: placeOrder,
  },
  setStorePointsRate: {
    path: '/v1/stores/st-alhaji-musa/points-rate',
    body: { pointsRateBps: 200 },
  },
  listNearbyOffers: {
    path: '/v1/catalogue/products/p-malt/nearby?lat=6.5&lng=3.35&radiusM=50000',
    token: SHOPPER,
  },
  syncStoreOffers: {
    path: '/v1/stores/st-alhaji-musa/sync',
    body: {
      clientBatchId: 'batch-1',
      changes: [
        {
          clientId: 'c-1',
          productId: 'p-malt',
          knownVersion: 1,
          priceKobo: 66000,
          stock: 30,
        },
      ],
    },
  },
};

type Operation = {
  responses: Record<
    string,
    { content?: { 'application/json': { schema: Schema } } }
  >;
};

function operation(path: string, method: string): Operation {
  return (contract.paths as Record<string, Record<string, Operation>>)[path][
    method
  ];
}

async function call(
  mock: Mock,
  method: string,
  path: string,
  body?: unknown,
  key = 'key-12345',
  token = MERCHANT,
) {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  const init: RequestInit = { method: method.toUpperCase(), headers };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }
  if (method !== 'get') headers['Idempotency-Key'] = key.padEnd(8, '-');
  const response = await mock(`http://mock.chappi${path}`, init);
  return { status: response.status, body: await response.json() };
}

describe('mock server', () => {
  it('has a handler and an example for every operation in the contract, and nothing extra', () => {
    const ids = routes.map((r) => r.operationId).sort();
    expect(Object.keys(handlers).sort()).toEqual(ids);
    expect(Object.keys(EXAMPLES).sort()).toEqual(ids);
  });

  it('answers every route with data that matches the contract', async () => {
    for (const [template, methods] of Object.entries(contract.paths)) {
      for (const [method, op] of Object.entries(
        methods as Record<string, { operationId: string }>,
      )) {
        const example = EXAMPLES[op.operationId];
        const mock = createMockFetch({ now: () => NOW });
        await example.setup?.(mock);
        const reply = await call(
          mock,
          method,
          example.path,
          example.body,
          'example-key',
          example.token,
        );
        const status = example.status ?? 200;
        expect(reply.status, op.operationId).toBe(status);
        const schema = operation(template, method).responses[String(status)]
          .content!['application/json'].schema;
        expect(problems(reply.body, schema, root), op.operationId).toEqual([]);
      }
    }
  });

  it('seeds data that matches the contract', () => {
    const data = seed(NOW);
    expect(
      problems(data.me, { $ref: '#/components/schemas/Me' }, root),
    ).toEqual([]);
    for (const s of data.stores)
      expect(problems(s, { $ref: '#/components/schemas/Store' }, root)).toEqual(
        [],
      );
    for (const p of data.products)
      expect(
        problems(p, { $ref: '#/components/schemas/Product' }, root),
      ).toEqual([]);
    for (const o of data.offers)
      expect(problems(o, { $ref: '#/components/schemas/Offer' }, root)).toEqual(
        [],
      );
    expect(data.stores.map((s) => s.city).sort()).toEqual([
      'abuja',
      'kaduna',
      'kano',
    ]);
  });

  it('hides offers left unconfirmed past the limit, and pages', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const shown = await call(mock, 'get', '/v1/stores/st-alhaji-musa/offers');
    const all = await call(
      mock,
      'get',
      '/v1/stores/st-alhaji-musa/offers?includeHidden=true',
    );
    expect(all.body.items).toHaveLength(7);
    expect(shown.body.items).toHaveLength(6);
    const stale = all.body.items.filter((o: { hidden: boolean }) => o.hidden);
    expect(stale.map((o: { product: { id: string } }) => o.product.id)).toEqual(
      ['p-soap'],
    );
    expect(Date.parse(stale[0].lastConfirmedAt)).toBeLessThan(
      NOW.getTime() - OFFER_CONFIRMATION_EXPIRY_DAYS * 86_400_000,
    );
    const first = await call(
      mock,
      'get',
      '/v1/stores/st-alhaji-musa/offers?limit=4',
    );
    expect(first.body.nextCursor).toBe('4');
    const second = await call(
      mock,
      'get',
      '/v1/stores/st-alhaji-musa/offers?limit=4&cursor=4',
    );
    expect(second.body.items).toHaveLength(2);
    expect(second.body.nextCursor).toBeNull();
    const malt = await call(
      mock,
      'get',
      '/v1/stores/st-alhaji-musa/offers?q=sunrise%20malt',
    );
    expect(malt.body.items).toHaveLength(1);
  });

  it('answers errors as the contract documents them', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const check = (reply: { status: number; body: unknown }) =>
      expect(
        problems(reply.body, { $ref: '#/components/schemas/Error' }, root),
      ).toEqual([]);
    const missing = await call(mock, 'get', '/v1/stores/nope');
    expect(missing.status).toBe(404);
    check(missing);
    expect((await call(mock, 'get', '/v1/stores/nope/offers')).status).toBe(
      404,
    );
    expect(
      (await call(mock, 'get', '/v1/catalogue/products?barcode=12ab')).status,
    ).toBe(400);
    expect(
      (await call(mock, 'put', '/v1/me/language', { language: 'English' }))
        .status,
    ).toBe(400);
    expect((await call(mock, 'get', '/v1/unknown')).body.error).toBe(
      'no_route',
    );
    const out = await call(
      createMockFetch({ signedIn: false }),
      'get',
      '/v1/me',
    );
    expect(out.status).toBe(401);
    check(out);
    const bad = await mock('http://mock.chappi/v1/me/language', {
      method: 'PUT',
      headers: { 'Idempotency-Key': 'key-abcdef' },
      body: '{not json',
    });
    expect(bad.status).toBe(400);
  });

  it('enforces idempotency keys on writes like the gateway', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const noKey = await mock('http://mock.chappi/v1/me/language', {
      method: 'PUT',
      body: '{"language":"ha"}',
    });
    expect(noKey.status).toBe(400);
    const first = await call(
      mock,
      'put',
      '/v1/me/language',
      { language: 'ha' },
      'same-key-1',
    );
    const again = await call(
      mock,
      'put',
      '/v1/me/language',
      { language: 'ha' },
      'same-key-1',
    );
    expect(again).toEqual(first);
    const reused = await call(
      mock,
      'put',
      '/v1/me/language',
      { language: 'en' },
      'same-key-1',
    );
    expect(reused.status).toBe(409);
    expect((await call(mock, 'get', '/v1/me')).body.language).toBe('ha');
  });

  it('finds products by barcode or words', async () => {
    const mock = createMockFetch();
    const byCode = await call(
      mock,
      'get',
      '/v1/catalogue/products?barcode=2000000000022',
    );
    expect(byCode.body.items.map((p: { name: string }) => p.name)).toEqual([
      'Dairyland Evaporated Milk',
    ]);
    const byWords = await call(
      mock,
      'get',
      '/v1/catalogue/products?q=kano&limit=5',
    );
    expect(byWords.body.items).toHaveLength(1);
  });
});

describe('sales, verification and redemption', () => {
  function clock() {
    let now = NOW.getTime();
    return {
      now: () => new Date(now),
      advanceMinutes: (m: number) => (now += m * 60_000),
    };
  }
  const stock = async (mock: Mock, productId: string) =>
    (
      await call(
        mock,
        'get',
        '/v1/stores/st-alhaji-musa/offers?includeHidden=true',
      )
    ).body.items.find(
      (o: { product: { id: string } }) => o.product.id === productId,
    ).stock;
  const points = async (mock: Mock) =>
    (await call(mock, 'get', '/v1/me/points', undefined, 'k', SHOPPER)).body
      .points;

  it('prices the sale from the store offers, issues a 15 minute QR and records a resent sale once', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const sale = await makeSale(mock);
    expect(sale.status).toBe(201);
    expect(sale.body.totalKobo).toBe(2 * 40000 + 3 * 25000);
    expect(sale.body.pointsEarned).toBe(15);
    expect(sale.body.status).toBe('pending');
    expect(Date.parse(sale.body.qr.expiresAt) - NOW.getTime()).toBe(
      SALE_QR_EXPIRY_MINUTES * 60_000,
    );
    const resent = await call(
      mock,
      'post',
      '/v1/stores/st-alhaji-musa/sales',
      SALE,
      'another-key',
    );
    expect(resent.status).toBe(200);
    expect(resent.body.id).toBe(sale.body.id);
    expect(
      (await call(mock, 'get', '/v1/stores/st-alhaji-musa/sales')).body.items,
    ).toHaveLength(1);
    const bad = {
      clientSaleId: 'phone-sale-0002',
      lines: [{ productId: 'p-nope', quantity: 1 }],
    };
    expect(
      (await call(mock, 'post', '/v1/stores/st-alhaji-musa/sales', bad, 'k3'))
        .status,
    ).toBe(400);
    expect(
      (await call(mock, 'post', '/v1/stores/st-barka/sales', SALE, 'k4'))
        .status,
    ).toBe(403);
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/stores/st-alhaji-musa/sales',
          SALE,
          'k5',
          SHOPPER,
        )
      ).status,
    ).toBe(403);
  });

  it('verifies when the shopper scans, gives points, reduces stock and refuses a second scan', async () => {
    const time = clock();
    const mock = createMockFetch({ now: time.now });
    await makeSale(mock);
    expect(await points(mock)).toBe(2450);
    const claim = { token: 'qr-sale-1', payWithPoints: false };
    expect(
      (await call(mock, 'post', '/v1/sale-claims', claim, 'c0')).status,
    ).toBe(403);
    const claimed = await call(
      mock,
      'post',
      '/v1/sale-claims',
      claim,
      'c1',
      SHOPPER,
    );
    expect(claimed.body).toMatchObject({
      status: 'verified',
      verification: 'qr',
      shopperId: 'u-aisha',
      qr: null,
    });
    expect(await points(mock)).toBe(2465);
    expect(await stock(mock, 'p-malt')).toBe(46);
    expect(
      (await call(mock, 'post', '/v1/sale-claims', claim, 'c2', SHOPPER))
        .status,
    ).toBe(409);
    expect(
      (await call(mock, 'get', '/v1/sales/sale-1', undefined, 'k', SHOPPER))
        .status,
    ).toBe(200);
    await call(
      mock,
      'post',
      '/v1/stores/st-alhaji-musa/sales',
      { ...SALE, clientSaleId: 'phone-sale-0009' },
      'c3',
    );
    time.advanceMinutes(SALE_QR_EXPIRY_MINUTES + 1);
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/sale-claims',
          { token: 'qr-sale-2', payWithPoints: false },
          'c4',
          SHOPPER,
        )
      ).status,
    ).toBe(410);
    expect(
      (await call(mock, 'get', '/v1/sales/sale-2', undefined, 'k', SHOPPER))
        .status,
    ).toBe(404);
  });

  it('verifies a shopper without the app by a phone code', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await makeSale(mock);
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/sales/sale-1/phone-code/confirm',
          { code: SAMPLE_PHONE_CODE },
          'p0',
        )
      ).status,
    ).toBe(409);
    const sent = await call(
      mock,
      'post',
      '/v1/sales/sale-1/phone-code',
      { phone: '+2348030000002' },
      'p1',
    );
    expect(sent.body.sentTo).toBe('+234803****002');
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/sales/sale-1/phone-code',
          { phone: '0803' },
          'p2',
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/sales/sale-1/phone-code/confirm',
          { code: '000000' },
          'p3',
        )
      ).status,
    ).toBe(400);
    const done = await call(
      mock,
      'post',
      '/v1/sales/sale-1/phone-code/confirm',
      { code: SAMPLE_PHONE_CODE },
      'p4',
    );
    expect(done.body).toMatchObject({
      status: 'verified',
      verification: 'phone_code',
      shopperId: 'u-aisha',
    });
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/sales/sale-1/phone-code',
          { phone: '+2348030000002' },
          'p5',
        )
      ).status,
    ).toBe(409);
  });

  it('pays with points after a correct PIN, oldest balance first, down to what the sale costs', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await makeSale(mock);
    const claim = { token: 'qr-sale-1', payWithPoints: true };
    expect(
      (await call(mock, 'post', '/v1/sale-claims', claim, 'r0', SHOPPER)).body
        .error,
    ).toBe('approval_required');
    const paid = await call(
      mock,
      'post',
      '/v1/sale-claims',
      { ...claim, approval: { method: 'pin', pin: SAMPLE_SHOPPER_PIN } },
      'r1',
      SHOPPER,
    );
    expect(paid.body).toMatchObject({
      pointsRedeemed: 1550,
      redeemedKobo: 155000,
      amountDueKobo: 0,
    });
    expect(paid.body.pointsEarned).toBe(0);
    expect(await points(mock)).toBe(2450 - 1550);
  });

  it('earns points only on the part paid in cash when points cover part of the sale', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const big = {
      clientSaleId: 'phone-sale-rice',
      lines: [{ productId: 'p-rice', quantity: 3 }],
    };
    const sale = await call(
      mock,
      'post',
      '/v1/stores/st-alhaji-musa/sales',
      big,
      'rice-sale',
    );
    expect(sale.body.pointsEarned).toBe(285);
    const claim = {
      token: 'qr-sale-1',
      payWithPoints: true,
      approval: { method: 'fingerprint' },
    };
    const paid = await call(
      mock,
      'post',
      '/v1/sale-claims',
      claim,
      'rice-claim',
      SHOPPER,
    );
    expect(paid.body).toMatchObject({
      pointsRedeemed: 2450,
      redeemedKobo: 245000,
      amountDueKobo: 2605000,
    });
    expect(paid.body.pointsEarned).toBe(260);
    expect(await points(mock)).toBe(260);
  });

  it('locks the PIN after the allowed wrong attempts', async () => {
    const time = clock();
    const mock = createMockFetch({ now: time.now });
    await makeSale(mock);
    const wrong = {
      token: 'qr-sale-1',
      payWithPoints: true,
      approval: { method: 'pin', pin: '0000' },
    };
    for (let i = 1; i < TRANSACTION_PIN_MAX_ATTEMPTS; i += 1) {
      expect(
        (await call(mock, 'post', '/v1/sale-claims', wrong, `w${i}`, SHOPPER))
          .status,
      ).toBe(400);
    }
    expect(
      (await call(mock, 'post', '/v1/sale-claims', wrong, 'w-last', SHOPPER))
        .status,
    ).toBe(423);
    const right = {
      ...wrong,
      approval: { method: 'pin', pin: SAMPLE_SHOPPER_PIN },
    };
    expect(
      (await call(mock, 'post', '/v1/sale-claims', right, 'w-right', SHOPPER))
        .status,
    ).toBe(423);
    time.advanceMinutes(TRANSACTION_PIN_LOCK_MINUTES - SALE_QR_EXPIRY_MINUTES);
    expect(TRANSACTION_PIN_LOCK_MINUTES).toBeGreaterThan(
      SALE_QR_EXPIRY_MINUTES,
    );
    await call(
      mock,
      'post',
      '/v1/stores/st-alhaji-musa/sales',
      { ...SALE, clientSaleId: 'phone-sale-0003' },
      'w-new',
    );
    time.advanceMinutes(SALE_QR_EXPIRY_MINUTES);
    const after = await call(
      mock,
      'post',
      '/v1/sale-claims',
      { ...right, token: 'qr-sale-2' },
      'w-after',
      SHOPPER,
    );
    expect(after.status).toBe(200);
    expect(after.body.amountDueKobo).toBe(0);
    expect((await call(mock, 'get', '/v1/me/points')).status).toBe(403);
  });

  it('accepts a fingerprint approval made on the phone', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await makeSale(mock);
    const claim = {
      token: 'qr-sale-1',
      payWithPoints: true,
      approval: { method: 'fingerprint' },
    };
    expect(
      (await call(mock, 'post', '/v1/sale-claims', claim, 'f1', SHOPPER)).body
        .status,
    ).toBe('verified');
  });
});

describe('online orders for pickup', () => {
  function clock() {
    let now = NOW.getTime();
    return {
      now: () => new Date(now),
      advanceMinutes: (m: number) => (now += m * 60_000),
    };
  }
  const stockOf = async (mock: Mock, productId: string) =>
    (
      await call(
        mock,
        'get',
        '/v1/stores/st-alhaji-musa/offers?includeHidden=true',
      )
    ).body.items.find(
      (o: { product: { id: string } }) => o.product.id === productId,
    ).stock;

  it('places an order, holds payment, shows the commission and holds the stock', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const placed = await placeOrder(mock);
    expect(placed.status).toBe(201);
    expect(placed.body).toMatchObject({
      status: 'placed',
      paymentStatus: 'held',
      totalKobo: 2 * 35000 + 4 * 15000,
      commissionKobo: Math.floor(
        ((2 * 35000 + 4 * 15000) * ONLINE_ORDER_COMMISSION_BPS) / 10_000,
      ),
      handoverCode: '107919',
    });
    expect(Date.parse(placed.body.acceptBy) - NOW.getTime()).toBe(
      ORDER_ACCEPTANCE_MINUTES * 60_000,
    );
    expect(await stockOf(mock, 'p-milk')).toBe(4);
    const again = await call(
      mock,
      'post',
      '/v1/orders',
      ORDER,
      'order-key-2',
      SHOPPER,
    );
    expect(again.status).toBe(200);
    expect(again.body.id).toBe('order-1');
    const store = await call(mock, 'get', '/v1/orders/order-1');
    expect(store.body.handoverCode).toBeNull();
    const tooMany = {
      ...ORDER,
      clientOrderId: 'phone-order-0002',
      lines: [{ productId: 'p-milk', quantity: 9 }],
    };
    expect(
      (await call(mock, 'post', '/v1/orders', tooMany, 'order-key-3', SHOPPER))
        .body.error,
    ).toBe('out_of_stock');
    expect(
      (await call(mock, 'post', '/v1/orders', ORDER, 'order-key-4')).status,
    ).toBe(403);
  });

  it('runs accept, ready and handover, turning the order into a verified sale with points', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await accepted(mock);
    const partial = await call(
      mock,
      'post',
      '/v1/orders/order-1/ready',
      { unavailableProductIds: ['p-water'] },
      'r1',
    );
    expect(partial.body).toMatchObject({
      status: 'ready',
      totalKobo: 70000,
      commissionKobo: 2800,
    });
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/orders/order-1/handover',
          { code: '000000' },
          'h0',
        )
      ).status,
    ).toBe(400);
    const done = await call(
      mock,
      'post',
      '/v1/orders/order-1/handover',
      { code: '107919' },
      'h1',
    );
    expect(done.body).toMatchObject({
      status: 'handed_over',
      paymentStatus: 'released',
      saleId: 'sale-1',
      pointsEarned: 7,
    });
    const sale = await call(mock, 'get', '/v1/sales/sale-1');
    expect(sale.body).toMatchObject({
      status: 'verified',
      verification: 'order_handover',
      shopperId: 'u-aisha',
    });
    expect(
      (await call(mock, 'get', '/v1/me/points', undefined, 'k', SHOPPER)).body
        .points,
    ).toBe(2457);
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/orders/order-1/cancel',
          { reason: 'other' },
          'c1',
        )
      ).status,
    ).toBe(409);
    const mine = await call(
      mock,
      'get',
      '/v1/me/orders',
      undefined,
      'k',
      SHOPPER,
    );
    expect(mine.body.items[0].status).toBe('handed_over');
  });

  it('cancels and refunds an order the store did not accept in time, and returns the stock', async () => {
    const time = clock();
    const mock = createMockFetch({ now: time.now });
    await placeOrder(mock);
    time.advanceMinutes(ORDER_ACCEPTANCE_MINUTES + 1);
    expect(
      (await call(mock, 'post', '/v1/orders/order-1/accept', {}, 'late'))
        .status,
    ).toBe(409);
    const order = await call(
      mock,
      'get',
      '/v1/orders/order-1',
      undefined,
      'k',
      SHOPPER,
    );
    expect(order.body).toMatchObject({
      status: 'cancelled',
      cancelReason: 'not_accepted_in_time',
      paymentStatus: 'refunded',
    });
    expect(await stockOf(mock, 'p-milk')).toBe(6);
    const inbox = await call(
      mock,
      'get',
      '/v1/stores/st-alhaji-musa/orders?status=placed',
    );
    expect(inbox.body.items).toHaveLength(0);
  });

  it('lets the shopper cancel only before the store accepts', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await accepted(mock);
    const late = await call(
      mock,
      'post',
      '/v1/orders/order-1/cancel',
      { reason: 'shopper_request' },
      's1',
      SHOPPER,
    );
    expect(late.status).toBe(409);
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/orders/order-1/cancel',
          { reason: 'nope' },
          's2',
        )
      ).status,
    ).toBe(400);
    const byStore = await call(
      mock,
      'post',
      '/v1/orders/order-1/cancel',
      { reason: 'out_of_stock' },
      's3',
    );
    expect(byStore.body).toMatchObject({
      status: 'cancelled',
      paymentStatus: 'refunded',
    });
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/orders/order-1/ready',
          { unavailableProductIds: [] },
          's4',
        )
      ).status,
    ).toBe(409);
    expect((await call(mock, 'get', '/v1/orders/order-9')).status).toBe(404);
  });

  it('refuses to mark ready with nothing left or unknown lines', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await accepted(mock);
    const all = { unavailableProductIds: ['p-milk', 'p-water'] };
    expect(
      (await call(mock, 'post', '/v1/orders/order-1/ready', all, 'n1')).status,
    ).toBe(409);
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/orders/order-1/ready',
          { unavailableProductIds: ['p-rice'] },
          'n2',
        )
      ).status,
    ).toBe(400);
    expect(
      (await call(mock, 'post', '/v1/orders/order-1/ready', {}, 'n3')).status,
    ).toBe(400);
  });
});

describe('restock routing', () => {
  const stockOf = async (mock: Mock, productId: string) =>
    (
      await call(
        mock,
        'get',
        '/v1/stores/st-alhaji-musa/offers?includeHidden=true',
      )
    ).body.items.find(
      (o: { product: { id: string } }) => o.product.id === productId,
    ).stock;

  it('lists the distributors that serve the store and their prices', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const suppliers = await call(
      mock,
      'get',
      '/v1/stores/st-alhaji-musa/suppliers',
    );
    expect(suppliers.body.items.map((s: { name: string }) => s.name)).toEqual([
      'Northern Star Distribution',
      'Arewa Foods Distribution',
    ]);
    expect(
      (await call(mock, 'get', '/v1/stores/st-barka/suppliers')).status,
    ).toBe(403);
    const offers = await call(
      mock,
      'get',
      '/v1/suppliers/sup-arewa-foods/offers',
    );
    expect(
      offers.body.items.map((o: { product: { id: string } }) => o.product.id),
    ).toEqual(['p-rice', 'p-noodles']);
    expect(
      (await call(mock, 'get', '/v1/suppliers/sup-nope/offers')).status,
    ).toBe(404);
  });

  it('routes an order to the distributor, who accepts with a window, and pays on what was delivered', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const placed = await placeRestock(mock);
    expect(placed.status).toBe(201);
    expect(placed.body).toMatchObject({
      status: 'placed',
      totalKobo: 24 * 34000 + 12 * 29500,
      routingFeeKobo: null,
    });
    const again = await call(
      mock,
      'post',
      '/v1/stores/st-alhaji-musa/restock-orders',
      RESTOCK,
      'restock-key-2',
    );
    expect(again.body.id).toBe('restock-1');
    const inbox = await call(
      mock,
      'get',
      '/v1/suppliers/sup-northern-star/restock-orders',
      undefined,
      'k',
      DISTRIBUTOR,
    );
    expect(inbox.body.items).toHaveLength(1);
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/restock-orders/restock-1/accept',
          WINDOW,
          'a0',
        )
      ).status,
    ).toBe(403);
    const past = { from: '2026-12-01T09:00:00Z', to: '2026-12-01T10:00:00Z' };
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/restock-orders/restock-1/accept',
          past,
          'a1',
          DISTRIBUTOR,
        )
      ).status,
    ).toBe(400);
    const accepted = await call(
      mock,
      'post',
      '/v1/restock-orders/restock-1/accept',
      WINDOW,
      'a2',
      DISTRIBUTOR,
    );
    expect(accepted.body).toMatchObject({
      status: 'accepted',
      deliveryWindow: { from: '2026-12-07T09:00:00.000Z' },
    });
    const short = {
      lines: [
        { productId: 'p-malt', receivedQuantity: 24 },
        { productId: 'p-milk', receivedQuantity: 10 },
      ],
    };
    const confirmed = await call(
      mock,
      'post',
      '/v1/restock-orders/restock-1/confirm-delivery',
      short,
      'd1',
    );
    const delivered = 24 * 34000 + 10 * 29500;
    const fee = Math.floor((delivered * RESTOCK_ROUTING_FEE_BPS) / 10_000);
    expect(confirmed.body).toMatchObject({
      status: 'disputed',
      deliveredKobo: delivered,
      routingFeeKobo: fee,
      supplierNetKobo: delivered - fee,
    });
    expect(await stockOf(mock, 'p-malt')).toBe(48 + 24);
    expect(await stockOf(mock, 'p-milk')).toBe(6 + 10);
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/restock-orders/restock-1/confirm-delivery',
          short,
          'd2',
        )
      ).status,
    ).toBe(409);
  });

  it('marks a full delivery delivered and refuses bad confirmations', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await placeRestock(mock);
    const full = {
      lines: [
        { productId: 'p-malt', receivedQuantity: 24 },
        { productId: 'p-milk', receivedQuantity: 12 },
      ],
    };
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/restock-orders/restock-1/confirm-delivery',
          full,
          'f0',
        )
      ).status,
    ).toBe(409);
    await call(
      mock,
      'post',
      '/v1/restock-orders/restock-1/accept',
      WINDOW,
      'f1',
      DISTRIBUTOR,
    );
    const over = {
      lines: [
        { productId: 'p-malt', receivedQuantity: 30 },
        { productId: 'p-milk', receivedQuantity: 12 },
      ],
    };
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/restock-orders/restock-1/confirm-delivery',
          over,
          'f2',
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/restock-orders/restock-1/confirm-delivery',
          { lines: [] },
          'f3',
        )
      ).status,
    ).toBe(400);
    const done = await call(
      mock,
      'post',
      '/v1/restock-orders/restock-1/confirm-delivery',
      full,
      'f4',
    );
    expect(done.body.status).toBe('delivered');
  });

  it('enforces minimum quantities, the serving distributor and decline reasons', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const small = {
      ...RESTOCK,
      clientOrderId: 'phone-restock-0002',
      lines: [{ productId: 'p-malt', quantity: 6 }],
    };
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/stores/st-alhaji-musa/restock-orders',
          small,
          'm1',
        )
      ).body.error,
    ).toBe('below_minimum');
    const wrong = {
      ...RESTOCK,
      clientOrderId: 'phone-restock-0003',
      lines: [{ productId: 'p-rice', quantity: 2 }],
    };
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/stores/st-alhaji-musa/restock-orders',
          wrong,
          'm2',
        )
      ).status,
    ).toBe(400);
    await placeRestock(mock);
    const declined = await call(
      mock,
      'post',
      '/v1/restock-orders/restock-1/decline',
      { reason: 'Truck down' },
      'm3',
      DISTRIBUTOR,
    );
    expect(declined.body).toMatchObject({
      status: 'declined',
      declineReason: 'Truck down',
      routingFeeKobo: null,
    });
    const store = await call(
      mock,
      'get',
      '/v1/stores/st-alhaji-musa/restock-orders?status=declined',
    );
    expect(store.body.items).toHaveLength(1);
    expect(
      (
        await call(
          mock,
          'get',
          '/v1/restock-orders/restock-1',
          undefined,
          'k',
          SHOPPER,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await call(
          mock,
          'get',
          '/v1/suppliers/sup-arewa-foods/restock-orders',
          undefined,
          'k',
          DISTRIBUTOR,
        )
      ).status,
    ).toBe(403);
  });
});

describe('wallet, payouts and statements', () => {
  const wallet = async (mock: Mock) =>
    (await call(mock, 'get', '/v1/stores/st-alhaji-musa/wallet')).body;
  const todayPayout = async (mock: Mock) =>
    (await call(mock, 'get', '/v1/stores/st-alhaji-musa/payouts')).body
      .items[0];
  const line = (
    payout: { lines: { kind: string; amountKobo: number }[] },
    kind: string,
  ) => payout.lines.find((l) => l.kind === kind)?.amountKobo;

  it('builds the day payout from verified sales, redemptions and orders, with every fee shown', async () => {
    const mock = createMockFetch({ now: () => NOW });
    expect(await wallet(mock)).toMatchObject({
      dueKobo: 0,
      todaySalesKobo: 0,
      heldBonusKobo: 450000,
      nextPayoutOn: '2026-12-07',
    });
    await makeSale(mock);
    await call(
      mock,
      'post',
      '/v1/sale-claims',
      { token: 'qr-sale-1', payWithPoints: false },
      'w1',
      SHOPPER,
    );
    const afterSale = await todayPayout(mock);
    expect(afterSale).toMatchObject({
      id: 'payout-2026-12-06',
      status: 'building',
      payOn: '2026-12-07',
    });
    expect(line(afterSale, 'rewards_fee')).toBe(
      -Math.floor((155000 * REWARDS_FEE_BPS) / 10_000),
    );
    expect(line(afterSale, 'points_funded')).toBe(-15 * POINT_VALUE_KOBO);
    await call(
      mock,
      'post',
      '/v1/stores/st-alhaji-musa/sales',
      { ...SALE, clientSaleId: 'phone-sale-0002' },
      'w2',
    );
    const pin = { method: 'pin', pin: SAMPLE_SHOPPER_PIN };
    await call(
      mock,
      'post',
      '/v1/sale-claims',
      { token: 'qr-sale-2', payWithPoints: true, approval: pin },
      'w3',
      SHOPPER,
    );
    await ready(mock);
    await call(
      mock,
      'post',
      '/v1/orders/order-1/handover',
      { code: '107919' },
      'w4',
    );
    const full = await todayPayout(mock);
    expect(line(full, 'redemptions')).toBe(155000);
    expect(line(full, 'order_payments')).toBe(130000);
    expect(line(full, 'order_commission')).toBe(-5200);
    expect(full.netKobo).toBe(
      full.lines.reduce(
        (sum: number, l: { amountKobo: number }) => sum + l.amountKobo,
        0,
      ),
    );
    const w = await wallet(mock);
    expect(w).toMatchObject({
      dueKobo: full.netKobo,
      todayVerifiedSales: 3,
      todaySalesKobo: 155000 * 2 + 130000,
    });
    expect(w.monthFeeCapKobo).toBe(
      Math.floor((w.monthSalesKobo * MERCHANT_MONTHLY_FEE_CAP_BPS) / 10_000),
    );
    expect(w.monthFeesKobo).toBeLessThanOrEqual(w.monthFeeCapKobo);
  });

  it('never charges more than the monthly fee cap', () => {
    expect(capRebate(1_000_000, 20_000, 10_000)).toBe(5_000);
    expect(capRebate(1_000_000, 30_000, 10_000)).toBe(10_000);
    expect(capRebate(10_000_000, 20_000, 10_000)).toBe(0);
  });

  it('releases a held campaign bonus once the hold ends', async () => {
    let now = NOW.getTime();
    const mock = createMockFetch({ now: () => new Date(now) });
    now += 3 * 86_400_000;
    const w = await wallet(mock);
    expect(w.heldBonusKobo).toBe(0);
    expect(line(await todayPayout(mock), 'bonuses_released')).toBe(450000);
  });

  it('lists paid payouts and monthly statements that add up', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const payouts = (
      await call(mock, 'get', '/v1/stores/st-alhaji-musa/payouts')
    ).body.items;
    expect(payouts.map((p: { forDate: string }) => p.forDate)).toEqual([
      '2026-12-06',
      '2026-12-05',
      '2026-12-04',
      '2026-12-03',
      '2026-12-02',
      '2026-12-01',
    ]);
    expect(
      payouts.find((p: { forDate: string }) => p.forDate === '2026-12-03'),
    ).toMatchObject({ status: 'paid', payOn: '2026-12-04' });
    expect(
      (await call(mock, 'get', '/v1/payouts/payout-2026-12-03')).body
        .bankReference,
    ).toBe('STB202612030417');
    // Payouts go out every day: Saturday's is paid on Sunday, the day of this test.
    const saturday = (await call(mock, 'get', '/v1/payouts/payout-2026-12-05'))
      .body;
    expect(saturday).toMatchObject({ payOn: '2026-12-06', status: 'paid' });
    expect(
      (
        await call(
          mock,
          'get',
          '/v1/payouts/payout-2026-12-03',
          undefined,
          'k',
          SHOPPER,
        )
      ).status,
    ).toBe(404);
    const statements = (
      await call(mock, 'get', '/v1/stores/st-alhaji-musa/statements')
    ).body.items;
    expect(statements.map((s: { month: string }) => s.month)).toEqual([
      '2026-12',
      '2026-11',
    ]);
    for (const st of statements) {
      expect(st.netPaidKobo).toBe(
        st.lines.reduce(
          (sum: number, l: { amountKobo: number }) => sum + l.amountKobo,
          0,
        ),
      );
      expect(st.feesChargedKobo).toBe(
        Math.min(st.feesBeforeCapKobo, st.feeCapKobo),
      );
      expect(st.feeCapKobo).toBe(
        Math.floor((st.salesKobo * MERCHANT_MONTHLY_FEE_CAP_BPS) / 10_000),
      );
    }
  });

  it('sets the payout account and shows only the last four digits', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const url = '/v1/stores/st-alhaji-musa/payout-account';
    const set = await call(
      mock,
      'put',
      url,
      { bankCode: '50515', accountNumber: '0123457788' },
      'acct-1',
    );
    expect(set.body).toEqual({
      bankName: 'Moniepoint MFB',
      accountNumberLast4: '7788',
      accountName: 'MUSA ABDULLAHI',
    });
    expect((await wallet(mock)).account.accountNumberLast4).toBe('7788');
    expect(
      (
        await call(
          mock,
          'put',
          url,
          { bankCode: '999', accountNumber: '0123457788' },
          'acct-2',
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await call(
          mock,
          'put',
          url,
          { bankCode: '232', accountNumber: '12345' },
          'acct-3',
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await call(
          mock,
          'put',
          url,
          { bankCode: '232', accountNumber: '0123457788' },
          'acct-4',
          SHOPPER,
        )
      ).status,
    ).toBe(403);
  });
});

describe('bills and airtime', () => {
  const buy = (mock: Mock, body: unknown, key: string, token = SHOPPER) =>
    call(mock, 'post', '/v1/bill-purchases', body, key, token);
  const points = async (mock: Mock) =>
    (await call(mock, 'get', '/v1/me/points', undefined, 'k', SHOPPER)).body
      .points;

  it('lists billers for the three cities, filtered by kind', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const power = (
      await call(mock, 'get', '/v1/bills/billers?kind=electricity')
    ).body.items;
    expect(power.map((b: { id: string }) => b.id)).toEqual([
      'aedc',
      'kaedco',
      'kedco',
    ]);
    expect(
      (await call(mock, 'get', '/v1/bills/billers')).body.items.length,
    ).toBeGreaterThan(power.length);
  });

  it('lets a shopper buy airtime with points after approval, once per clientPurchaseId', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const bought = await buy(mock, AIRTIME, 'b1');
    expect(bought.status).toBe(201);
    expect(bought.body).toMatchObject({
      status: 'successful',
      pointsUsed: 1000,
      token: null,
      reference: 'CHP-BILL-000001',
    });
    expect(await points(mock)).toBe(1450);
    const again = await buy(mock, AIRTIME, 'b2');
    expect(again.status).toBe(200);
    expect(await points(mock)).toBe(1450);
    const noApproval = {
      ...AIRTIME,
      clientPurchaseId: 'phone-bill-0002',
      approval: undefined,
    };
    expect((await buy(mock, noApproval, 'b3')).body.error).toBe(
      'approval_required',
    );
    const tooMuch = {
      ...AIRTIME,
      clientPurchaseId: 'phone-bill-0003',
      amountKobo: 200000,
    };
    expect((await buy(mock, tooMuch, 'b4')).body.error).toBe(
      'not_enough_points',
    );
    const listed = await call(
      mock,
      'get',
      '/v1/bill-purchases',
      undefined,
      'k',
      SHOPPER,
    );
    expect(listed.body.items).toHaveLength(1);
  });

  it('refuses bad numbers and amounts, and refunds when the biller fails', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const bad = (patch: object, key: string) =>
      buy(
        mock,
        { ...AIRTIME, clientPurchaseId: `phone-bill-${key}`, ...patch },
        key,
      );
    expect((await bad({ customerId: '08030000002' }, 'x1')).body.error).toBe(
      'invalid_customer',
    );
    expect((await bad({ amountKobo: 1000 }, 'x2')).body.error).toBe(
      'invalid_amount',
    );
    expect((await bad({ amountKobo: 100050 }, 'x3')).body.error).toBe(
      'invalid_amount',
    );
    expect((await bad({ billerId: 'nope' }, 'x4')).status).toBe(404);
    expect((await bad({ payWith: 'store_payout' }, 'x5')).body.error).toBe(
      'invalid_payment',
    );
    const failed = await bad({ customerId: '+2348030000000' }, 'x6');
    expect(failed.body).toMatchObject({ status: 'refunded', pointsUsed: 0 });
    expect(await points(mock)).toBe(2450);
  });

  it('gives an electricity token and charges a store purchase to its next payout', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const power = {
      clientPurchaseId: 'store-bill-0001',
      billerId: 'aedc',
      customerId: '45012345678',
      amountKobo: 500000,
      payWith: 'store_payout',
    };
    const bought = await buy(mock, power, 's1', MERCHANT);
    expect(bought.body.token).toMatch(/^[0-9]{20}$/);
    await buy(
      mock,
      {
        ...power,
        clientPurchaseId: 'store-bill-0002',
        customerId: '45012340000',
      },
      's2',
      MERCHANT,
    );
    const payout = (
      await call(mock, 'get', '/v1/stores/st-alhaji-musa/payouts')
    ).body.items[0];
    expect(
      payout.lines.find((l: { kind: string }) => l.kind === 'bill_purchases'),
    ).toEqual({
      kind: 'bill_purchases',
      amountKobo: -500000,
      count: 1,
    });
    expect(
      (
        await buy(
          mock,
          { ...power, clientPurchaseId: 'store-bill-0003', payWith: 'points' },
          's3',
          MERCHANT,
        )
      ).body.error,
    ).toBe('invalid_payment');
    expect(
      (
        await buy(
          mock,
          { ...power, clientPurchaseId: 'store-bill-0004' },
          's4',
          DISTRIBUTOR,
        )
      ).status,
    ).toBe(403);
    const theirs = await call(
      mock,
      'get',
      '/v1/bill-purchases',
      undefined,
      'k',
      DISTRIBUTOR,
    );
    expect(theirs.body.items).toEqual([]);
  });
});

describe('merchant credit', () => {
  const credit = async (mock: Mock) =>
    (await call(mock, 'get', '/v1/stores/st-alhaji-musa/credit')).body;
  const apply = (mock: Mock, body: unknown, key: string) =>
    call(
      mock,
      'post',
      '/v1/stores/st-alhaji-musa/credit/applications',
      body,
      key,
    );

  it('approves stock credit up to two weeks of average purchases, only with consent', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const before = await credit(mock);
    expect(before).toMatchObject({
      consentGiven: false,
      owedKobo: 0,
      repaymentCapBps: CREDIT_REPAYMENT_MAX_PAYOUT_BPS,
    });
    expect(before.stockCredit.status).toBe('not_applied');
    expect(
      (
        await apply(
          mock,
          { ...STOCK_CREDIT, consentToShareSalesHistory: false },
          'c0',
        )
      ).body.error,
    ).toBe('consent_required');
    const approved = await apply(mock, STOCK_CREDIT, 'c1');
    expect(approved.body).toMatchObject({
      status: 'approved',
      product: 'non_interest',
      limitKobo: 42_000_000 * MERCHANT_CREDIT_MAX_AVERAGE_PURCHASE_WEEKS,
    });
    expect((await apply(mock, STOCK_CREDIT, 'c2')).status).toBe(409);
    const after = await credit(mock);
    expect(after.consentGiven).toBe(true);
    expect(after.stockCredit).toMatchObject({
      status: 'approved',
      usedKobo: 0,
    });
    expect(
      (
        await call(
          mock,
          'get',
          '/v1/stores/st-alhaji-musa/credit',
          undefined,
          'k',
          SHOPPER,
        )
      ).status,
    ).toBe(403);
  });

  it('restocks on stock credit, owes what was delivered and repays at most 20% of a payout', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const onCredit = { ...RESTOCK, payment: 'stock_credit' };
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/stores/st-alhaji-musa/restock-orders',
          onCredit,
          'r0',
        )
      ).body.error,
    ).toBe('credit_not_available');
    await apply(mock, STOCK_CREDIT, 'r1');
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/stores/st-alhaji-musa/restock-orders',
          onCredit,
          'r2',
        )
      ).status,
    ).toBe(201);
    const total = 24 * 34000 + 12 * 29500;
    expect((await credit(mock)).stockCredit.usedKobo).toBe(total);
    await call(
      mock,
      'post',
      '/v1/restock-orders/restock-1/accept',
      WINDOW,
      'r3',
      DISTRIBUTOR,
    );
    const all = {
      lines: [
        { productId: 'p-malt', receivedQuantity: 24 },
        { productId: 'p-milk', receivedQuantity: 12 },
      ],
    };
    await call(
      mock,
      'post',
      '/v1/restock-orders/restock-1/confirm-delivery',
      all,
      'r4',
    );
    expect((await credit(mock)).owedKobo).toBe(total);
    await ready(mock);
    await call(
      mock,
      'post',
      '/v1/orders/order-1/handover',
      { code: '107919' },
      'r5',
    );
    const payout = (
      await call(mock, 'get', '/v1/stores/st-alhaji-musa/payouts')
    ).body.items[0];
    const moneyIn = payout.lines
      .filter((l: { amountKobo: number }) => l.amountKobo > 0)
      .reduce(
        (sum: number, l: { amountKobo: number }) => sum + l.amountKobo,
        0,
      );
    const repayment = payout.lines.find(
      (l: { kind: string }) => l.kind === 'credit_repayment',
    ).amountKobo;
    expect(repayment).toBe(
      -Math.floor((moneyIn * CREDIT_REPAYMENT_MAX_PAYOUT_BPS) / 10_000),
    );
    expect(-repayment).toBeLessThan(total);
  });

  it('caps repayments at what is owed and at the payout share', () => {
    expect(repaymentToday(10_000, 1_000_000)).toBe(10_000);
    expect(repaymentToday(500_000, 1_000_000)).toBe(200_000);
    expect(repaymentToday(500_000, -50)).toBe(0);
  });

  it('shows progress to Partner Store and keeps growth credit for Partner Stores', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const view = await credit(mock);
    expect(view.partnerStore.status).toBe('not_qualified');
    const unmet = view.partnerStore.rules
      .filter((r: { met: boolean }) => !r.met)
      .map((r: { rule: string }) => r.rule);
    expect(unmet).toEqual(['months_on_chappi', 'average_monthly_redemptions']);
    expect(view.growthCredit.status).toBe('not_eligible');
    const growth = {
      type: 'growth',
      product: 'conventional',
      consentToShareSalesHistory: true,
      requestedKobo: 100_000_000,
      supplierId: 'sup-arewa-foods',
    };
    expect((await apply(mock, growth, 'g0')).body.error).toBe(
      'not_partner_store',
    );
  });

  it('lends growth credit to a Partner Store, paid to an approved supplier, within the cap', async () => {
    const mock = createMockFetch({ now: () => NOW, partnerStore: true });
    const view = await credit(mock);
    expect(view.partnerStore.status).toBe('partner_store');
    const limit = Math.min(
      342_000_000 * GROWTH_CREDIT_MAX_MONTHS_OF_SALES,
      GROWTH_CREDIT_MAX_KOBO,
    );
    expect(view.growthCredit).toMatchObject({
      status: 'not_applied',
      limitKobo: limit,
    });
    const growth = {
      type: 'growth',
      product: 'conventional',
      consentToShareSalesHistory: true,
      supplierId: 'sup-arewa-foods',
    };
    expect(
      (
        await apply(
          mock,
          { ...growth, requestedKobo: 100_000_000, supplierId: 'sup-nope' },
          'g1',
        )
      ).body.error,
    ).toBe('supplier_required');
    const tooMuch = await apply(
      mock,
      { ...growth, requestedKobo: limit + 1 },
      'g2',
    );
    expect(tooMuch.body).toMatchObject({
      status: 'declined',
      declineReason: 'above_limit',
    });
    const ok = await apply(
      mock,
      { ...growth, requestedKobo: 300_000_000 },
      'g3',
    );
    expect(ok.body).toMatchObject({
      status: 'approved',
      limitKobo: 300_000_000,
      termMonths: GROWTH_CREDIT_MAX_TERM_MONTHS,
    });
    const list = (
      await call(mock, 'get', '/v1/stores/st-alhaji-musa/credit/applications')
    ).body.items;
    expect(list.map((a: { status: string }) => a.status)).toEqual([
      'approved',
      'declined',
    ]);
  });
});

describe('brand campaigns', () => {
  const wallet = async (mock: Mock) =>
    (await call(mock, 'get', '/v1/brand/wallet', undefined, 'k', BRAND)).body;
  const act = (mock: Mock, action: string, key: string, body: unknown = {}) =>
    call(mock, 'post', `/v1/campaigns/campaign-1/${action}`, body, key, BRAND);

  it('forecasts matched stores and buyer-days and refuses rewards below the minimum', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const draft = await draftCampaign(mock);
    const perBuyerDay = Math.floor(((60 * POINT_VALUE_KOBO + 2500) * 3) / 2);
    expect(draft.body).toMatchObject({
      status: 'draft',
      setupFeeKobo: CAMPAIGN_SETUP_FEE_KOBO,
      brandName: 'Sunrise Beverages',
    });
    expect(draft.body.forecast).toEqual({
      matchedStores: 1,
      expectedBuyerDays: Math.floor(
        200_000_000 / (perBuyerDay + VERIFIED_BUYER_FEE_KOBO),
      ),
      rewardPerBuyerDayKobo: perBuyerDay,
      rewardsShareBps: Math.floor(
        (perBuyerDay * 10_000) / (perBuyerDay + VERIFIED_BUYER_FEE_KOBO),
      ),
    });
    expect(draft.body.forecast.rewardsShareBps).toBeGreaterThanOrEqual(
      CAMPAIGN_MIN_REWARDS_SHARE_BPS,
    );
    const low = {
      ...CAMPAIGN,
      clientCampaignId: 'brand-campaign-0002',
      shopperPointsPerUnit: 40,
      merchantBonusPerUnitKobo: 2000,
    };
    expect(
      (await call(mock, 'post', '/v1/campaigns', low, 'c2', BRAND)).body.error,
    ).toBe('rewards_too_low');
    const other = {
      ...CAMPAIGN,
      clientCampaignId: 'brand-campaign-0003',
      productIds: ['p-milk'],
    };
    expect(
      (await call(mock, 'post', '/v1/campaigns', other, 'c3', BRAND)).body
        .error,
    ).toBe('unclaimed_product');
    const past = {
      ...CAMPAIGN,
      clientCampaignId: 'brand-campaign-0004',
      startsOn: '2026-12-01',
    };
    expect(
      (await call(mock, 'post', '/v1/campaigns', past, 'c4', BRAND)).body.error,
    ).toBe('invalid_dates');
    expect(
      (await call(mock, 'post', '/v1/campaigns', CAMPAIGN, 'c5')).status,
    ).toBe(403);
    expect(
      (await call(mock, 'post', '/v1/campaigns', CAMPAIGN, 'c6', BRAND)).body
        .id,
    ).toBe('campaign-1');
  });

  it('needs the FCCPC certificate and a funded wallet before launch', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await draftCampaign(mock);
    expect((await act(mock, 'launch', 'l0')).body.error).toBe(
      'certificate_required',
    );
    expect(
      (await act(mock, 'certificate', 'l1', { certificateNumber: '' })).status,
    ).toBe(400);
    await act(mock, 'certificate', 'l2', {
      certificateNumber: 'FCCPC-2026-0412',
    });
    const live = await act(mock, 'launch', 'l3');
    expect(live.body).toMatchObject({
      status: 'live',
      fccpcCertificate: 'FCCPC-2026-0412',
    });
    const w = await wallet(mock);
    expect(w).toMatchObject({
      balanceKobo: 637_040_000 - 200_000_000 - CAMPAIGN_SETUP_FEE_KOBO,
      committedKobo: 200_000_000,
    });
    expect(w.accountNumber).toMatch(/^[0-9]{10}$/);
    const big = {
      ...CAMPAIGN,
      clientCampaignId: 'brand-campaign-0005',
      budgetKobo: 700_000_000,
    };
    await call(mock, 'post', '/v1/campaigns', big, 'l4', BRAND);
    await call(
      mock,
      'post',
      '/v1/campaigns/campaign-2/certificate',
      { certificateNumber: 'FCCPC-2026-0413' },
      'l5',
      BRAND,
    );
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/campaigns/campaign-2/launch',
          {},
          'l6',
          BRAND,
        )
      ).body.error,
    ).toBe('wallet_too_low');
  });

  it('pauses, resumes and ends, returning the unspent budget', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await launched(mock);
    expect((await act(mock, 'resume', 'p0')).status).toBe(409);
    expect((await act(mock, 'pause', 'p1')).body.status).toBe('paused');
    expect((await act(mock, 'resume', 'p2')).body.status).toBe('live');
    const ended = await act(mock, 'end', 'p3');
    expect(ended.body).toMatchObject({
      status: 'ended',
      refundedKobo: 200_000_000,
    });
    expect(await wallet(mock)).toMatchObject({
      balanceKobo: 637_040_000 - CAMPAIGN_SETUP_FEE_KOBO,
      committedKobo: 0,
    });
    expect((await act(mock, 'pause', 'p4')).status).toBe(409);
  });

  it('starts a scheduled campaign on its first day and ends it after its last', async () => {
    let now = NOW.getTime();
    const mock = createMockFetch({ now: () => new Date(now) });
    const later = { ...CAMPAIGN, startsOn: '2026-12-08', endsOn: '2026-12-10' };
    await call(mock, 'post', '/v1/campaigns', later, 's1', BRAND);
    await act(mock, 'certificate', 's2', {
      certificateNumber: 'FCCPC-2026-0412',
    });
    expect((await act(mock, 'launch', 's3')).body.status).toBe('scheduled');
    now += 2 * 86_400_000;
    expect(
      (
        await call(
          mock,
          'get',
          '/v1/campaigns/campaign-1',
          undefined,
          'k',
          BRAND,
        )
      ).body.status,
    ).toBe('live');
    now += 3 * 86_400_000;
    const done = (
      await call(mock, 'get', '/v1/campaigns', undefined, 'k', BRAND)
    ).body.items[0];
    expect(done).toMatchObject({ status: 'ended', refundedKobo: 200_000_000 });
    expect((await call(mock, 'get', '/v1/campaigns/campaign-1')).status).toBe(
      404,
    );
  });
});

describe('campaign rewards and results', () => {
  const maltSale = async (
    mock: Mock,
    id: string,
    quantity: number,
    phone?: string,
  ) => {
    const body = {
      clientSaleId: `malt-sale-${id}`,
      lines: [{ productId: 'p-malt', quantity }],
    };
    const sale = (
      await call(
        mock,
        'post',
        '/v1/stores/st-alhaji-musa/sales',
        body,
        `ms-${id}`,
      )
    ).body;
    if (!phone) {
      return (
        await call(
          mock,
          'post',
          '/v1/sale-claims',
          { token: sale.qr.token, payWithPoints: false },
          `mc-${id}`,
          SHOPPER,
        )
      ).body;
    }
    await call(
      mock,
      'post',
      `/v1/sales/${sale.id}/phone-code`,
      { phone },
      `mp-${id}`,
    );
    return (
      await call(
        mock,
        'post',
        `/v1/sales/${sale.id}/phone-code/confirm`,
        { code: SAMPLE_PHONE_CODE },
        `mv-${id}`,
      )
    ).body;
  };
  const results = async (mock: Mock) =>
    (
      await call(
        mock,
        'get',
        '/v1/campaigns/campaign-1/results',
        undefined,
        'k',
        BRAND,
      )
    ).body;
  const perUnit = 60 * POINT_VALUE_KOBO + 2500;

  it('invites matched stores, which join in one tap, and shows shoppers the offer', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await launched(mock);
    const invited = (
      await call(mock, 'get', '/v1/stores/st-alhaji-musa/campaigns')
    ).body.items;
    expect(invited).toEqual([
      expect.objectContaining({
        campaignId: 'campaign-1',
        joined: false,
        merchantBonusPerUnitKobo: 2500,
      }),
    ]);
    expect(
      (await call(mock, 'get', '/v1/offers', undefined, 'k', SHOPPER)).body
        .items,
    ).toEqual([]);
    const join = await call(
      mock,
      'post',
      '/v1/stores/st-alhaji-musa/campaigns/campaign-1/join',
      {},
      'j1',
    );
    expect(join.body.joined).toBe(true);
    const offers = (
      await call(mock, 'get', '/v1/offers', undefined, 'k', SHOPPER)
    ).body.items;
    expect(offers).toEqual([
      expect.objectContaining({
        brandName: 'Sunrise Beverages',
        shopperPointsPerUnit: 60,
        storeIds: ['st-alhaji-musa'],
      }),
    ]);
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/stores/st-alhaji-musa/campaigns/campaign-9/join',
          {},
          'j2',
        )
      ).status,
    ).toBe(404);
  });

  it('rewards a verified sale: brand points, a held bonus and one buyer fee a day', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await joinedCampaign(mock);
    const sale = await maltSale(mock, '1', 2);
    expect(sale).toMatchObject({
      status: 'verified',
      pointsEarned: 8,
      brandPointsEarned: 120,
    });
    expect(
      (await call(mock, 'get', '/v1/me/points', undefined, 'k', SHOPPER)).body
        .points,
    ).toBe(2450 + 8 + 120);
    const store = (
      await call(mock, 'get', '/v1/stores/st-alhaji-musa/campaigns')
    ).body.items[0];
    expect(store).toMatchObject({
      unitsSold: 2,
      bonusEarnedKobo: 5000,
      bonusHeldKobo: 5000,
    });
    expect(
      (await call(mock, 'get', '/v1/stores/st-alhaji-musa/wallet')).body
        .heldBonusKobo,
    ).toBe(450000 + 5000);
    const more = await maltSale(mock, '2', 5);
    expect(more.brandPointsEarned).toBe(60);
    const r = await results(mock);
    expect(r).toMatchObject({
      buyerFeesKobo: VERIFIED_BUYER_FEE_KOBO,
      merchantBonusesKobo: 3 * 2500,
      storesJoined: 1,
    });
    expect(r.spentKobo).toBe(3 * perUnit + VERIFIED_BUYER_FEE_KOBO);
    expect(r.spentKobo).toBe(
      r.shopperRewardsKobo + r.merchantBonusesKobo + r.buyerFeesKobo,
    );
    expect(r.total).toEqual({
      shoppers: null,
      suppressed: true,
      verifiedUnits: null,
      buyerDays: null,
    });
    expect(r.costPerBuyerDayKobo).toBeNull();
    expect(
      (await call(mock, 'get', '/v1/campaigns/campaign-1/results')).status,
    ).toBe(404);
  });

  it('pays nothing to a store that has not joined', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await launched(mock);
    expect((await maltSale(mock, '1', 2)).brandPointsEarned).toBe(0);
    expect((await results(mock)).spentKobo).toBe(0);
  });

  it('stops the campaign when the wallet cannot cover the next reward and returns the rest', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const small = { ...CAMPAIGN, budgetKobo: 30000 };
    await call(mock, 'post', '/v1/campaigns', small, 'x1', BRAND);
    await call(
      mock,
      'post',
      '/v1/campaigns/campaign-1/certificate',
      { certificateNumber: 'FCCPC-2026-0412' },
      'x2',
      BRAND,
    );
    await call(
      mock,
      'post',
      '/v1/campaigns/campaign-1/launch',
      {},
      'x3',
      BRAND,
    );
    await call(
      mock,
      'post',
      '/v1/stores/st-alhaji-musa/campaigns/campaign-1/join',
      {},
      'x4',
    );
    await maltSale(mock, '1', 2);
    const second = await maltSale(mock, '2', 1, '+2348030010001');
    expect(second.brandPointsEarned).toBe(0);
    const c = (
      await call(mock, 'get', '/v1/campaigns/campaign-1', undefined, 'k', BRAND)
    ).body;
    expect(c).toMatchObject({
      status: 'exhausted',
      spentKobo: 2 * perUnit + VERIFIED_BUYER_FEE_KOBO,
    });
    expect(c.refundedKobo).toBe(30000 - c.spentKobo);
  });

  it('shows figures only once at least 20 shoppers stand behind them', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await joinedCampaign(mock);
    for (let i = 1; i <= PRIVACY_AGGREGATE_MIN_SHOPPERS; i += 1) {
      await maltSale(
        mock,
        String(i),
        1,
        `+23480300${String(10000 + i).padStart(5, '0')}`,
      );
    }
    const r = await results(mock);
    expect(r.total).toEqual({
      shoppers: 20,
      suppressed: false,
      verifiedUnits: 20,
      buyerDays: 20,
    });
    expect(r).toMatchObject({
      newShoppers: 20,
      repeatShoppers: 0,
      costPerBuyerDayKobo: Math.floor(r.spentKobo / 20),
    });
    expect(r.byArea).toEqual([
      {
        city: 'abuja',
        area: 'Nyanya',
        shoppers: 20,
        suppressed: false,
        verifiedUnits: 20,
        buyerDays: 20,
      },
    ]);
    expect(r.byDay[0]).toMatchObject({ date: '2026-12-06', suppressed: false });
  });

  it('holds out a tenth of matched stores, never the same store twice in a row', () => {
    const stores = Array.from({ length: 25 }, (_, i) => `st-${i}`);
    const first = pickHoldout('campaign-1', stores, []);
    expect(first).toHaveLength(
      Math.floor((25 * CAMPAIGN_HOLDOUT_BPS) / 10_000),
    );
    const next = pickHoldout('campaign-2', stores, first);
    expect(next.some((id) => first.includes(id))).toBe(false);
    expect(pickHoldout('campaign-3', ['st-a'], [])).toEqual([]);
  });

  it('pays a released bonus once, on the day its hold ends', async () => {
    let now = NOW.getTime();
    const mock = createMockFetch({ now: () => new Date(now) });
    const line = async () =>
      (
        await call(mock, 'get', '/v1/stores/st-alhaji-musa/payouts')
      ).body.items[0].lines.find(
        (l: { kind: string }) => l.kind === 'bonuses_released',
      );
    now += 3 * 86_400_000;
    expect((await line()).amountKobo).toBe(450000);
    now += 86_400_000;
    expect(await line()).toBeUndefined();
  });
});

describe('distributor portal', () => {
  const get = async (
    mock: Mock,
    what: string,
    supplier = 'sup-northern-star',
    token = DISTRIBUTOR,
  ) =>
    call(
      mock,
      'get',
      `/v1/suppliers/${supplier}/${what}`,
      undefined,
      'k',
      token,
    );
  const SHORT = {
    lines: [
      { productId: 'p-malt', receivedQuantity: 24 },
      { productId: 'p-milk', receivedQuantity: 10 },
    ],
  };

  it('shows the distributor its own scorecard, shops and settlements after a delivery', async () => {
    const mock = createMockFetch({ now: () => NOW });
    expect((await get(mock, 'profile')).body).toMatchObject({
      storesServed: 1,
      ordersDelivered: 0,
      fillRateBps: null,
    });
    await acceptedRestock(mock);
    await call(
      mock,
      'post',
      '/v1/restock-orders/restock-1/confirm-delivery',
      SHORT,
      'd1',
    );
    const delivered = 24 * 34000 + 10 * 29500;
    const fee = Math.floor((delivered * RESTOCK_ROUTING_FEE_BPS) / 10_000);
    expect((await get(mock, 'profile')).body).toMatchObject({
      ordersDelivered: 1,
      deliveredKobo: delivered,
      fillRateBps: Math.floor((34 * 10_000) / 36),
      disputedOrders: 1,
      routingFeesKobo: fee,
    });
    const settlements = (await get(mock, 'settlements')).body;
    expect(settlements.items).toEqual([
      {
        restockOrderId: 'restock-1',
        storeName: 'Alhaji Musa Stores',
        deliveredKobo: delivered,
        routingFeeKobo: fee,
        netKobo: delivered - fee,
        paidBy: 'store',
        paidOn: '2026-12-07',
      },
    ]);
    expect(settlements).toMatchObject({
      deliveredKobo: delivered,
      routingFeesKobo: fee,
      netKobo: delivered - fee,
    });
    await makeSale(mock);
    await call(
      mock,
      'post',
      '/v1/sale-claims',
      { token: 'qr-sale-1', payWithPoints: false },
      'd2',
      SHOPPER,
    );
    const store = (await get(mock, 'stores')).body.items[0];
    expect(store).toMatchObject({
      storeId: 'st-alhaji-musa',
      orders: 1,
      deliveredKobo: delivered,
      lastDeliveredOn: '2026-12-06',
    });
    expect(store.products).toEqual([
      {
        productId: 'p-malt',
        name: 'Sunrise Malt 330 ml',
        unitsDelivered: 24,
        unitsSold: 2,
      },
      {
        productId: 'p-milk',
        name: 'Dairyland Evaporated Milk 160 g',
        unitsDelivered: 10,
        unitsSold: 0,
      },
    ]);
  });

  it('marks stock credit orders as paid by the bank', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await call(
      mock,
      'post',
      '/v1/stores/st-alhaji-musa/credit/applications',
      STOCK_CREDIT,
      'b1',
    );
    await call(
      mock,
      'post',
      '/v1/stores/st-alhaji-musa/restock-orders',
      { ...RESTOCK, payment: 'stock_credit' },
      'b2',
    );
    await call(
      mock,
      'post',
      '/v1/restock-orders/restock-1/accept',
      WINDOW,
      'b3',
      DISTRIBUTOR,
    );
    await call(
      mock,
      'post',
      '/v1/restock-orders/restock-1/confirm-delivery',
      SHORT,
      'b4',
    );
    expect((await get(mock, 'settlements')).body.items[0].paidBy).toBe(
      'bank_stock_credit',
    );
  });

  it('maps a catalogue product into the price list', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const url = '/v1/suppliers/sup-northern-star/offers';
    const set = await call(
      mock,
      'put',
      `${url}/p-soap`,
      { priceKobo: 52000, minimumQuantity: 12 },
      'o1',
      DISTRIBUTOR,
    );
    expect(set.body).toMatchObject({
      priceKobo: 52000,
      minimumQuantity: 12,
      product: { id: 'p-soap' },
    });
    await call(
      mock,
      'put',
      `${url}/p-malt`,
      { priceKobo: 33500, minimumQuantity: 24 },
      'o2',
      DISTRIBUTOR,
    );
    const list = (await call(mock, 'get', url)).body.items;
    expect(
      list.find((o: { product: { id: string } }) => o.product.id === 'p-malt')
        .priceKobo,
    ).toBe(33500);
    expect(list).toHaveLength(4);
    expect(
      (
        await call(
          mock,
          'put',
          `${url}/p-tomato`,
          { priceKobo: 1000, minimumQuantity: 1 },
          'o3',
          DISTRIBUTOR,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await call(
          mock,
          'put',
          `${url}/p-soap`,
          { priceKobo: 0, minimumQuantity: 1 },
          'o4',
          DISTRIBUTOR,
        )
      ).status,
    ).toBe(400);
  });

  it('shows campaigns in its territory before they start, and the shops that joined', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await launched(mock);
    expect((await get(mock, 'campaigns')).body.items[0]).toMatchObject({
      campaignId: 'campaign-1',
      status: 'live',
      storesJoined: 0,
    });
    await call(
      mock,
      'post',
      '/v1/stores/st-alhaji-musa/campaigns/campaign-1/join',
      {},
      'cj',
    );
    expect((await get(mock, 'campaigns')).body.items[0].storesJoined).toBe(1);
  });

  it('counts rep bonuses on activated shops only', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const reps = (await get(mock, 'reps')).body.items;
    expect(reps[0]).toEqual({
      id: 'rep-sani',
      name: 'Sani Musa',
      shopsBrought: 3,
      shopsActivated: 2,
      bonusEarnedKobo: 2 * SHOP_ACTIVATION_BONUS_KOBO,
    });
    expect(reps[1]).toMatchObject({ shopsActivated: 0, bonusEarnedKobo: 0 });
  });

  it('never shows one distributor the figures of another', async () => {
    const mock = createMockFetch({ now: () => NOW });
    expect((await get(mock, 'profile', 'sup-arewa-foods')).status).toBe(403);
    expect(
      (await get(mock, 'settlements', 'sup-northern-star', MERCHANT)).status,
    ).toBe(403);
    expect((await get(mock, 'reps', 'sup-nope')).status).toBe(404);
  });
});

describe('ops: fraud cases, payout runs and the audit log', () => {
  const kase = async (mock: Mock) =>
    (
      await call(
        mock,
        'get',
        '/v1/ops/fraud-cases/case-1',
        undefined,
        'k',
        SUPPORT,
      )
    ).body;
  const act = (
    mock: Mock,
    path: string,
    body: unknown,
    key: string,
    token: string,
  ) =>
    call(mock, 'post', `/v1/ops/fraud-cases/case-1/${path}`, body, key, token);

  it('lets support see a case but never hold, release or approve', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const open = await kase(mock);
    expect(open).toMatchObject({
      storeName: 'Dala Mini Mart',
      status: 'open',
      heldKobo: 0,
    });
    expect(open.flags.map((f: { rule: string }) => f.rule)).toEqual([
      'product_weekly_sales_above_baseline',
      'phone_rewarded_at_too_many_stores',
    ]);
    expect((await act(mock, 'hold', HOLD, 's1', SUPPORT)).status).toBe(403);
    await held(mock);
    const release = { action: 'release_hold', note: 'Looks fine to me' };
    expect((await act(mock, 'actions', release, 's2', SUPPORT)).status).toBe(
      403,
    );
    await act(mock, 'actions', release, 's3', FRAUD);
    expect((await act(mock, 'actions/approve', {}, 's4', SUPPORT)).status).toBe(
      403,
    );
    expect((await kase(mock)).status).toBe('holding');
    expect(
      (await call(mock, 'get', '/v1/ops/fraud-cases', undefined, 'k', MERCHANT))
        .status,
    ).toBe(403);
  });

  it('claws back only after a second, different person approves', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await held(mock);
    const tooMuch = {
      action: 'clawback',
      amountKobo: 9_000_000,
      note: 'Phone farm confirmed',
    };
    expect((await act(mock, 'actions', tooMuch, 'c0', FRAUD)).body.error).toBe(
      'invalid_amount',
    );
    await act(
      mock,
      'actions',
      { ...tooMuch, amountKobo: 4_000_000 },
      'c1',
      FRAUD,
    );
    expect(
      (
        await act(
          mock,
          'actions',
          { action: 'release_hold', note: 'again' },
          'c2',
          FRAUD,
        )
      ).body.error,
    ).toBe('action_pending');
    const self = await act(mock, 'actions/approve', {}, 'c3', FRAUD);
    expect(self.status).toBe(403);
    expect(self.body.error).toBe('same_person');
    const done = (await act(mock, 'actions/approve', {}, 'c4', FINANCE)).body;
    expect(done).toMatchObject({
      status: 'clawed_back',
      clawedBackKobo: 4_000_000,
      heldKobo: 0,
      pending: null,
    });
    expect(
      done.decisions.map((d: { action: string; approvedBy: string | null }) => [
        d.action,
        d.approvedBy,
      ]),
    ).toEqual([
      ['hold', null],
      ['clawback', 'u-halima'],
    ]);
    const log = (
      await call(mock, 'get', '/v1/ops/audit-log', undefined, 'k', ADMIN)
    ).body.items;
    expect(
      log.map(
        (e: { action: string; actorName: string }) =>
          `${e.action} by ${e.actorName}`,
      ),
    ).toEqual([
      'fraud.approve.clawback by Halima Garba',
      'fraud.request.clawback by Bashir Lawal',
      'fraud.hold by Bashir Lawal',
    ]);
    expect(
      (await call(mock, 'get', '/v1/ops/audit-log', undefined, 'k', FRAUD))
        .status,
    ).toBe(403);
  });

  it('keeps the hold when a release is rejected, and clears it when one is approved', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await releaseRequested(mock);
    expect(
      (await act(mock, 'actions/reject', { note: '' }, 'r0', ADMIN)).status,
    ).toBe(400);
    const rejected = (
      await act(
        mock,
        'actions/reject',
        { note: 'Wait for the second visit' },
        'r1',
        ADMIN,
      )
    ).body;
    expect(rejected).toMatchObject({
      status: 'holding',
      heldKobo: HOLD.amountKobo,
      pending: null,
    });
    await act(
      mock,
      'actions',
      { action: 'release_hold', note: 'Second visit cleared it' },
      'r2',
      FRAUD,
    );
    expect(
      (await act(mock, 'actions/approve', {}, 'r3', ADMIN)).body,
    ).toMatchObject({ status: 'cleared', heldKobo: 0 });
    expect((await act(mock, 'hold', HOLD, 'r4', FRAUD)).status).toBe(409);
  });

  it('sends a payout run to the bank only after two different approvers, leaving held money out', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await held(mock);
    const run = (
      await call(mock, 'get', '/v1/ops/payout-runs', undefined, 'k', FINANCE)
    ).body.items[0];
    expect(run).toMatchObject({
      id: 'run-2026-12-05',
      totalKobo: 3_320_075_000,
      heldKobo: HOLD.amountKobo,
      status: 'awaiting_approval',
    });
    const url = '/v1/ops/payout-runs/run-2026-12-05/approve';
    expect(
      (await call(mock, 'post', url, {}, 'p1', FINANCE)).body,
    ).toMatchObject({ status: 'awaiting_approval', approvals: ['u-halima'] });
    expect((await call(mock, 'post', url, {}, 'p2', FINANCE)).body.error).toBe(
      'already_approved',
    );
    expect((await call(mock, 'post', url, {}, 'p3', SUPPORT)).status).toBe(403);
    expect((await call(mock, 'post', url, {}, 'p4', ADMIN)).body.status).toBe(
      'sent',
    );
    expect((await call(mock, 'post', url, {}, 'p5', ADMIN)).status).toBe(409);
  });
});

describe('ops: merchants, shoppers, data requests and catalogue review', () => {
  const ops = (mock: Mock, path: string, token = SUPPORT) =>
    call(mock, 'get', `/v1/ops/${path}`, undefined, 'k', token);
  const opsPost = (
    mock: Mock,
    path: string,
    body: unknown,
    key: string,
    token = SUPPORT,
  ) => call(mock, 'post', `/v1/ops/${path}`, body, key, token);

  it('finds stores and shows each profile with fees against the cap and open cases', async () => {
    const mock = createMockFetch({ now: () => NOW });
    expect(
      (await ops(mock, 'merchants?q=nyanya')).body.items.map(
        (m: { name: string }) => m.name,
      ),
    ).toEqual(['Alhaji Musa Stores']);
    expect(
      (await ops(mock, 'merchants?city=kano')).body.items[0],
    ).toMatchObject({ name: 'Dala Mini Mart', openCases: 1 });
    expect((await ops(mock, 'merchants?q=garba')).body.items[0]).toMatchObject({
      storeId: 'st-barka',
      identityStatus: 'pending',
    });
    const profile = (await ops(mock, 'merchants/st-alhaji-musa')).body;
    const wallet = (await call(mock, 'get', '/v1/stores/st-alhaji-musa/wallet'))
      .body;
    expect(profile).toMatchObject({
      monthSalesKobo: wallet.monthSalesKobo,
      monthFeesKobo: wallet.monthFeesKobo,
      monthFeeCapKobo: wallet.monthFeeCapKobo,
      creditOwedKobo: 0,
    });
    expect((await ops(mock, 'merchants/st-dala')).body.cases).toEqual([
      'case-1',
    ]);
    expect((await ops(mock, 'merchants/st-nope')).status).toBe(404);
    expect((await ops(mock, 'merchants', MERCHANT)).status).toBe(403);
  });

  it('keeps notes, and lets fraud or admin suspend a store, which stops its sales', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const noted = await opsPost(
      mock,
      'merchants/st-alhaji-musa/notes',
      { note: 'Called about payout timing' },
      'n1',
    );
    expect(noted.body.notes[0]).toMatchObject({
      text: 'Called about payout timing',
      authorName: 'Amina Yusuf',
    });
    const suspend = { status: 'suspended', note: 'Investigating a phone farm' };
    expect(
      (await opsPost(mock, 'merchants/st-alhaji-musa/status', suspend, 'n2'))
        .status,
    ).toBe(403);
    const done = await opsPost(
      mock,
      'merchants/st-alhaji-musa/status',
      suspend,
      'n3',
      FRAUD,
    );
    expect(done.body.merchant.status).toBe('suspended');
    expect((await makeSale(mock)).body.error).toBe('store_suspended');
    expect(
      (
        await opsPost(
          mock,
          'merchants/st-alhaji-musa/status',
          suspend,
          'n4',
          ADMIN,
        )
      ).status,
    ).toBe(409);
    await opsPost(
      mock,
      'merchants/st-alhaji-musa/status',
      { status: 'active', note: 'Cleared after visit' },
      'n5',
      ADMIN,
    );
    const again = { ...SALE, clientSaleId: 'phone-sale-0002' };
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/stores/st-alhaji-musa/sales',
          again,
          'after-reinstate',
        )
      ).status,
    ).toBe(201);
    const log = (await ops(mock, 'audit-log', ADMIN)).body.items.map(
      (e: { action: string }) => e.action,
    );
    expect(log).toEqual([
      'merchant.active',
      'merchant.suspended',
      'merchant.note',
    ]);
  });

  it('finds a shopper by phone and shows points movements that add up to the balance', async () => {
    const mock = createMockFetch({ now: () => NOW });
    expect(
      (await ops(mock, 'shoppers?phone=%2B2348030000002')).body.items[0],
    ).toMatchObject({ name: 'Aisha Bello', phoneLast4: '0002', points: 2450 });
    expect(
      (await ops(mock, 'shoppers?phone=%2B2348039999999')).body.items,
    ).toEqual([]);
    expect((await ops(mock, 'shoppers?phone=0803')).status).toBe(400);
    await makeSale(mock);
    const pin = { method: 'pin', pin: SAMPLE_SHOPPER_PIN };
    await call(
      mock,
      'post',
      '/v1/sale-claims',
      { token: 'qr-sale-1', payWithPoints: true, approval: pin },
      'h1',
      SHOPPER,
    );
    await call(
      mock,
      'post',
      '/v1/bill-purchases',
      { ...AIRTIME, amountKobo: 50000 },
      'h2',
      SHOPPER,
    );
    const history = (await ops(mock, 'shoppers/u-aisha/points')).body;
    expect(
      history.items.map((m: { kind: string; points: number }) => [
        m.kind,
        m.points,
      ]),
    ).toEqual([
      ['bill_purchase', -500],
      ['redeemed', -1550],
      ['opening_balance', 2450],
    ]);
    expect(
      history.items.reduce(
        (sum: number, m: { points: number }) => sum + m.points,
        0,
      ),
    ).toBe(history.balance);
    expect((await ops(mock, 'shoppers/u-nope/points')).status).toBe(404);
  });

  it('takes a data request from the shopper and lets support complete it', async () => {
    const mock = createMockFetch({ now: () => NOW });
    expect((await deletionRequested(mock)).body).toMatchObject({
      id: 'data-1',
      kind: 'deletion',
      status: 'received',
    });
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/me/data-requests',
          { kind: 'deletion' },
          'd2',
          SHOPPER,
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await call(
          mock,
          'post',
          '/v1/me/data-requests',
          { kind: 'access' },
          'd3',
        )
      ).status,
    ).toBe(403);
    expect((await ops(mock, 'data-requests')).body.items).toHaveLength(1);
    expect((await ops(mock, 'data-requests', FRAUD)).status).toBe(403);
    expect(
      (await opsPost(mock, 'data-requests/data-1/complete', { note: '' }, 'd4'))
        .status,
    ).toBe(400);
    const done = await opsPost(
      mock,
      'data-requests/data-1/complete',
      { note: 'Account and phone number deleted' },
      'd5',
    );
    expect(done.body).toMatchObject({
      status: 'completed',
      note: 'Account and phone number deleted',
    });
    expect(
      (
        await opsPost(
          mock,
          'data-requests/data-1/complete',
          { note: 'again' },
          'd6',
        )
      ).status,
    ).toBe(409);
  });

  it('reviews products a store adds: approve, merge or reject', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const added = await call(
      mock,
      'post',
      '/v1/catalogue/submissions',
      NEW_PRODUCT,
      'c1',
    );
    expect(added.body).toMatchObject({
      status: 'in_review',
      name: 'Kuli kuli',
      gtin: null,
    });
    const dupe = {
      ...NEW_PRODUCT,
      clientSubmissionId: 'store-product-0002',
      gtin: '2000000000015',
    };
    expect(
      (await call(mock, 'post', '/v1/catalogue/submissions', dupe, 'c2')).body
        .error,
    ).toBe('already_in_catalogue');
    const queue = (await ops(mock, 'catalogue/submissions')).body.items;
    expect(queue.map((q: { product: { id: string } }) => q.product.id)).toEqual(
      ['p-tomato', added.body.id],
    );
    expect(queue[0]).toMatchObject({
      storeName: 'Alhaji Musa Stores',
      decision: 'waiting',
    });
    const live = await opsPost(
      mock,
      `catalogue/submissions/${added.body.id}/approve`,
      {},
      'c3',
    );
    expect(live.body.status).toBe('live');
    const merged = await opsPost(
      mock,
      'catalogue/submissions/p-tomato/approve',
      { mergeIntoProductId: 'p-milk' },
      'c4',
      ADMIN,
    );
    expect(merged.body.id).toBe('p-milk');
    expect(
      (await call(mock, 'get', '/v1/catalogue/products?q=tomatoes')).body.items,
    ).toEqual([]);
    expect(
      (
        await opsPost(
          mock,
          'catalogue/submissions/p-tomato/reject',
          { note: 'late' },
          'c5',
        )
      ).status,
    ).toBe(409);
    expect((await ops(mock, 'catalogue/submissions', FINANCE)).status).toBe(
      403,
    );
    expect((await ops(mock, 'catalogue/submissions')).body.items).toEqual([]);
  });
});

describe('ops: support inbox and settings', () => {
  const get = (mock: Mock, path: string, token = SUPPORT) =>
    call(mock, 'get', path, undefined, 'k', token);
  const post = (
    mock: Mock,
    path: string,
    body: unknown,
    key: string,
    token = SUPPORT,
  ) => call(mock, 'post', path, body, key, token);

  it('puts the longest-waiting ticket first and shows the store it is about', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const inbox = (await get(mock, '/v1/ops/support/tickets')).body.items;
    expect(inbox.map((t: { fromName: string }) => t.fromName)).toEqual([
      'Northern Star Distribution',
      'Aisha B.',
      'Alhaji Musa Stores',
    ]);
    const sale = await call(
      mock,
      'post',
      '/v1/stores/st-alhaji-musa/sales',
      SALE,
      's1',
    );
    const detail = (await get(mock, '/v1/ops/support/tickets/tk-1')).body;
    expect(detail.store).toMatchObject({
      id: 'st-alhaji-musa',
      area: 'Nyanya',
      lastSaleAt: sale.body.recordedAt,
      salesToday: 1,
    });
    expect(
      (await get(mock, '/v1/ops/support/tickets/tk-2')).body.store,
    ).toBeNull();
    expect((await get(mock, '/v1/ops/support/tickets/tk-9')).status).toBe(404);
    for (const token of [MERCHANT, FRAUD, FINANCE])
      expect((await get(mock, '/v1/ops/support/tickets', token)).status).toBe(
        403,
      );
  });

  it('lets each asker open and follow only their own tickets', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const ask = { subject: 'Restock not arrived', text: 'Order R-1 is late.' };
    const opened = await post(mock, '/v1/support/tickets', ask, 'o1', MERCHANT);
    expect(opened.body).toMatchObject({
      channel: 'app',
      fromName: 'Alhaji Musa Stores',
      storeId: 'st-alhaji-musa',
      waitingSince: NOW.toISOString(),
    });
    const fromPortal = await post(
      mock,
      '/v1/support/tickets',
      ask,
      'o2',
      DISTRIBUTOR,
    );
    expect(fromPortal.body).toMatchObject({ channel: 'portal', storeId: null });
    const fromShopper = await post(
      mock,
      '/v1/support/tickets',
      ask,
      'o3',
      SHOPPER,
    );
    expect(fromShopper.body).toMatchObject({
      fromName: 'Aisha B.',
      shopperId: 'u-aisha',
    });
    expect(
      (await post(mock, '/v1/support/tickets', ask, 'o4', SUPPORT)).status,
    ).toBe(403);
    expect(
      (await post(mock, '/v1/support/tickets', ask, 'o5', BRAND)).status,
    ).toBe(403);
    expect(
      (
        await post(
          mock,
          '/v1/support/tickets',
          { ...ask, storeId: 'st-dala' },
          'o6',
          MERCHANT,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await post(
          mock,
          '/v1/support/tickets',
          { subject: 'x', text: '' },
          'o7',
          MERCHANT,
        )
      ).status,
    ).toBe(400);
    const mine = (await get(mock, '/v1/support/tickets', MERCHANT)).body.items;
    expect(mine.map((t: { id: string }) => t.id)).toEqual([
      opened.body.id,
      'tk-1',
    ]);
    expect((await get(mock, '/v1/support/tickets', SUPPORT)).status).toBe(403);
    expect(
      (
        await post(
          mock,
          '/v1/support/tickets/tk-1/messages',
          { text: 'Hello' },
          'o8',
          SHOPPER,
        )
      ).status,
    ).toBe(404);
  });

  it('stops the clock when support answers, resolves with an audited note, and reopens when the asker writes again', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const path = '/v1/support/tickets/tk-1/messages';
    const answered = await post(
      mock,
      path,
      { text: 'The points are posted now.' },
      'r1',
    );
    expect(answered.body).toMatchObject({ waitingSince: null });
    expect(answered.body.messages.at(-1)).toMatchObject({
      from: 'support',
      authorName: 'Amina Yusuf',
    });
    expect(
      (await post(mock, path, { text: 'Thanks' }, 'r2', FRAUD)).status,
    ).toBe(403);
    const resolvePath = '/v1/ops/support/tickets/tk-1/resolve';
    expect((await post(mock, resolvePath, { note: 'x' }, 'r3')).status).toBe(
      400,
    );
    const resolved = await post(
      mock,
      resolvePath,
      { note: 'Offline sale synced' },
      'r4',
    );
    expect(resolved.body).toMatchObject({
      status: 'resolved',
      resolution: 'Offline sale synced',
    });
    expect(
      (await post(mock, resolvePath, { note: 'Again please' }, 'r5')).status,
    ).toBe(409);
    expect(
      (await post(mock, path, { text: 'One more thing' }, 'r6')).status,
    ).toBe(409);
    const log = (await get(mock, '/v1/ops/audit-log', ADMIN)).body.items;
    expect(log[0]).toMatchObject({ action: 'support.resolve', target: 'tk-1' });
    const again = await post(
      mock,
      path,
      { text: 'It happened again' },
      'r7',
      MERCHANT,
    );
    expect(again.body).toMatchObject({
      status: 'open',
      resolution: null,
      waitingSince: NOW.toISOString(),
    });
    expect(
      (await get(mock, '/v1/ops/support/tickets?status=resolved')).body.items,
    ).toEqual([]);
  });

  it('shows every launch parameter read-only, and each role with its people', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const settings = (await get(mock, '/v1/ops/settings', FINANCE)).body;
    const value = (name: string) =>
      settings.params.find((p: { name: string }) => p.name === name).value;
    expect(value('MERCHANT_MONTHLY_FEE_CAP_BPS')).toBe(
      MERCHANT_MONTHLY_FEE_CAP_BPS,
    );
    expect(value('VERIFIED_BUYER_FEE_KOBO')).toBe(VERIFIED_BUYER_FEE_KOBO);
    expect(value('POINT_SPENDING_APPROVAL_METHODS')).toEqual([
      'pin',
      'fingerprint',
    ]);
    expect(settings.params).toHaveLength(Object.keys(params).length);
    const support = settings.roles.find(
      (r: { role: string }) => r.role === 'ops_support',
    );
    expect(support).toMatchObject({ people: 1 });
    expect(support.canDo).toContain('answer_support');
    expect(support.canDo).not.toContain('approve_payout_runs');
    expect((await get(mock, '/v1/ops/settings', MERCHANT)).status).toBe(403);
  });
});

describe('ops: field operations and city launches', () => {
  const get = (mock: Mock, path: string, token = ADMIN) =>
    call(mock, 'get', `/v1/ops/${path}`, undefined, 'k', token);
  const post = (
    mock: Mock,
    path: string,
    body: unknown,
    key: string,
    token = ADMIN,
  ) => call(mock, 'post', `/v1/ops/${path}`, body, key, token);

  it('adds up each agent into the city month, with first sales and audits', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const month = (await get(mock, 'field?city=abuja')).body;
    expect(month).toMatchObject({
      month: '2026-12',
      onboarded: 115,
      activated: 88,
      activatedBps: 7652,
      auditsDone: 24,
      auditsDue: 32,
    });
    expect(month.agents.map((a: { name: string }) => a.name)).toContain(
      'Sani Musa',
    );
    expect((await get(mock, 'field?city=kano')).body).toMatchObject({
      onboarded: 0,
      activatedBps: 0,
    });
    expect((await get(mock, 'field?city=lagos')).status).toBe(400);
    expect((await get(mock, 'field', MERCHANT)).status).toBe(403);
    const sani = (await get(mock, 'field/agents/fa-sani', SUPPORT)).body;
    expect(sani).toMatchObject({
      onboarded: 17,
      monthlyTarget: 40,
      activatedBps: 5294,
      bonusEarnedKobo: 9 * SHOP_ACTIVATION_BONUS_KOBO,
      supervisorName: 'Halima Danjuma',
      rideAlong: null,
    });
    expect((await get(mock, 'field/agents/fa-nobody')).status).toBe(404);
  });

  it('lets the field lead send a supervisor on a ride-along, from today on', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const path = 'field/agents/fa-sani/ride-along';
    expect(
      (await post(mock, path, { on: '2026-12-08' }, 'ra1', SUPPORT)).status,
    ).toBe(403);
    expect((await post(mock, path, { on: '2026-12-05' }, 'ra2')).status).toBe(
      400,
    );
    expect((await post(mock, path, { on: 'tomorrow' }, 'ra3')).status).toBe(
      400,
    );
    const set = await post(mock, path, { on: '2026-12-06' }, 'ra4');
    expect(set.body.rideAlong).toEqual({
      on: '2026-12-06',
      supervisorName: 'Halima Danjuma',
    });
    expect((await get(mock, 'audit-log')).body.items[0]).toMatchObject({
      action: 'field.ride_along',
      target: 'fa-sani',
    });
  });

  it('flags hub kit below its reorder level', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const hubs = (await get(mock, 'field/hubs?city=abuja')).body.items;
    expect(
      hubs.map((h: { name: string; low: string[] }) => [h.name, h.low]),
    ).toEqual([
      ['Nyanya hub', []],
      ['Kubwa hub', ['doorStickers']],
    ]);
    expect((await get(mock, 'field/hubs')).body.items).toHaveLength(3);
  });

  it('tracks each launch checklist and holds a city to the distributor minimum', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const cities = (await get(mock, 'cities', FINANCE)).body.items;
    expect(cities).toEqual([
      expect.objectContaining({
        city: 'abuja',
        status: 'live',
        checklistDone: 10,
        hubs: ['Nyanya hub', 'Kubwa hub'],
      }),
      expect.objectContaining({
        city: 'kaduna',
        distributorsSigned: 1,
        distributorsRequired: CITY_LAUNCH_MIN_DISTRIBUTORS,
        checklistDone: 6,
        teamStatus: 'recruiting',
      }),
      expect.objectContaining({ city: 'kano', checklistDone: 5, hubs: [] }),
    ]);
    const note = { note: 'Signed with Arewa Foods' };
    const tooFew = await post(
      mock,
      'cities/kaduna/checklist/distributors_signed/done',
      note,
      'c1',
    );
    expect(tooFew.body.error).toBe('launch_condition_unmet');
    expect(
      (await post(mock, 'cities/kano/checklist/hub_signed/done', note, 'c2'))
        .body.error,
    ).toBe('no_hub');
    expect(
      (
        await post(
          mock,
          'cities/kaduna/checklist/field_team_trained/done',
          note,
          'c3',
          SUPPORT,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await post(
          mock,
          'cities/kaduna/checklist/field_team_trained/done',
          { note: 'x' },
          'c4',
        )
      ).status,
    ).toBe(400);
    const done = await post(
      mock,
      'cities/kaduna/checklist/field_team_trained/done',
      { note: 'Four agents trained in Kawo' },
      'c5',
    );
    expect(
      done.body.items.find(
        (i: { id: string }) => i.id === 'field_team_trained',
      ),
    ).toMatchObject({
      done: true,
      doneBy: 'Kabiru Danjuma',
    });
    expect(
      (
        await post(
          mock,
          'cities/kaduna/checklist/field_team_trained/done',
          { note: 'Again here' },
          'c6',
        )
      ).status,
    ).toBe(409);
    expect((await get(mock, 'cities')).body.items[1]).toMatchObject({
      checklistDone: 7,
      teamStatus: 'hired',
    });
    expect((await get(mock, 'cities/lagos/checklist')).status).toBe(404);
    expect(
      (await post(mock, 'cities/kaduna/checklist/nothing/done', note, 'c7'))
        .status,
    ).toBe(404);
  });
});

describe('field agent app: the day, onboarding and kit', () => {
  const get = (mock: Mock, path: string, token = AGENT) =>
    call(mock, 'get', path, undefined, 'k', token);
  const send = (
    mock: Mock,
    method: string,
    path: string,
    body: unknown,
    key: string,
    token = AGENT,
  ) => call(mock, method, path, body, key, token);

  it("shows the agent's planned shops, month and bonus, and only to field agents", async () => {
    const mock = createMockFetch({ now: () => NOW });
    const today = (await get(mock, '/v1/field/today')).body;
    expect(today).toMatchObject({
      agentId: 'fa-yusuf',
      onboardedToday: 0,
      onboardedThisMonth: 31,
      monthlyTarget: 40,
      bonusEarnedKobo: 24 * SHOP_ACTIVATION_BONUS_KOBO,
      bonusPendingKobo: 7 * SHOP_ACTIVATION_BONUS_KOBO,
    });
    expect(
      today.plan.map((p: { kind: string; name: string }) => [p.kind, p.name]),
    ).toEqual([
      ['new_shop', 'Mararaba Mini Mart'],
      ['new_shop', 'Sule & Sons'],
      ['follow_up', 'Bello Kiosk'],
      ['follow_up', 'Hadiza Provisions'],
      ['audit', 'Halima Stores'],
    ]);
    expect(
      (await get(mock, '/v1/field/prospects/pr-mararaba')).body,
    ).toMatchObject({
      source: 'rep_referral',
      referredBy: 'Hauwa Bello, Northern Star Distribution',
    });
    expect((await get(mock, '/v1/field/today', MERCHANT)).status).toBe(403);
    expect((await get(mock, '/v1/field/today', ADMIN)).status).toBe(403);
    expect((await get(mock, '/v1/me')).body.roles).toEqual(['field_agent']);
  });

  it('puts a shop live only after the owner, location, kit and test sale are done', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const started = await send(
      mock,
      'post',
      '/v1/field/onboardings',
      NEW_SHOP,
      'o1',
    );
    expect(started.status).toBe(201);
    expect(started.body).toMatchObject({
      area: 'Karu',
      phoneLast4: '1180',
      ownerSetup: {
        appInstalled: true,
        identity: 'checked',
        payoutAccount: true,
      },
      testSale: { status: 'waiting' },
    });
    expect(started.body).not.toHaveProperty('ownerPhone');
    // Sent again from an offline phone with a new key: the same onboarding comes back.
    expect(
      (await send(mock, 'post', '/v1/field/onboardings', NEW_SHOP, 'o1-again'))
        .body.id,
    ).toBe(started.body.id);
    expect(
      (await send(mock, 'post', `${OB}/finish`, {}, 'o2')).body.error,
    ).toBe('location_missing');
    expect(
      (
        await send(
          mock,
          'put',
          `${OB}/location`,
          { ...SHOP_PLACE, lat: 51.5 },
          'o3',
        )
      ).status,
    ).toBe(400);
    await send(mock, 'put', `${OB}/location`, SHOP_PLACE, 'o4');
    expect(
      (await send(mock, 'post', `${OB}/finish`, {}, 'o5')).body.error,
    ).toBe('kit_missing');
    expect(
      (
        await send(
          mock,
          'put',
          `${OB}/kit`,
          { ...SHOP_KIT, shelfStrips: 31 },
          'o6',
        )
      ).body.error,
    ).toBe('kit_short');
    const kitted = await send(mock, 'put', `${OB}/kit`, SHOP_KIT, 'o7');
    expect(kitted.body.testSale).toEqual({
      status: 'received',
      amountKobo: 45000,
    });
    const live = await send(mock, 'post', `${OB}/finish`, {}, 'o8');
    expect(live.body.storeId).toBe('st-phone-onb-0001');
    expect((await send(mock, 'post', `${OB}/finish`, {}, 'o9')).status).toBe(
      409,
    );
    const today = (await get(mock, '/v1/field/today')).body;
    expect(today).toMatchObject({ onboardedToday: 1, onboardedThisMonth: 32 });
    expect(
      today.plan
        .filter((p: { kind: string }) => p.kind === 'new_shop')
        .map((p: { id: string }) => p.id),
    ).toEqual(['pr-sule']);
    expect(
      (await get(mock, '/v1/stores/st-phone-onb-0001')).body,
    ).toMatchObject({
      name: 'Mararaba Mini Mart',
      landmark: 'Near Mararaba junction',
      plan: 'basic',
    });
    expect(
      (await get(mock, '/v1/ops/merchants/st-phone-onb-0001', SUPPORT)).body,
    ).toMatchObject({
      merchant: { identityStatus: 'verified' },
    });
    expect(
      (
        await send(
          mock,
          'post',
          '/v1/field/onboardings',
          { ...NEW_SHOP, clientOnboardingId: 'phone-onb-0002' },
          'o10',
        )
      ).body.error,
    ).toBe('phone_in_use');
    // The kit came out of the bag: 30 strips less the 10 placed leaves 20.
    const second = {
      ...NEW_SHOP,
      clientOnboardingId: 'phone-onb-0003',
      prospectId: 'pr-sule',
      ownerPhone: '+2347030002276',
    };
    await send(mock, 'post', '/v1/field/onboardings', second, 'o11');
    const next = '/v1/field/onboardings/ob-phone-onb-0003/kit';
    const tooMany = { ...SHOP_KIT, shelfStrips: 21 };
    expect((await send(mock, 'put', next, tooMany, 'o12')).body.error).toBe(
      'kit_short',
    );
    const enough = { ...SHOP_KIT, shelfStrips: 20 };
    expect((await send(mock, 'put', next, enough, 'o13')).status).toBe(200);
  });

  it("holds the shop back when the bank's identity check fails, and refuses bad details", async () => {
    const mock = createMockFetch({ now: () => NOW });
    const failing = {
      ...NEW_SHOP,
      prospectId: undefined,
      ownerPhone: '+2347030000000',
    };
    const started = await send(
      mock,
      'post',
      '/v1/field/onboardings',
      failing,
      'f1',
    );
    expect(started.body.ownerSetup.identity).toBe('failed');
    await send(mock, 'put', `${OB}/location`, SHOP_PLACE, 'f2');
    await send(mock, 'put', `${OB}/kit`, SHOP_KIT, 'f3');
    expect(
      (await send(mock, 'post', `${OB}/finish`, {}, 'f4')).body.error,
    ).toBe('owner_setup_missing');
    const bad = {
      ...NEW_SHOP,
      clientOnboardingId: 'phone-onb-0009',
      ownerPhone: '0703 000 1180',
    };
    expect(
      (await send(mock, 'post', '/v1/field/onboardings', bad, 'f5')).status,
    ).toBe(400);
    const nowhere = {
      ...NEW_SHOP,
      clientOnboardingId: 'phone-onb-0010',
      prospectId: 'pr-none',
      ownerPhone: '+2347030002222',
    };
    expect(
      (await send(mock, 'post', '/v1/field/onboardings', nowhere, 'f6')).status,
    ).toBe(404);
    expect((await get(mock, '/v1/field/onboardings/ob-nobody')).status).toBe(
      404,
    );
  });
});

describe('field agent app: follow-ups, audits, kit and the team', () => {
  const get = (mock: Mock, path: string, token = AGENT) =>
    call(mock, 'get', path, undefined, 'k', token);
  const send = (
    mock: Mock,
    path: string,
    body: unknown,
    key: string,
    token = AGENT,
  ) => call(mock, 'post', path, body, key, token);
  const day = (offset: number) =>
    new Date(NOW.getTime() + offset * 86_400_000).toISOString().slice(0, 10);

  it('closes a visit with a reason, or keeps it when the owner is out', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const path = '/v1/field/prospects/pr-sule/outcome';
    expect(
      (await send(mock, path, { outcome: 'owner_not_in' }, 'v1')).body.status,
    ).toBe('owner_not_in');
    expect(
      (await send(mock, path, { outcome: 'not_interested' }, 'v2')).status,
    ).toBe(400);
    const closed = await send(
      mock,
      path,
      { outcome: 'not_interested', reason: 'no_smartphone' },
      'v3',
    );
    expect(closed.body).toMatchObject({
      status: 'not_interested',
      reason: 'no_smartphone',
    });
    expect(
      (await send(mock, path, { outcome: 'owner_not_in' }, 'v4')).status,
    ).toBe(409);
    const plan = (await get(mock, '/v1/field/today')).body.plan;
    expect(plan.map((p: { id: string }) => p.id)).not.toContain('pr-sule');
  });

  it('asks the hub for kit it can cover', async () => {
    const mock = createMockFetch({ now: () => NOW });
    expect((await get(mock, '/v1/field/kit')).body).toMatchObject({
      hubName: 'Nyanya hub',
      bag: { doorStickers: 5 },
    });
    const asked = await send(
      mock,
      '/v1/field/kit-requests',
      { item: 'doorStickers', quantity: 100 },
      'k1',
    );
    expect(asked.body).toMatchObject({
      hubName: 'Nyanya hub',
      status: 'requested',
      quantity: 100,
    });
    expect(
      (
        await send(
          mock,
          '/v1/field/kit-requests',
          { item: 'doorStickers', quantity: 21 },
          'k2',
        )
      ).body.error,
    ).toBe('hub_short');
    expect(
      (
        await send(
          mock,
          '/v1/field/kit-requests',
          { item: 'flags', quantity: 1 },
          'k3',
        )
      ).status,
    ).toBe(400);
  });

  it('schedules follow-ups on the parameter days and records each visit', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const list = (await get(mock, '/v1/field/follow-ups')).body;
    expect(FOLLOW_UP_VISIT_DAYS).toEqual([7, 14]);
    expect(
      list.noSaleYet.map(
        (f: { shopName: string; day: number; nextVisitOn: string }) => [
          f.shopName,
          f.day,
          f.nextVisitOn,
        ],
      ),
    ).toEqual([
      ['Bello Kiosk', 9, day(-2)],
      ['Garba Provisions', 5, day(2)],
      ['Hassan Stores', 3, day(4)],
    ]);
    expect(list.selling.map((f: { shopName: string }) => f.shopName)).toEqual([
      'Karu Corner Shop',
      'Hadiza Provisions',
    ]);
    expect(list).toMatchObject({
      bonusEarnedKobo: 24 * SHOP_ACTIVATION_BONUS_KOBO,
    });
    const visit = '/v1/field/follow-ups/st-hadiza/visits';
    expect((await send(mock, visit, { actions: [] }, 'f1')).status).toBe(400);
    expect(
      (
        await send(
          mock,
          visit,
          { actions: ['showed_sale', 'showed_sale'] },
          'f2',
        )
      ).status,
    ).toBe(400);
    const done = await send(mock, visit, { actions: ['showed_sale'] }, 'f3');
    expect(done.body).toMatchObject({
      nextVisitOn: day(7),
      visits: [{ on: day(0), actions: ['showed_sale'] }],
    });
    expect(
      (await send(mock, visit, { actions: ['added_products'] }, 'f4')).body
        .error,
    ).toBe('visited_today');
    const plan = (await get(mock, '/v1/field/today')).body.plan;
    expect(
      plan
        .filter((p: { kind: string }) => p.kind === 'follow_up')
        .map((p: { name: string }) => p.name),
    ).toEqual(['Bello Kiosk']);
    expect(
      (
        await send(
          mock,
          '/v1/field/follow-ups/st-nobody/visits',
          { actions: ['showed_sale'] },
          'f5',
        )
      ).status,
    ).toBe(404);
  });

  it('opens a support ticket when the owner needs help', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await send(
      mock,
      '/v1/field/follow-ups/st-bello/visits',
      { actions: ['needs_support'] },
      'n1',
    );
    const inbox = (await get(mock, '/v1/ops/support/tickets', SUPPORT)).body
      .items;
    expect(
      inbox.find((t: { fromName: string }) => t.fromName === 'Bello Kiosk'),
    ).toMatchObject({
      channel: 'phone',
      storeId: 'st-bello',
      waitingSince: NOW.toISOString(),
    });
  });

  it("pays the agent's bonus once, on a field shop's first verified sale", () => {
    const state = seed(NOW);
    const yusuf = () =>
      state.field.agents.find((a) => a.id === 'fa-yusuf')!.activated;
    expect(yusuf()).toBe(24);
    noteVerifiedSale(state, 'st-bello', day(0));
    noteVerifiedSale(state, 'st-bello', day(0));
    expect(yusuf()).toBe(25);
    const bello = state.field.app.work.followUps.find(
      (f) => f.storeId === 'st-bello',
    )!;
    expect(bello).toMatchObject({ firstSaleOn: day(0), verifiedSales: 2 });
    noteVerifiedSale(state, 'st-alhaji-musa', day(0));
    expect(yusuf()).toBe(25);
  });

  it('puts a shop onboarded today into follow-up, due on day 7', async () => {
    const mock = createMockFetch({ now: () => NOW });
    await onboard(mock, ['location', 'kit']);
    await call(mock, 'post', `${OB}/finish`, {}, 'fin', AGENT);
    const list = (await get(mock, '/v1/field/follow-ups')).body;
    expect(list.noSaleYet[list.noSaleYet.length - 1]).toMatchObject({
      shopName: 'Mararaba Mini Mart',
      day: 0,
      nextVisitOn: day(7),
      productsAdded: 20,
    });
  });

  it('submits an audit, and wrong-looking traffic opens a fraud case', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const audits = (await get(mock, '/v1/field/audits')).body.items;
    expect(audits.map((a: { id: string }) => a.id)).toEqual([
      'au-halima',
      'au-garki',
      'au-kubwa',
    ]);
    const path = '/v1/field/audits/au-garki';
    expect(
      (await send(mock, path, { ...AUDIT, photoUrls: [] }, 'a1')).status,
    ).toBe(400);
    const done = await send(
      mock,
      path,
      { ...AUDIT, realTraffic: false, note: 'Shop was closed at noon.' },
      'a2',
    );
    expect(done.body).toMatchObject({
      status: 'done',
      result: { realTraffic: false },
    });
    expect((await send(mock, path, AUDIT, 'a3')).status).toBe(409);
    const cases = (await get(mock, '/v1/ops/fraud-cases', FRAUD)).body.items;
    expect(
      cases.find((c: { storeId: string }) => c.storeId === 'st-garki').flags[0],
    ).toMatchObject({ rule: 'field_audit' });
    expect(
      (await get(mock, '/v1/ops/field/agents/fa-yusuf', ADMIN)).body.auditsDone,
    ).toBe(7);
    expect(
      (await send(mock, '/v1/field/audits/au-none', AUDIT, 'a4')).status,
    ).toBe(404);
  });

  it('shows a supervisor their team and lets them book a ride-along', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const team = (await get(mock, '/v1/field/team', SUPERVISOR)).body;
    expect(team).toMatchObject({
      supervisorName: 'Halima Danjuma',
      areas: ['Nyanya', 'Karu', 'Kubwa'],
    });
    expect(team.agents).toHaveLength(4);
    expect(
      (await get(mock, '/v1/field/team/fa-sani', SUPERVISOR)).body,
    ).toMatchObject({ activatedBps: 5294 });
    expect((await get(mock, '/v1/field/team', AGENT)).status).toBe(403);
    expect((await get(mock, '/v1/me', SUPERVISOR)).body.roles).toEqual([
      'field_supervisor',
    ]);
    const booked = await send(
      mock,
      '/v1/ops/field/agents/fa-sani/ride-along',
      { on: day(1) },
      'r1',
      SUPERVISOR,
    );
    expect(booked.body.rideAlong).toEqual({
      on: day(1),
      supervisorName: 'Halima Danjuma',
    });
    expect(
      (await get(mock, '/v1/ops/audit-log', ADMIN)).body.items[0],
    ).toMatchObject({
      actorName: 'Halima Danjuma',
      action: 'field.ride_along',
    });
    expect(
      (
        await send(
          mock,
          '/v1/ops/field/agents/fa-sani/ride-along',
          { on: day(1) },
          'r2',
          AGENT,
        )
      ).status,
    ).toBe(403);
  });

  it("shows a city manager their own city's field month and hubs only", async () => {
    const mock = createMockFetch({ now: () => NOW });
    expect(
      (await get(mock, '/v1/ops/field?city=abuja', CITY_MANAGER)).body,
    ).toMatchObject({ city: 'abuja', onboarded: 115 });
    expect(
      (await get(mock, '/v1/ops/field?city=kano', CITY_MANAGER)).status,
    ).toBe(403);
    const hubs = (
      await get(mock, '/v1/ops/field/hubs?city=kaduna', CITY_MANAGER)
    ).body.items;
    expect(hubs.map((h: { name: string }) => h.name)).toEqual([
      'Nyanya hub',
      'Kubwa hub',
    ]);
    expect((await get(mock, '/v1/ops/cities', CITY_MANAGER)).status).toBe(403);
  });
});

describe('sign-in and how a sale was paid', () => {
  it('signs a registered phone in with its code and returns a working token', async () => {
    const mock = createMockFetch({ now: () => NOW, signedIn: false });
    const ask = (body: unknown, key: string) =>
      call(mock, 'post', '/v1/auth/codes', body, key, '');
    expect((await ask({ phone: '+2348030000001' }, 's1')).body).toEqual({
      sentTo: '+234803****001',
    });
    expect((await ask({ phone: '08030000001' }, 's2')).status).toBe(400);
    expect((await ask({ phone: '+2348099999999' }, 's3')).body.error).toBe(
      'not_registered',
    );
    const signIn = (code: string, key: string) =>
      call(
        mock,
        'post',
        '/v1/auth/sessions',
        { phone: '+2348030000001', code },
        key,
        '',
      );
    expect((await signIn('111111', 's4')).body.error).toBe('wrong_code');
    const session = (await signIn(SAMPLE_PHONE_CODE, 's5')).body;
    expect(session).toMatchObject({
      token: MERCHANT,
      me: { name: 'Musa Abdullahi' },
    });
    const staff = await call(
      mock,
      'post',
      '/v1/auth/sessions',
      { phone: '+2348030000014', code: SAMPLE_PHONE_CODE },
      's6',
      '',
    );
    expect(staff.body.token).toBe(ADMIN);
    expect(
      (await call(mock, 'get', '/v1/me', undefined, 'k', MERCHANT)).status,
    ).toBe(401);
  });

  it('keeps how the customer paid, and refuses anything else', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const path = '/v1/stores/st-alhaji-musa/sales';
    const pos = await call(
      mock,
      'post',
      path,
      { ...SALE, paymentMethod: 'pos' },
      'p1',
    );
    expect(pos.body.paymentMethod).toBe('pos');
    const none = await call(
      mock,
      'post',
      path,
      { ...SALE, clientSaleId: 'phone-sale-0002' },
      'p2',
    );
    expect(none.body.paymentMethod).toBeNull();
    const card = {
      ...SALE,
      clientSaleId: 'phone-sale-0003',
      paymentMethod: 'card',
    };
    expect((await call(mock, 'post', path, card, 'p3')).status).toBe(400);
  });
});

describe("the shop's own prices and stock", () => {
  it('updates an offer, adds a catalogue product, and sells a product still in review', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const put = (
      productId: string,
      body: unknown,
      key: string,
      token = MERCHANT,
    ) =>
      call(
        mock,
        'put',
        `/v1/stores/st-alhaji-musa/offers/${productId}`,
        body,
        key,
        token,
      );
    const malt = await put('p-malt', { priceKobo: 65000, stock: 40 }, 'o1');
    expect(malt.body).toMatchObject({
      priceKobo: 65000,
      stock: 40,
      hidden: false,
      lastConfirmedAt: NOW.toISOString(),
    });
    expect((await put('p-malt', { priceKobo: 0, stock: 4 }, 'o2')).status).toBe(
      400,
    );
    expect(
      (await put('p-malt', { priceKobo: 650.5, stock: 4 }, 'o3')).status,
    ).toBe(400);
    expect(
      (await put('p-none', { priceKobo: 100, stock: 1 }, 'o4')).status,
    ).toBe(404);
    expect(
      (await put('p-malt', { priceKobo: 100, stock: 1 }, 'o5', SHOPPER)).status,
    ).toBe(403);
    const submitted = await call(
      mock,
      'post',
      '/v1/catalogue/submissions',
      {
        clientSubmissionId: 'phone-sub-0009',
        brand: 'Golden Penny',
        name: 'Groundnut oil',
        size: '75cl',
        category: 'Cooking oil',
        gtin: null,
      },
      'o6',
    );
    const added = await put(
      submitted.body.id,
      { priceKobo: 180000, stock: 12 },
      'o7',
    );
    expect(added.body.product).toMatchObject({ status: 'in_review' });
    const offers = (
      await call(mock, 'get', '/v1/stores/st-alhaji-musa/offers?q=groundnut')
    ).body.items;
    expect(offers.map((o: { stock: number }) => o.stock)).toEqual([12]);
  });
});

describe('typed client', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('switches between mock and live with one setting', () => {
    expect(apiMode(undefined)).toBe('mock');
    expect(apiMode('mock')).toBe('mock');
    expect(apiMode('live')).toBe('live');
    expect(() => apiMode('staging')).toThrow(RangeError);
    expect(() => createApi({ mode: 'live' })).toThrow(/baseUrl/);
  });

  it('calls the mock with types and adds an idempotency key to every write', async () => {
    const api = createApi({
      mode: 'mock',
      mock: { now: () => NOW },
      newKey: () => 'generated-key-1',
    });
    const me = await api.GET('/v1/me');
    expect(me.data?.name).toBe('Musa Abdullahi');
    const saved = await api.PUT('/v1/me/language', {
      params: { header: { 'Idempotency-Key': 'caller-key-1' } },
      body: { language: 'ha' },
    });
    expect(saved.data?.language).toBe('ha');
    const store = await api.GET('/v1/stores/{storeId}', {
      params: { path: { storeId: 'st-dala' } },
    });
    expect(store.data?.city).toBe('kano');
    const missing = await api.GET('/v1/stores/{storeId}', {
      params: { path: { storeId: 'nope' } },
    });
    expect(missing.error?.error).toBe('not_found');
  });

  it('sends live requests to the base URL with the token and a generated key', async () => {
    const seen: Request[] = [];
    vi.stubGlobal('fetch', async (request: Request) => {
      seen.push(request);
      return new Response(
        JSON.stringify({
          id: 'u',
          phone: '+2348030000001',
          name: 'n',
          roles: [],
          language: 'en',
          storeIds: [],
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    });
    const api = createApi({
      mode: 'live',
      baseUrl: 'https://api.chappi.store',
      token: () => 'tkn',
      newKey: () => 'generated-key-2',
    });
    // The contract requires the header; a cast shows the client fills it in when a caller omits it.
    await api.PUT('/v1/me/language', { body: { language: 'en' } } as never);
    expect(seen[0].url).toBe('https://api.chappi.store/v1/me/language');
    expect(seen[0].headers.get('Idempotency-Key')).toBe('generated-key-2');
    expect(seen[0].headers.get('Authorization')).toBe('Bearer tkn');
  });
});

describe('schema checker', () => {
  it('reports what does not match', () => {
    const offer = { $ref: '#/components/schemas/Offer' };
    expect(problems({ storeId: 's' }, offer, root)).toContain(
      '$.product: missing',
    );
    const wrong = { ...seed(NOW).offers[0], priceKobo: 12.5, extra: true };
    expect(problems(wrong, offer, root)).toEqual([
      '$.priceKobo: expected integer, got number',
      '$.extra: not in contract',
    ]);
    expect(problems('x', { $ref: '#/components/schemas/Nope' }, root)).toEqual([
      '$: unknown schema #/components/schemas/Nope',
    ]);
    expect(problems(-1, { type: 'integer', minimum: 0 }, root)).toEqual([
      '$: below 0',
    ]);
    expect(
      problems(
        'zz',
        { type: 'string', enum: ['a'], pattern: '^a$', maxLength: 1 },
        root,
      ),
    ).toHaveLength(3);
  });
});

describe('field photos', () => {
  it('stores only JPEGs within the size limit, and only for the field team', async () => {
    const api = createApi({ mode: 'mock', token: () => AGENT });
    const send = (dataBase64: string) =>
      api.POST('/v1/photos', {
        params: {
          header: {
            'Idempotency-Key': `photo-${dataBase64.length}-${dataBase64.slice(0, 6)}`,
          },
        },
        body: { contentType: 'image/jpeg', dataBase64 },
      });
    expect((await send('/9j/4AAQSkZJRg==')).data).toMatchObject({ bytes: 10 });
    expect((await send('iVBORw0KGgo=')).response.status).toBe(400); // a PNG
    const tooBig = `/9j/${'A'.repeat(Math.ceil((params.PHOTO_MAX_BYTES * 4) / 3))}`;
    expect(
      (await send(tooBig.slice(0, tooBig.length - (tooBig.length % 4))))
        .response.status,
    ).toBe(400);
    const shop = createApi({ mode: 'mock', token: () => 'mock-merchant' });
    const refused = await shop.POST('/v1/photos', {
      params: { header: { 'Idempotency-Key': 'photo-from-shop' } },
      body: { contentType: 'image/jpeg', dataBase64: '/9j/4AAQSkZJRg==' },
    });
    expect(refused.response.status).toBe(403);
  });
});

describe('reachOrGiveUp', () => {
  const request = () =>
    new Request('https://api.chappi.test/v1/auth/codes', { method: 'POST' });

  it('passes a normal answer through', async () => {
    const response = await reachOrGiveUp(
      request(),
      async () => new Response('{}', { status: 202 }),
    );
    expect(response.status).toBe(202);
  });

  it('turns a lost connection into a 503 answer', async () => {
    const response = await reachOrGiveUp(request(), async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe(UNREACHABLE);
  });

  it('gives up on a call past the time limit and cancels it', async () => {
    let aborted = false;
    const response = await reachOrGiveUp(
      request(),
      (_, init) =>
        new Promise<Response>(() => {
          init?.signal?.addEventListener('abort', () => (aborted = true));
        }),
      20,
    );
    expect(response.status).toBe(503);
    expect(aborted).toBe(true);
  });
});
