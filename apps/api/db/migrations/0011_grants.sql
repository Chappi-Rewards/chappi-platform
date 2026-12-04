-- 0011 Grants
-- Each service role reaches only its own schema, plus shared helpers and
-- reference data. The API's login role is a member of every service role
-- while the backend is one application; when a service moves out, its new
-- login role is given only its own service role.
-- Append-only tables are insert and select only, on top of their triggers.

revoke all on schema public from public;

do $$
declare
  m record;
begin
  for m in select * from (values
      ('gateway', 'svc_gateway'), ('identity', 'svc_identity'), ('catalogue', 'svc_catalogue'),
      ('offers', 'svc_offers'), ('verification', 'svc_verification'), ('ledger', 'svc_ledger'),
      ('campaigns', 'svc_campaigns'), ('payments', 'svc_payments'), ('orders', 'svc_orders'),
      ('supply', 'svc_supply'), ('bills', 'svc_bills'), ('risk', 'svc_risk'),
      ('notify', 'svc_notify'), ('credit', 'svc_credit'), ('audit', 'svc_audit')
    ) as t(schema_name, role_name)
  loop
    execute format('revoke all on schema %I from public', m.schema_name);
    execute format('grant usage on schema %I to %I', m.schema_name, m.role_name);
    execute format('grant select, insert, update, delete on all tables in schema %I to %I', m.schema_name, m.role_name);
    execute format('grant usage, select on all sequences in schema %I to %I', m.schema_name, m.role_name);
    execute format('grant execute on all functions in schema %I to %I', m.schema_name, m.role_name);
    execute format('alter default privileges in schema %I grant select, insert, update, delete on tables to %I', m.schema_name, m.role_name);
    execute format('alter default privileges in schema %I grant usage, select on sequences to %I', m.schema_name, m.role_name);
    execute format('grant usage on schema platform, reference, extensions to %I', m.role_name);
    execute format('grant select on all tables in schema reference to %I', m.role_name);
    execute format('grant execute on all functions in schema platform to %I', m.role_name);
    execute format('grant %I to chappi_api', m.role_name);
    -- Every service writes to the audit log; none may change it.
    execute format('grant usage on schema audit to %I', m.role_name);
    execute format('grant insert on audit.audit_log to %I', m.role_name);
    -- Analysts read everything except identity data and the idempotency store.
    if m.schema_name not in ('identity', 'gateway') then
      execute format('grant usage on schema %I to chappi_readonly', m.schema_name);
      execute format('grant select on all tables in schema %I to chappi_readonly', m.schema_name);
      execute format('alter default privileges in schema %I grant select on tables to chappi_readonly', m.schema_name);
    end if;
  end loop;
end $$;

grant usage on schema reference, platform to chappi_readonly;
grant select on all tables in schema reference to chappi_readonly;

-- Append-only: no service may update or delete, whatever the triggers say.
revoke update, delete on ledger.entries, ledger.transactions, ledger.point_lot_consumptions,
                        audit.audit_log, identity.consents, offers.stock_movements,
                        risk.case_evidence, credit.data_shares
  from svc_ledger, svc_audit, svc_identity, svc_offers, svc_risk, svc_credit;
revoke delete on verification.sales, verification.sale_qr from svc_verification;

-- Reference data is written only by migrations.
revoke insert, update, delete on all tables in schema reference from public;
