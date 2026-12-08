// How a person's memberships become the roles the apps and the gateway use (the Role enum in
// packages/contracts). Everyone signed in with a phone is also a shopper.
const MEMBERSHIP_ROLES: Record<string, string> = {
  owner: 'merchant_owner',
  store_manager: 'merchant_staff',
  cashier: 'merchant_staff',
  brand_admin: 'brand',
  brand_member: 'brand',
  brand_finance: 'brand',
  agency: 'brand',
  supplier_admin: 'distributor',
  supplier_member: 'distributor',
  ops_catalogue: 'ops_catalogue',
  ops_field: 'field_agent',
  ops_field_supervisor: 'field_supervisor',
  ops_city_manager: 'city_manager',
  ops_risk: 'ops_fraud',
  ops_finance: 'ops_finance',
  ops_support: 'ops_support',
  ops_admin: 'ops_admin',
};

export function rolesFor(hasPhone: boolean, memberships: { role: string }[]): string[] {
  const roles = new Set<string>(hasPhone ? ['shopper'] : []);
  for (const membership of memberships) {
    const role = MEMBERSHIP_ROLES[membership.role];
    if (role) roles.add(role);
  }
  return [...roles];
}
