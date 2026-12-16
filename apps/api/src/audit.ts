import type { PoolClient } from 'pg';
import type { Caller } from './gateway.js';

// Every action a person takes in the Ops console, Brand Hub or Supplier portal (audit.audit_log,
// append-only). Written in the same transaction as the change it records.
export async function recordAudit(
  client: PoolClient,
  entry: {
    actor: Caller;
    action: string;
    entity: { schema: string; table: string; id: string };
    reason: string;
    before?: unknown;
    after?: unknown;
  },
): Promise<void> {
  const role = entry.actor.roles.find((r) => r.startsWith('ops_')) ?? entry.actor.roles[0] ?? 'unknown';
  await client.query(
    `INSERT INTO audit.audit_log (actor_user_id, actor_role, action, entity_schema, entity_table, entity_id, reason,
            before_state, after_state)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      entry.actor.id,
      role,
      entry.action,
      entry.entity.schema,
      entry.entity.table,
      entry.entity.id,
      entry.reason,
      entry.before === undefined ? null : JSON.stringify(entry.before),
      entry.after === undefined ? null : JSON.stringify(entry.after),
    ],
  );
}
