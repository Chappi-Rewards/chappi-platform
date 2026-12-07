// The console's sections, each shown only to roles whose actions include one it needs.
// Sections arrive as they are built; the design's others follow in later U03 tasks.
export const SECTIONS = [
  { href: '/merchants', key: 'ops.nav.merchants', needs: ['view_merchants'] },
  { href: '/shoppers', key: 'ops.nav.shoppers', needs: ['view_shoppers'] },
  { href: '/catalogue', key: 'ops.nav.catalogue', needs: ['review_catalogue'] },
  {
    href: '/fraud',
    key: 'ops.nav.fraud',
    needs: ['hold_and_claw_back', 'decide_fraud_actions'],
  },
  { href: '/finance', key: 'ops.nav.finance', needs: ['approve_payout_runs'] },
  { href: '/support', key: 'ops.nav.support', needs: ['answer_support'] },
  { href: '/field', key: 'ops.nav.field', needs: [] },
  { href: '/cities', key: 'ops.nav.cities', needs: [] },
  { href: '/audit-log', key: 'ops.nav.auditLog', needs: ['read_audit_log'] },
  { href: '/settings', key: 'ops.nav.settings', needs: [] },
] as const;

export type Section = (typeof SECTIONS)[number];

// A section that needs nothing is open to every ops role.
export function sectionsFor(can: (action: string) => boolean): Section[] {
  return SECTIONS.filter(
    (s) => s.needs.length === 0 || (s.needs as readonly string[]).some(can),
  );
}
