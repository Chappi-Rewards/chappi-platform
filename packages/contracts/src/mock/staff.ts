import type { Seed } from './fixtures.js';
import {
  error,
  ok,
  type Context,
  type Handler,
  type Reply,
  type S,
} from './reply.js';

// Shop staff and shop devices in the mock, kept beside the seed for each mock instance. Every
// staff PIN is accepted except 0000, which the mock treats as wrong. The device secret is not
// checked, as the mock does not see headers.
type Member = S['StaffMember'] & { storeId: string; fullPhone: string };

interface StaffBook {
  staff: Map<string, Member[]>;
  devices: Map<string, string>;
  next: number;
}

const books = new WeakMap<Seed, StaffBook>();

function book(state: Seed): StaffBook {
  let found = books.get(state);
  if (!found) {
    found = { staff: new Map(), devices: new Map(), next: 1 };
    books.set(state, found);
  }
  return found;
}

function owner(ctx: Context): Reply | null {
  const { storeId } = ctx.params;
  if (!ctx.state.stores.some((s) => s.id === storeId))
    return error(404, 'not_found', 'No such store');
  if (ctx.user !== 'merchant' || !ctx.state.me.storeIds.includes(storeId))
    return error(403, 'owner_only', 'Only the shop owner can do this');
  return null;
}

const staffOf = (ctx: Context, storeId: string) =>
  book(ctx.state).staff.get(storeId) ?? [];
const publicStaff = (member: Member): S['StaffMember'] => ({
  userId: member.userId,
  name: member.name,
  role: member.role,
  phone: member.phone,
});

export const staffHandlers: Record<string, Handler> = {
  registerShopDevice: (ctx) => {
    const denied = owner(ctx);
    if (denied) return denied;
    const b = book(ctx.state);
    const deviceId = `dev-${b.next++}`;
    b.devices.set(deviceId, ctx.params.storeId);
    return ok({ deviceId, deviceSecret: `secret-${deviceId}` }, 201);
  },

  revokeShopDevice: (ctx) => {
    const denied = owner(ctx);
    if (denied) return denied;
    const b = book(ctx.state);
    if (b.devices.get(ctx.params.deviceId) !== ctx.params.storeId)
      return error(404, 'not_found', 'No such device');
    b.devices.delete(ctx.params.deviceId);
    return ok({ revoked: true });
  },

  listStoreStaff: (ctx) =>
    owner(ctx) ??
    ok({ staff: staffOf(ctx, ctx.params.storeId).map(publicStaff) }),

  addStoreStaff: (ctx) => {
    const denied = owner(ctx);
    if (denied) return denied;
    const input = (ctx.body ?? {}) as Partial<S['NewStaff']>;
    if (
      typeof input.phone !== 'string' ||
      !/^\+234[0-9]{10}$/.test(input.phone)
    )
      return error(
        400,
        'invalid_phone',
        'Give the phone as +234 and 10 digits',
      );
    if (typeof input.name !== 'string' || !input.name.trim())
      return error(400, 'invalid_name', 'Give a name of up to 80 characters');
    if (input.role !== 'cashier' && input.role !== 'store_manager')
      return error(400, 'invalid_role', 'Role is store_manager or cashier');
    if (typeof input.pin !== 'string' || !/^[0-9]{4}$/.test(input.pin))
      return error(400, 'invalid_pin', 'The PIN is 4 digits');
    const b = book(ctx.state);
    const list = staffOf(ctx, ctx.params.storeId);
    const phone = `${input.phone.slice(0, 7)}****${input.phone.slice(-3)}`;
    if (list.some((m) => m.phone === phone))
      return error(
        409,
        'already_staff',
        'This phone already works at this shop',
      );
    const member = {
      userId: `staff-${b.next++}`,
      name: input.name.trim(),
      role: input.role,
      phone,
      storeId: ctx.params.storeId,
      fullPhone: input.phone,
    };
    b.staff.set(ctx.params.storeId, [...list, member]);
    return ok(publicStaff(member), 201);
  },

  setStaffPin: (ctx) => {
    const denied = owner(ctx);
    if (denied) return denied;
    const pin = (ctx.body as { pin?: unknown } | null)?.pin;
    if (typeof pin !== 'string' || !/^[0-9]{4}$/.test(pin))
      return error(400, 'invalid_pin', 'The PIN is 4 digits');
    if (
      !staffOf(ctx, ctx.params.storeId).some(
        (m) => m.userId === ctx.params.userId,
      )
    )
      return error(404, 'not_found', 'No such staff member');
    return ok({ pinSet: true });
  },

  removeStoreStaff: (ctx) => {
    const denied = owner(ctx);
    if (denied) return denied;
    const list = staffOf(ctx, ctx.params.storeId);
    if (!list.some((m) => m.userId === ctx.params.userId))
      return error(404, 'not_found', 'No such staff member');
    book(ctx.state).staff.set(
      ctx.params.storeId,
      list.filter((m) => m.userId !== ctx.params.userId),
    );
    return ok({ removed: true });
  },

  listDeviceStaff: (ctx) => {
    const storeId = book(ctx.state).devices.get(ctx.params.deviceId);
    if (!storeId)
      return error(
        401,
        'unknown_device',
        'This device is not registered to a shop',
      );
    return ok({ storeId, staff: staffOf(ctx, storeId).map(publicStaff) });
  },

  // The session acts as the sample merchant's token: the mock has no separate staff user.
  staffSignIn: (ctx) => {
    const input = (ctx.body ?? {}) as Partial<S['StaffSignIn']>;
    const storeId = book(ctx.state).devices.get(String(input.deviceId));
    if (!storeId)
      return error(
        401,
        'unknown_device',
        'This device is not registered to a shop',
      );
    const member = staffOf(ctx, storeId).find((m) => m.userId === input.userId);
    if (!member) return error(404, 'not_found', 'No such staff member');
    if (input.pin === '0000')
      return error(400, 'wrong_pin', 'That PIN is not right');
    return ok(
      {
        token: 'mock-merchant',
        expiresIn: 900,
        refreshToken: 'refresh:mock-merchant',
        me: {
          id: member.userId,
          phone: member.fullPhone,
          name: member.name,
          roles: ['merchant_staff'],
          language: null,
          storeIds: [storeId],
        },
      },
      201,
    );
  },
};
