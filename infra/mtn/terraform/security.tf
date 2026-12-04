# Nothing reaches the database from the internet. Only the edge proxies take public traffic,
# only the bastion takes SSH from the office, and every other path is named here.

resource "mtncloud_security_group" "bastion" {
  name        = "${local.name}-bastion"
  description = "SSH from the office only"
  rules = [for c in var.admin_cidrs :
    { direction = "ingress", protocol = "tcp", port_range = "22", cidr = c, description = "ssh from admin" }
  ]
}

resource "mtncloud_security_group" "edge" {
  name        = "${local.name}-edge"
  description = "Public HTTPS into the API"
  rules = [
    { direction = "ingress", protocol = "tcp", port_range = "443", cidr = "0.0.0.0/0", description = "https" },
    { direction = "ingress", protocol = "tcp", port_range = "80", cidr = "0.0.0.0/0", description = "http to https redirect and certificate checks" },
    { direction = "ingress", protocol = "tcp", port_range = "22", cidr = local.cidr.mgmt, description = "ssh from bastion" },
  ]
}

resource "mtncloud_security_group" "k8s" {
  name        = "${local.name}-k8s"
  description = "Kubernetes nodes"
  rules = [
    { direction = "ingress", protocol = "any", cidr = local.cidr.app, description = "node to node and edge to NodePort" },
    { direction = "ingress", protocol = "tcp", port_range = "6443", cidr = local.cidr.mgmt, description = "kubectl from bastion" },
    { direction = "ingress", protocol = "tcp", port_range = "22", cidr = local.cidr.mgmt, description = "ssh from bastion" },
  ]
}

resource "mtncloud_security_group" "db" {
  name                  = "${local.name}-db"
  description           = "PostgreSQL cluster: app network in, replication and consensus inside"
  remove_default_egress = false # nodes need outbound HTTPS to MOS for backups and to apt for updates
  rules = [
    { direction = "ingress", protocol = "tcp", port_range = "5432", cidr = local.cidr.app, description = "postgres from app" },
    { direction = "ingress", protocol = "tcp", port_range = "8008", cidr = local.cidr.app, description = "patroni health from app (router checks)" },
    { direction = "ingress", protocol = "tcp", port_range = "5432", cidr = local.cidr.db, description = "replication" },
    { direction = "ingress", protocol = "tcp", port_range = "8008", cidr = local.cidr.db, description = "patroni api" },
    { direction = "ingress", protocol = "tcp", port_range = "2379-2380", cidr = local.cidr.db, description = "etcd" },
    { direction = "ingress", protocol = "tcp", port_range = "22", cidr = local.cidr.mgmt, description = "ssh from bastion" },
  ]
}
