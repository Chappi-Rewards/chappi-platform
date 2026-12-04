# Chappi on MTN Cloud
<!-- Infrastructure checks run on changes in this directory. -->

Everything Chappi runs, in Lagos, on MTN Cloud (region Nigeria South). All personal and financial data stays in Nigeria, which meets the CBN rule that payment transaction data be stored and processed in Nigeria from 1 January 2027. This folder becomes `infra/mtn/` in the platform repository.

```
mtn/
  terraform/   MTN Cloud: networks, router, security groups, servers, Kubernetes, Object Storage
  ansible/     The servers: host firewall, PostgreSQL 16 + PostGIS, Patroni, etcd, pgBackRest, Caddy edge proxies
  k8s/         Kubernetes: API, database router, Redis, migration job, network policies
  scripts/     check_terraform.py: checks every MTN resource against the provider's schema
  tests/local/ run-ha-test.sh: builds the database cluster on one machine and proves failover
```

## How it fits together

```
                 shoppers, merchants, brands
                            |
                 api.chappi.store (two DNS records)
                   /                      \
           edge-1 (AZ 1)            edge-2 (AZ 2)        Caddy: HTTPS, security headers
                   \                      /
            Kubernetes cluster (MTN HA layout, 3 masters, 3 to 6 workers)
              api (3 to 12 pods)   redis   db-router (HAProxy, 2 pods)
                                              |   asks each node "are you primary?"
                          +-------------------+-------------------+
                    pg-1 (AZ 1)  <-- synchronous replication -->  pg-2 (AZ 2)
                    Patroni + PostgreSQL 16 + PostGIS             Patroni + PostgreSQL 16 + PostGIS
                          \                                       /
                           etcd: pg-1, pg-2, witness (consensus: who is primary)
                                              |
                    pgBackRest: encrypted backups and every change, to MTN Object Storage
```

**Why the database runs on its own servers.** MTN's managed PostgreSQL is a single server today (its console says multi-node support is coming), and its documentation does not cover backups, point-in-time recovery or PostGIS. A ledger needs all three. So PostgreSQL runs on two servers, one in each Lagos zone, managed by Patroni:

- **No committed money is lost.** Replication is synchronous: a commit returns only once the other zone holds it. AZ 1 to AZ 2 is 2 to 3 ms, so the cost is small. If the standby is down, the primary keeps taking writes rather than stopping Chappi.
- **Failover is automatic.** If the primary fails, Patroni promotes the standby, and the database router moves the API's connections to it. The API's address for the database never changes.
- **Backups are encrypted and continuous.** pgBackRest takes a full backup each Sunday and a differential every other night, and ships every change within 60 seconds. Four weeks of point-in-time recovery. The bucket has object lock, so a compromised server cannot delete backups.

**Why every server runs its own firewall.** The provider's 0.7.0 docs warn that security groups are broken on MTN Cloud today: the group is created but its rules are not applied. Terraform still creates them, so they take effect once MTN fixes this, but the `firewall` role (nftables) is what actually controls who can connect to each server. Incoming connections are refused unless allowed:

| Server | Allowed in |
|---|---|
| bastion | SSH from `admin_cidrs` only |
| edge-1, edge-2 | HTTPS 80/443 from anywhere; SSH from the bastion |
| pg-1, pg-2 | PostgreSQL 5432 and Patroni 8008 from the app and database networks; etcd 2379-2380 from the database network; SSH from the bastion |
| witness | etcd 2379-2380 from the database network; SSH from the bastion |

The Kubernetes nodes are built by MTN's cluster layout, not by Ansible, so they rely on MTN's default security group until MTN confirms security groups work (see the questions below).

Revisit MTN's managed PostgreSQL when it offers multiple nodes, point-in-time recovery and PostGIS. The migrations and the application do not change either way.

## Proven before delivery

`tests/local/run-ha-test.sh` builds the cluster on one machine from these exact templates and checks 14 things:

| Check | Result |
|---|---|
| Cluster forms from the production Patroni template | pg-1 primary, pg-2 replica |
| Replication is synchronous | pg-2 is a synchronous standby |
| Production bootstrap tasks | database, extensions and logins created |
| Migrations | applied by `chappi_migrator`, not a superuser |
| Database checks on the cluster | all 55 pass |
| Backups | encrypted full backup and WAL archiving checked |
| Router before failover | reaches pg-1 |
| Ledger posting by the API's own login | balanced transaction committed |
| Primary killed | pg-2 promoted in 23 to 27 seconds |
| Data loss | none: the committed transaction is on the new primary |
| Writes after failover | continue on pg-2 |
| Router after failover | same address now reaches pg-2 |
| Failed node returns | pg-1 rejoins and catches up |
| Restore drill | a database rebuilt from the backup holds the ledger transaction |

