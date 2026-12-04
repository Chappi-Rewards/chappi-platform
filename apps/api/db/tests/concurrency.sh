#!/usr/bin/env bash
# Proves points cannot be overspent by simultaneous requests.
# A shopper holds 100 points. 20 sessions each try to spend 10 at the same time,
# each holding its lock for 200 ms to force contention. Exactly 10 must succeed.
# Usage: ADMIN_URL=postgres://user:pass@host/postgres ./tests/concurrency.sh
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
: "${ADMIN_URL:?set ADMIN_URL}"
db="chappi_conc_$$"; base="${ADMIN_URL%/*}"; url="$base/$db"
psql "$ADMIN_URL" -X -q -c "create database $db"
trap 'psql "$ADMIN_URL" -X -q -c "drop database if exists $db with (force)"' EXIT
DATABASE_URL="$url" "$here/migrate.sh" >/dev/null 2>&1

S=11111111-1111-7111-8111-111111111111   # shopper
M=22222222-2222-7222-8222-222222222222   # store
psql "$url" -X -q -v ON_ERROR_STOP=1 <<SQL
insert into ledger.accounts (owner_type, owner_id, purpose, normal_side) values
  ('shopper', '$S', 'points_launch_funded', 'credit'),
  ('merchant', '$M', 'merchant_payable', 'credit');
do \$\$
declare t uuid; pts uuid; budget uuid;
begin
  select id into pts from ledger.accounts where owner_id = '$S';
  select id into budget from ledger.accounts where purpose = 'launch_budget';
  insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('migration', 'seed-100', now()) returning id into t;
  insert into ledger.entries (transaction_id, account_id, amount_kobo) values (t, budget, 10000), (t, pts, -10000);
  insert into ledger.point_lots (shopper_user_id, account_id, funder_type, source_transaction_id, points_initial, points_remaining, earned_at, expires_at)
    values ('$S', pts, 'chappi_launch', t, 100, 100, now(), now() + interval '12 months');
end \$\$;
SQL

spend_sql="do \$\$
declare t uuid; pts uuid; merch uuid;
begin
  select id into pts from ledger.accounts where owner_id = '$S';
  select id into merch from ledger.accounts where owner_id = '$M';
  insert into ledger.transactions (kind, idempotency_key, occurred_at)
    values ('redemption', 'spend-' || gen_random_uuid(), now()) returning id into t;
  perform ledger.spend_points('$S', 10, t);
  perform pg_sleep(0.2);
  insert into ledger.entries (transaction_id, account_id, amount_kobo) values (t, pts, 1000), (t, merch, -1000);
end \$\$;"

ok=0; fail=0; pids=()
for i in $(seq 1 20); do
  ( psql "$url" -X -q -v ON_ERROR_STOP=1 -c "$spend_sql" >/dev/null 2>&1 && echo ok || echo fail ) > "/tmp/conc_$$_$i" &
  pids+=($!)
done
wait "${pids[@]}"
for i in $(seq 1 20); do [[ "$(cat /tmp/conc_$$_$i)" == ok ]] && ok=$((ok+1)) || fail=$((fail+1)); rm -f "/tmp/conc_$$_$i"; done

read -r remaining consumed balance <<<"$(psql "$url" -X -t -A -F' ' -c "
  select (select points_remaining from ledger.point_lots),
         (select coalesce(sum(points), 0) from ledger.point_lot_consumptions),
         (select balance_kobo from ledger.balances b join ledger.accounts a on a.id = b.account_id where a.owner_id = '$S')")"

echo "succeeded: $ok, refused: $fail, points left: $remaining, points consumed: $consumed, account balance: $balance kobo"
if [[ $ok -eq 10 && $fail -eq 10 && $remaining -eq 0 && $consumed -eq 100 && $balance -eq 0 ]]; then
  echo "PASS  points: 20 simultaneous spends of 10 against 100 points, exactly 10 succeed, nothing overspent"
else
  echo "FAIL  concurrency"; exit 1
fi
