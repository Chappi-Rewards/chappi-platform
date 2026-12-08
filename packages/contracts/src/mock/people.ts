import { CATALOGUE_REVIEW_HOURS } from '../../../config/params.js';
import { monthFigures } from './ledger.js';
import { allowed, audit, note, type OpsRole } from './ops.js';
import {
  error,
  ok,
  page,
  type Context,
  type Handler,
  type Reply,
  type S,
} from './reply.js';

// What ops knows about each store beyond the store record. Sample values.
export interface StoreProfile {
  ownerName: string;
  phoneLast4: string;
  identityStatus: S['OpsMerchant']['identityStatus'];
  status: S['MerchantStatus'];
  joinedOn: string;
  notes: S['OpsNoteEntry'][];
}

export const SAMPLE_PROFILES: Record<string, StoreProfile> = {
  'st-alhaji-musa': {
    ownerName: 'Musa Abdullahi',
    phoneLast4: '0001',
    identityStatus: 'verified',
    status: 'active',
    joinedOn: '2026-08-03',
    notes: [],
  },
  'st-barka': {
    ownerName: 'Garba Bello',
    phoneLast4: '0021',
    identityStatus: 'pending',
    status: 'active',
    joinedOn: '2026-11-28',
    notes: [],
  },
  'st-dala': {
    ownerName: 'Usman Danjuma',
    phoneLast4: '0031',
    identityStatus: 'verified',
    status: 'active',
    joinedOn: '2026-09-15',
    notes: [],
  },
};

export interface Submission {
  clientSubmissionId: string;
  productId: string;
  storeId: string;
  submittedBy: string;
  submittedAt: string;
  decision: S['CatalogueSubmission']['decision'];
  reason: string | null;
  mergedInto: string | null;
}

export function sampleSubmissions(now: Date): Submission[] {
  return [
    {
      clientSubmissionId: 'seed-tomato',
      productId: 'p-tomato',
      storeId: 'st-alhaji-musa',
      submittedBy: 'u-alhaji-musa',
      submittedAt: new Date(now.getTime() - 2 * 86_400_000).toISOString(),
      decision: 'waiting',
      reason: null,
      mergedInto: null,
    },
  ];
}

const ALL: OpsRole[] = ['ops_support', 'ops_fraud', 'ops_finance', 'ops_admin'];
const REVIEWERS: OpsRole[] = ['ops_support', 'ops_admin'];

function merchantRow(ctx: Context, store: S['Store']): S['OpsMerchant'] {
  const p = ctx.state.storeProfiles[store.id];
  return {
    storeId: store.id,
    name: store.name,
    ownerName: p.ownerName,
    phoneLast4: p.phoneLast4,
    city: store.city,
    area: store.area,
    plan: store.plan,
    identityStatus: p.identityStatus,
    status: p.status,
    joinedOn: p.joinedOn,
    openCases: ctx.state.cases.filter(
      (c) =>
        c.storeId === store.id &&
        (c.status === 'open' || c.status === 'holding'),
    ).length,
  };
}

function profile(ctx: Context, store: S['Store']): S['OpsMerchantProfile'] {
  const figures = monthFigures(ctx, store.id);
  return {
    merchant: merchantRow(ctx, store),
    landmark: store.landmark,
    monthSalesKobo: figures.monthSalesKobo,
    monthFeesKobo: figures.monthFeesKobo,
    monthFeeCapKobo: figures.monthFeeCapKobo,
    creditOwedKobo: ctx.state.me.storeIds.includes(store.id)
      ? ctx.state.credit.owedKobo
      : 0,
    cases: ctx.state.cases
      .filter((c) => c.storeId === store.id)
      .map((c) => c.id),
    notes: [...ctx.state.storeProfiles[store.id].notes].reverse(),
  };
}

function withStore(
  ctx: Context,
  roles: OpsRole[],
  act: (store: S['Store']) => Reply,
): Reply {
  const refused = allowed(ctx, roles);
  if (refused) return refused;
  const store = ctx.state.stores.find((s) => s.id === ctx.params.storeId);
  return store ? act(store) : error(404, 'not_found', 'No such store');
}

