#!/usr/bin/env bash
# Builds a two-node Patroni cluster on this machine from the production templates, then proves:
# migrations run as the production migrator login, all database checks pass on the cluster,
# backups and WAL archiving work, and a committed ledger transaction survives losing the primary.
# Needs: PostgreSQL 16 + PostGIS, Patroni, etcd, pgBackRest, Ansible, Node.js. Run as root.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; infra="$(cd "$here/../.." && pwd)"
db_pkg="${DB_PKG:-$infra/../../chappi-db}"
W=/tmp/chappi-ha
pass() { echo "PASS  $*"; }; fail() { echo "FAIL  $*"; exit 1; }

cleanup() { [[ -f /tmp/chappi-ha/haproxy.pid ]] && kill "$(cat /tmp/chappi-ha/haproxy.pid)" 2>/dev/null || true; pkill -f "patroni $W" 2>/dev/null || true; pkill -f "etcd --name local" 2>/dev/null || true; sleep 2; }
cleanup; pkill -x etcd 2>/dev/null || true
rm -rf "$W"; mkdir -p "$W/repo" "$W/spool" "$W/log" /var/run/postgresql
chown -R postgres:postgres "$W" /var/run/postgresql

# 1. etcd (one member here; three in production)
nohup etcd --name local --data-dir "$W/etcd" --listen-client-urls http://127.0.0.1:2379 \
  --advertise-client-urls http://127.0.0.1:2379 >"$W/etcd.log" 2>&1 &
for i in $(seq 1 20); do etcdctl --endpoints=127.0.0.1:2379 endpoint health >/dev/null 2>&1 && break; sleep 1; done

# 2. pgBackRest to a local folder (production writes to MTN Object Storage; same commands)
cat > "$W/pgbackrest.conf" <<CONF
[global]
repo1-path=$W/repo
repo1-retention-full=2
repo1-cipher-type=aes-256-cbc
repo1-cipher-pass=local-test-cipher
archive-async=y
spool-path=$W/spool
log-path=$W/log
start-fast=y
compress-type=zst
[chappi]
pg1-path=$W/pg-1
pg1-port=5441
pg2-path=$W/pg-2
pg2-port=5442
CONF
chown postgres:postgres "$W/pgbackrest.conf"

# 3. Render the production Patroni template for both nodes
( cd "$here" && ansible-playbook -i inventory.ini render.yml >/dev/null )
chown postgres:postgres "$W"/pg-*.yml

