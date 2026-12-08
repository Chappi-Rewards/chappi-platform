import { CATALOGUE_CLAIM_ANNUAL_KOBO } from '../../../config/params.js';
import type { Seed } from './fixtures.js';
import { error, ok, type Context, type Handler, type S } from './reply.js';

// Starter lists and brand claims in the mock. The sample brand (Sunrise Beverages) is the only
// brand; its wallet pays the claim fee on approval. Claims are kept beside each mock's seed.
const claims = new WeakMap<Seed, S['BrandClaim'][]>();
const REVIEWERS = ['ops_support', 'ops_admin'];
const SHOP_TYPES = ['provisions', 'pharmacy', 'bukka', 'beauty', 'other'];

const book = (state: Seed) => {
  let found = claims.get(state);
  if (!found) {
    found = [];
    claims.set(state, found);
  }
  return found;
};

const ownBrand = (ctx: Context) =>
  ctx.user === 'brand' && ctx.params.brandId === ctx.state.brand.id
    ? null
    : error(403, 'not_your_brand', 'You do not work for this brand');

const waiting = (ctx: Context) => {
  if (!REVIEWERS.includes(ctx.user))
    return error(403, 'forbidden', 'Catalogue reviewers only');
  const claim = book(ctx.state).find((c) => c.id === ctx.params.claimId);
  if (!claim) return error(404, 'not_found', 'No such claim');
  if (claim.status !== 'requested')
    return error(409, 'already_decided', 'This claim was already decided');
  return claim;
};

export const claimHandlers: Record<string, Handler> = {
  // The mock's starter list for a provisions shop is its live sample products; others are empty.
  getStarterList: (ctx) => {
    const { shopType } = ctx.params;
    if (!SHOP_TYPES.includes(shopType))
      return error(404, 'not_found', 'No starter list for that shop type');
    const items =
      shopType === 'provisions'
        ? ctx.state.products.filter((p) => p.status === 'live')
        : [];
    return ok({ shopType, items });
  },

  listBrandClaims: (ctx) =>
    ownBrand(ctx) ??
    ok({
      items: book(ctx.state)
        .filter((c) => c.brandId === ctx.params.brandId)
        .reverse(),
    }),

  requestBrandClaim: (ctx) => {
    const denied = ownBrand(ctx);
    if (denied) return denied;
    const productId = (ctx.body as { productId?: unknown } | null)?.productId;
    const product = ctx.state.products.find(
      (p) => p.id === productId && p.status === 'live',
    );
    if (!product) return error(404, 'not_found', 'No such live product');
    const all = book(ctx.state);
    if (all.some((c) => c.productId === product.id && c.status === 'approved'))
      return error(
        409,
        'already_claimed',
        'Another claim on this product is in force',
      );
    if (
      all.some(
        (c) =>
          c.productId === product.id &&
          c.brandId === ctx.params.brandId &&
          c.status === 'requested',
      )
    )
      return error(
        409,
        'already_requested',
        'This brand already asked to claim this product',
      );
    const claim: S['BrandClaim'] = {
      id: `claim-${all.length + 1}`,
      brandId: ctx.params.brandId,
      productId: product.id,
      product,
      status: 'requested',
      validFrom: null,
      validUntil: null,
      reason: null,
    };
    all.push(claim);
    return ok(claim, 201);
  },

  listClaimRequests: (ctx) =>
    REVIEWERS.includes(ctx.user)
      ? ok({ items: book(ctx.state).filter((c) => c.status === 'requested') })
      : error(403, 'forbidden', 'Catalogue reviewers only'),

  approveBrandClaim: (ctx) => {
    const claim = waiting(ctx);
    if ('body' in claim) return claim;
    const wallet = ctx.state.brand.wallet;
    if (wallet.balanceKobo < CATALOGUE_CLAIM_ANNUAL_KOBO)
      return error(
        409,
        'wallet_short',
        'The brand wallet cannot pay the claim fee',
      );
    wallet.balanceKobo -= CATALOGUE_CLAIM_ANNUAL_KOBO;
    const from = ctx.now.toISOString().slice(0, 10);
    claim.status = 'approved';
    claim.validFrom = from;
    claim.validUntil = `${Number(from.slice(0, 4)) + 1}${from.slice(4)}`;
    return ok(claim);
  },

  rejectBrandClaim: (ctx) => {
    const claim = waiting(ctx);
    if ('body' in claim) return claim;
    const note = (ctx.body as { note?: unknown } | null)?.note;
    if (typeof note !== 'string' || !note.trim())
      return error(400, 'note_required', 'Tell the brand why');
    claim.status = 'rejected';
    claim.reason = note.trim();
    return ok(claim);
  },
};