const opsName = (ctx: Context) => ctx.state.opsUsers[ctx.user as OpsRole].name;

function submissionView(
  ctx: Context,
  sub: Submission,
  product: S['Product'],
): S['CatalogueSubmission'] {
  return {
    product,
    submittedBy: sub.submittedBy,
    storeName: ctx.state.stores.find((s) => s.id === sub.storeId)!.name,
    submittedAt: sub.submittedAt,
    decision: sub.decision,
    reason: sub.reason,
    mergedInto: sub.mergedInto,
    overdue:
      sub.decision === 'waiting' &&
      ctx.now.getTime() - Date.parse(sub.submittedAt) >
        CATALOGUE_REVIEW_HOURS * 3_600_000,
    possibleDuplicates: [],
  };
}

function waitingSubmission(
  ctx: Context,
): { sub: Submission; product: S['Product'] } | Reply {
  const refused = allowed(ctx, REVIEWERS);
  if (refused) return refused;
  const sub = ctx.state.submissions.find(
    (s) => s.productId === ctx.params.productId,
  );
  const product = ctx.state.products.find((p) => p.id === ctx.params.productId);
  if (!sub) return error(404, 'not_found', 'No such submission');
  if (sub.decision !== 'waiting')
    return error(409, `submission_${sub.decision}`, `Already ${sub.decision}`);
  if (!product) return error(404, 'not_found', 'No such product');
  return { sub, product };
}