start_node() { su postgres -c "nohup patroni $W/$1.yml >$W/$1.log 2>&1 &"; }
api() { curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$1/$2"; }
leader_port() { for p in 8011 8012; do [[ "$(api $p primary)" == 200 ]] && { echo $p; return; }; done; echo none; }

start_node pg-1
for i in $(seq 1 60); do [[ "$(api 8011 primary)" == 200 ]] && break; sleep 1; done
[[ "$(api 8011 primary)" == 200 ]] || fail "pg-1 did not become primary"
start_node pg-2
for i in $(seq 1 90); do [[ "$(api 8012 replica)" == 200 ]] && break; sleep 1; done
[[ "$(api 8012 replica)" == 200 ]] || fail "pg-2 did not join as replica"
pass "cluster: pg-1 primary, pg-2 replica, built from the production Patroni template"

for i in $(seq 1 30); do
  sync=$(curl -s http://127.0.0.1:8011/cluster | python3 -c "import sys,json;print(sum(1 for m in json.load(sys.stdin)['members'] if m['role']=='sync_standby'))")
  [[ "$sync" == 1 ]] && break; sleep 1
done
[[ "$sync" == 1 ]] || fail "no synchronous standby"
pass "replication: pg-2 is a synchronous standby, so a commit waits for the second zone"

# 4. Production bootstrap: logins, database, extensions
( cd "$here" && ansible-playbook -i inventory.ini bootstrap.yml >/dev/null )
pass "bootstrap: chappi database, extensions and logins created by the production tasks"

# 5. Migrations as the production migrator login, then every database check
( cd "$db_pkg/tools" && [[ -d node_modules ]] || npm install --silent >/dev/null )
DATABASE_URL="postgres://chappi_migrator:local-migrator@127.0.0.1:5441/chappi" node "$db_pkg/tools/migrate.mjs" >/dev/null \
  && pass "migrations: all applied by chappi_migrator, not a superuser" || fail "migrations"
out=$(ADMIN_URL="postgres://postgres:local-super@127.0.0.1:5441/postgres" node "$db_pkg/tools/test.mjs" 2>&1 | tail -1)
[[ "$out" == all*passed ]] && pass "database checks on the cluster: $out" || fail "database checks: $out"

# 6. Backups and WAL archiving
su postgres -c "pgbackrest --config=$W/pgbackrest.conf --stanza=chappi stanza-create" >/dev/null
su postgres -c "pgbackrest --config=$W/pgbackrest.conf --stanza=chappi --type=full backup" >/dev/null
su postgres -c "pgbackrest --config=$W/pgbackrest.conf --stanza=chappi check" >/dev/null \
  && pass "backups: encrypted full backup taken and WAL archiving checked" || fail "backup check"

# 7a. The database router from the Kubernetes manifest, pointed at the local nodes
python3 -c "import yaml;d=list(yaml.safe_load_all(open('$infra/k8s/db-router.yaml')))[0];print(d['data']['haproxy.cfg'])" \
  | sed -e 's#"\${PG1_IP}":5432 check port 8008#127.0.0.1:5441 check port 8011#' \
        -e 's#"\${PG2_IP}":5432 check port 8008#127.0.0.1:5442 check port 8012#' \
        -e 's#bind :5432#bind 127.0.0.1:6432#' -e 's#bind :5433#bind 127.0.0.1:6433#' -e 's#bind :8404#bind 127.0.0.1:6404#' > "$W/haproxy.cfg"
haproxy -c -f "$W/haproxy.cfg" >/dev/null && haproxy -D -f "$W/haproxy.cfg" -p "$W/haproxy.pid"
sleep 6
via_router() { psql "postgres://chappi_app:local-app@127.0.0.1:6432/chappi" -X -t -A -c "select inet_server_port() || ',' || pg_is_in_recovery()"; }
[[ "$(via_router)" == "5441,false" ]] && pass "router: port 5432 of the router reaches pg-1, the primary" || fail "router before failover: $(via_router)"

# 7. A ledger posting by the API's own login, then lose the primary
APP="postgres://chappi_app:local-app@127.0.0.1"
psql "$APP:5441/chappi" -X -q -v ON_ERROR_STOP=1 -c "
  do \$\$ declare t uuid; begin
    insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('adjustment', 'before-failover', now()) returning id into t;
    insert into ledger.entries (transaction_id, account_id, amount_kobo) values
      (t, (select id from ledger.accounts where purpose = 'cap_rebate'), 12345),
      (t, (select id from ledger.accounts where purpose = 'clearing'), -12345);
  end \$\$;" && pass "ledger: chappi_app posted a balanced transaction on the primary"
# Push the change to the archive now (production does this within archive_timeout, 60 s).
su postgres -c "pgbackrest --config=$W/pgbackrest.conf --stanza=chappi check" >/dev/null

old=$(leader_port); [[ "$old" == 8011 ]] || fail "unexpected leader $old"
pkill -9 -f "patroni $W/pg-1.yml"; su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D $W/pg-1 stop -m immediate" >/dev/null 2>&1 || true
start=$(date +%s)
for i in $(seq 1 90); do [[ "$(api 8012 primary)" == 200 ]] && break; sleep 1; done
[[ "$(api 8012 primary)" == 200 ]] || fail "pg-2 was not promoted"
pass "failover: primary killed, pg-2 promoted in $(( $(date +%s) - start ))s"

n=$(psql "$APP:5442/chappi" -X -t -A -c "select count(*) from ledger.transactions where idempotency_key = 'before-failover'")
[[ "$n" == 1 ]] && pass "no data lost: the transaction committed before the failure is on the new primary" || fail "transaction lost"
psql "$APP:5442/chappi" -X -q -v ON_ERROR_STOP=1 -c "
  do \$\$ declare t uuid; begin
    insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('adjustment', 'after-failover', now()) returning id into t;
    insert into ledger.entries (transaction_id, account_id, amount_kobo) values
      (t, (select id from ledger.accounts where purpose = 'cap_rebate'), 500),
      (t, (select id from ledger.accounts where purpose = 'clearing'), -500);
  end \$\$;" && pass "writes continue on the new primary"
for i in $(seq 1 20); do [[ "$(via_router 2>/dev/null)" == "5442,false" ]] && break; sleep 1; done
[[ "$(via_router)" == "5442,false" ]] && pass "router: the same address now reaches pg-2, the new primary, with no change to the API" || fail "router after failover: $(via_router)"

# 8. The failed node comes back and follows the new primary
start_node pg-1
for i in $(seq 1 120); do [[ "$(api 8011 replica)" == 200 ]] && break; sleep 1; done
[[ "$(api 8011 replica)" == 200 ]] || fail "pg-1 did not rejoin"
for i in $(seq 1 30); do
  n=$(psql "postgres://postgres:local-super@127.0.0.1:5441/chappi" -X -t -A -c "select count(*) from ledger.transactions where idempotency_key = 'after-failover'" 2>/dev/null || echo 0)
  [[ "$n" == 1 ]] && break; sleep 1
done
[[ "$n" == 1 ]] && pass "recovery: pg-1 rejoined as a replica and caught up with writes made while it was down" || fail "pg-1 not caught up"

# 9. Restore drill: rebuild a separate database from the backup plus archived changes
su postgres -c "pgbackrest --config=$W/pgbackrest.conf --stanza=chappi check" >/dev/null 2>&1 || true
su postgres -c "pgbackrest --config=$W/pgbackrest.conf --stanza=chappi --pg1-path=$W/restore --type=default --target-timeline=latest restore" >/dev/null
su postgres -c "echo \"port = 5450
archive_mode = off
synchronous_standby_names = ''\" >> $W/restore/postgresql.auto.conf"
su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D $W/restore -o '-c config_file=$W/restore/postgresql.conf -c hba_file=$W/restore/pg_hba.conf -c ident_file=$W/restore/pg_ident.conf' -l $W/restore.log -w -t 120 start" >/dev/null
for i in $(seq 1 60); do
  r=$(psql "postgres://postgres:local-super@127.0.0.1:5450/chappi" -X -t -A -c "select count(*) from ledger.transactions where idempotency_key = 'before-failover'" 2>/dev/null || true)
  [[ "$r" == 1 ]] && break; sleep 1
done
[[ "$r" == 1 ]] && pass "restore drill: a database rebuilt from the encrypted backup and archived changes holds the ledger transaction" || fail "restore drill: got '$r'"
su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D $W/restore stop -m fast" >/dev/null

cleanup
echo "all high-availability checks passed"