The Terraform passes `scripts/check_terraform.py` (16 MTN resources against the provider's schema for the pinned release, 0.7.x). An earlier version of this package pinned 0.4.x while checking against newer docs, so `terraform validate` failed on the storage buckets, which only exist from 0.6.0. The checker now refuses to run unless the docs match the pinned release, and a test confirms it catches the old mistake. The host firewall was loaded in an isolated network namespace and probed: PostgreSQL and Patroni were reachable from the app network; etcd, SSH, unlisted ports and unknown addresses were refused. The Ansible passes `--syntax-check`. Every Kubernetes manifest passes schema validation for Kubernetes 1.31, and the HAProxy configuration passes `haproxy -c`. Two real bugs were caught and fixed by these tests before delivery.

What has **not** run here is `terraform validate` with the real provider (HashiCorp downloads are blocked in the environment that built this) or a real MTN Cloud account. Run `terraform init -backend=false && terraform validate` first; T01 does the rest.

## Bringing it up

You need: an MTN Cloud business account with an API token, Terraform 1.7+, Ansible 2.16+ (`ansible-galaxy collection install -r ansible/requirements.yml`), kubectl, and SSH keys in your MTN user settings.

1. **Projects.** One per environment: `chappi-dev`, `chappi-staging`, `chappi-prod`.
2. **Zone 2 servers (staging and production).** MTN's API does not yet let Terraform choose the zone. In the MTN console, create `chappi-<env>-pg-2` and `chappi-<env>-edge-2` in Lagos AZ 2, with the image and size in `terraform/zone2.tf`. Put their IDs in `zone2_instance_ids`. Terraform imports and manages them from then on.
3. **Terraform.** `cp terraform/production.tfvars.example production.tfvars`, fill it in, set `TF_VAR_mtncloud_access_token`, then `terraform init -backend-config=backend.hcl` and `terraform apply -var-file=production.tfvars`. This writes `ansible/inventory/production.ini`.
4. **Secrets.** `cp ansible/group_vars/all/vault.yml.example ansible/group_vars/all/vault.yml`, fill it (`openssl rand -base64 33` for each), `ansible-vault encrypt` it. Create MOS access keys for the backup bucket.
5. **Servers.** `cd ansible && ansible-playbook -i inventory/production.ini site.yml --ask-vault-pass`. Builds the host firewalls, etcd, the database cluster, backups and the edge proxies.
6. **Kubernetes.** Get the kubeconfig from the MTN console (Apps, the cluster). Set the database node addresses in `k8s/db-router.yaml` (`terraform output postgres_nodes`), create the two secrets (`k8s/secrets.example.yaml` shows the shape), set the image in `k8s/kustomization.yaml`, then `kubectl apply -k k8s/`.
7. **Migrate, then release.** `kubectl apply -f k8s/migrate-job.yaml`, wait for it to complete, then roll out the API.
8. **Edge.** Put the worker addresses in `k8s_ingress_upstreams` (`kubectl get nodes -o wide`), rerun the `edge` play, and point `api.chappi.store` at both edge addresses (`terraform output edge_public_ips`).
9. **Prove it on staging.** Stop the primary database server in the console. The API should keep answering within a minute, with no committed transaction lost. Then run a restore drill from the backup bucket.

## Confirm with MTN before production

| Question | Why it matters | Fallback |
|---|---|---|
| When will security groups enforce their rules? | Until then only the host firewall protects the servers, and the Kubernetes nodes have only MTN's default group | Host firewall on every server Ansible manages, as built |
| Do pods reach outside servers from their node's address? | The database firewall allows the app network; pod traffic must leave with the node's address (the usual default) | Add the pod address range to the database rules |
| Will the API or provider support choosing AZ 1 or AZ 2? | Removes the console step for zone-2 servers | Console plus import, as built |
| Is the network shared across zones? | pg-1 and pg-2 sit on one private network | Separate networks joined by the router |
| Object Storage private endpoint and access keys | pgBackRest and Terraform state use it | Public endpoint over HTTPS |
| Kubernetes storage class and load balancer | Later services (Kafka, ClickHouse, OpenSearch) need volumes | Dedicated servers for those, like the database |
| Is `ENCR_AT_REST` the encrypted datastore name? | Disks holding personal and financial data must be encrypted | Encrypt at the filesystem level |
| When is AZ 3 (Lagos Mainland) live? | The etcd witness moves there for a true three-zone vote | Witness in AZ 1, with Patroni failsafe mode on |
| Uptime commitment and support terms | Production needs a written service level | |

## Notes

- The Terraform provider is a community project, pre-release, not made by MTN. It is pinned to 0.7.x, the first release with Object Storage buckets and `name_prefix`; newer releases exist on the registry. To move up: read the changelog, rerun the checker against that release, then validate and plan. Every plan must be read before apply. Move to an official provider if MTN publishes one.
- pg-1 and both zone-2 servers have `prevent_destroy`: Terraform refuses any plan that would delete them until that line is removed on purpose. Staging and production plans stop outright if pg-2 and edge-2 are not listed in `zone2_instance_ids`.
- Monitoring and crash-reporting services outside Nigeria must receive no personal or financial data. Self-host the Grafana stack on MTN Cloud when T23 builds dashboards.