export const peopleHandlers: Record<string, Handler> = {
  listOpsMerchants: (ctx) => {
    const refused = allowed(ctx, ALL);
    if (refused) return refused;
    const words = (ctx.query.get('q') ?? '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const city = ctx.query.get('city');
    const rows = ctx.state.stores
      .map((s) => merchantRow(ctx, s))
      .filter((m) => !city || m.city === city)
      .filter((m) =>
        words.every((w) =>
          `${m.name} ${m.ownerName} ${m.area}`.toLowerCase().includes(w),
        ),
      );
    return ok(page(rows, ctx.query));
  },

  getOpsMerchant: (ctx) =>
    withStore(ctx, ALL, (store) => ok(profile(ctx, store))),

  addMerchantNote: (ctx) =>
    withStore(ctx, ALL, (store) => {
      const text = note(ctx);
      if (!text) return error(400, 'note_required', 'Write the note');
      ctx.state.storeProfiles[store.id].notes.push({
        text,
        authorName: opsName(ctx),
        at: ctx.now.toISOString(),
      });
      audit(ctx, 'merchant.note', store.id, text);
      return ok(profile(ctx, store));
    }),

  setMerchantStatus: (ctx) =>
    withStore(ctx, ['ops_fraud', 'ops_admin'], (store) => {
      const input = ctx.body as S['MerchantStatusChange'] | null;
      const text = note(ctx);
      if (
        !text ||
        (input?.status !== 'active' && input?.status !== 'suspended')
      ) {
        return error(
          400,
          'invalid_status',
          'Choose active or suspended and give a note',
        );
      }
      const p = ctx.state.storeProfiles[store.id];
      if (p.status === input.status)
        return error(
          409,
          `already_${input.status}`,
          `The store is already ${input.status}`,
        );
      p.status = input.status;
      p.notes.push({
        text: `${input.status === 'suspended' ? 'Suspended' : 'Reinstated'}: ${text}`,
        authorName: opsName(ctx),
        at: ctx.now.toISOString(),
      });
      audit(ctx, `merchant.${input.status}`, store.id, text);
      return ok(profile(ctx, store));
    }),

  findOpsShoppers: (ctx) => {
    const refused = allowed(ctx, ALL);
    if (refused) return refused;
    const phone = ctx.query.get('phone') ?? '';
    if (!/^\+234[0-9]{10}$/.test(phone))
      return error(400, 'invalid_phone', 'Search by a +234 number');
    const s = ctx.state.shopper;
    const items =
      s.phone === phone
        ? [
            {
              shopperId: s.id,
              name: s.name,
              phoneLast4: s.phone.slice(-4),
              points: s.points,
              language: s.language,
              joinedOn: '2026-03-14',
            },
          ]
        : [];
    return ok({ items });
  },

  getShopperPointsHistory: (ctx) => {
    const refused = allowed(ctx, ALL);
    if (refused) return refused;
    const s = ctx.state.shopper;
    if (ctx.params.shopperId !== s.id)
      return error(404, 'not_found', 'No such shopper');
    const storeName = (id: string) =>
      ctx.state.stores.find((x) => x.id === id)?.name ?? null;
    const items: S['PointsMovement'][] = [
      {
        at: ctx.state.shopperOpenedAt,
        kind: 'opening_balance',
        points: ctx.state.shopperOpeningPoints,
        storeName: null,
        reference: null,
      },
    ];
    for (const sale of ctx.state.sales.filter(
      (x) => x.shopperId === s.id && x.status === 'verified',
    )) {
      const ref = {
        at: sale.recordedAt,
        storeName: storeName(sale.storeId),
        reference: sale.id,
      };
      if (sale.pointsRedeemed)
        items.push({ ...ref, kind: 'redeemed', points: -sale.pointsRedeemed });
      if (sale.pointsEarned)
        items.push({ ...ref, kind: 'earned', points: sale.pointsEarned });
      if (sale.brandPointsEarned)
        items.push({
          ...ref,
          kind: 'brand_earned',
          points: sale.brandPointsEarned,
        });
    }
    for (const { owner, purchase } of ctx.state.billPurchases) {
      if (owner === s.id && purchase.pointsUsed) {
        items.push({
          at: purchase.createdAt,
          kind: 'bill_purchase',
          points: -purchase.pointsUsed,
          storeName: null,
          reference: purchase.id,
        });
      }
    }
    return ok({ shopperId: s.id, balance: s.points, items: items.reverse() });
  },

  requestMyData: (ctx) => {
    if (ctx.user !== 'shopper')
      return error(403, 'forbidden', 'Only a shopper can ask for their data');
    const kind = (ctx.body as S['NewDataRequest'] | null)?.kind;
    if (kind !== 'access' && kind !== 'deletion')
      return error(400, 'invalid_kind', 'Ask for access or deletion');
    const shopperId = ctx.state.shopper.id;
    if (
      ctx.state.dataRequests.some(
        (r) =>
          r.shopperId === shopperId &&
          r.kind === kind &&
          r.status === 'received',
      )
    ) {
      return error(
        409,
        'already_requested',
        'This request is already being handled',
      );
    }
    const request: S['DataRequest'] = {
      id: `data-${ctx.state.dataRequests.length + 1}`,
      shopperId,
      kind,
      status: 'received',
      requestedAt: ctx.now.toISOString(),
      completedAt: null,
      note: null,
    };
    ctx.state.dataRequests.push(request);
    return ok(request, 201);
  },

  listDataRequests: (ctx) => {
    const refused = allowed(ctx, ['ops_support', 'ops_admin']);
    if (refused) return refused;
    const open = ctx.state.dataRequests.filter((r) => r.status === 'received');
    const done = ctx.state.dataRequests
      .filter((r) => r.status === 'completed')
      .reverse();
    return ok({ items: [...open, ...done] });
  },

  completeDataRequest: (ctx) => {
    const refused = allowed(ctx, ['ops_support', 'ops_admin']);
    if (refused) return refused;
    const request = ctx.state.dataRequests.find(
      (r) => r.id === ctx.params.requestId,
    );
    if (!request) return error(404, 'not_found', 'No such request');
    if (request.status === 'completed')
      return error(409, 'already_completed', 'Already done');
    const text = note(ctx);
    if (!text)
      return error(400, 'note_required', 'Say what was sent or deleted');
    request.status = 'completed';
    request.completedAt = ctx.now.toISOString();
    request.note = text;
    audit(ctx, `data_request.${request.kind}`, request.id, text);
    return ok(request);
  },

  submitProduct: (ctx) => {
    if (ctx.user !== 'merchant')
      return error(403, 'forbidden', 'Only a store can add a product');
    const input = ctx.body as S['NewProductSubmission'] | null;
    const storeId = ctx.state.me.storeIds[0];
    const existing = ctx.state.submissions.find(
      (s) =>
        s.clientSubmissionId === input?.clientSubmissionId &&
        s.storeId === storeId,
    );
    if (existing)
      return ok(
        ctx.state.products.find((p) => p.id === existing.productId) ?? null,
      );
    if (
      !input ||
      !input.clientSubmissionId ||
      !input.brand ||
      !input.name ||
      !input.size ||
      !input.category
    ) {
      return error(
        400,
        'invalid_product',
        'Give the brand, name, size and category',
      );
    }
    if (input.gtin !== null && !/^[0-9]{8,14}$/.test(input.gtin ?? ''))
      return error(400, 'invalid_barcode', 'Not a GTIN');
    if (input.gtin && ctx.state.products.some((p) => p.gtin === input.gtin)) {
      return error(
        409,
        'already_in_catalogue',
        'This barcode is already in the catalogue',
      );
    }
    const product: S['Product'] = {
      id: `p-sub-${ctx.state.submissions.length + 1}`,
      gtin: input.gtin,
      brand: input.brand.trim(),
      name: input.name.trim(),
      size: input.size.trim(),
      category: input.category.trim(),
      photoUrl: input.photoUrl ?? null,
      status: 'in_review',
    };
    ctx.state.products.push(product);
    ctx.state.submissions.push({
      clientSubmissionId: input.clientSubmissionId,
      productId: product.id,
      storeId,
      submittedBy: ctx.state.me.id,
      submittedAt: ctx.now.toISOString(),
      decision: 'waiting',
      reason: null,
      mergedInto: null,
    });
    return ok(product, 201);
  },

  listCatalogueSubmissions: (ctx) => {
    const refused = allowed(ctx, REVIEWERS);
    if (refused) return refused;
    const items = ctx.state.submissions
      .filter((s) => s.decision === 'waiting')
      .map((s) =>
        submissionView(
          ctx,
          s,
          ctx.state.products.find((p) => p.id === s.productId)!,
        ),
      );
    return ok({ items });
  },

  approveCatalogueSubmission: (ctx) => {
    const found = waitingSubmission(ctx);
    if ('status' in found && 'body' in found) return found;
    const { sub, product } = found as {
      sub: Submission;
      product: S['Product'];
    };
    const target = (ctx.body as S['SubmissionApproval'] | null)
      ?.mergeIntoProductId;
    if (target) {
      const into = ctx.state.products.find(
        (p) => p.id === target && p.status === 'live',
      );
      if (!into)
        return error(
          400,
          'invalid_merge',
          'Merge into a live catalogue product',
        );
      sub.decision = 'merged';
      sub.mergedInto = into.id;
      ctx.state.products = ctx.state.products.filter(
        (p) => p.id !== product.id,
      );
      audit(ctx, 'catalogue.merge', product.id, `Merged into ${into.id}`);
      return ok(into);
    }
    product.status = 'live';
    sub.decision = 'approved';
    audit(
      ctx,
      'catalogue.approve',
      product.id,
      `${product.brand} ${product.name}`,
    );
    return ok(product);
  },

  rejectCatalogueSubmission: (ctx) => {
    const found = waitingSubmission(ctx);
    if ('status' in found && 'body' in found) return found;
    const { sub, product } = found as {
      sub: Submission;
      product: S['Product'];
    };
    const text = note(ctx);
    if (!text) return error(400, 'note_required', 'Tell the store why');
    sub.decision = 'rejected';
    sub.reason = text;
    ctx.state.products = ctx.state.products.filter((p) => p.id !== product.id);
    audit(ctx, 'catalogue.reject', product.id, text);
    return ok(submissionView(ctx, sub, product));
  },
};
