locals {
  name = "chappi-${var.environment}"
  cidr = {
    app  = "10.40.1.0/24" # Kubernetes nodes and edge proxies
    db   = "10.40.2.0/24" # PostgreSQL, etcd
    mgmt = "10.40.3.0/24" # bastion
  }
}

resource "mtncloud_network" "app" {
  name        = "${local.name}-app"
  description = "Kubernetes nodes and edge proxies"
  cidr        = local.cidr.app
  gateway     = cidrhost(local.cidr.app, 1)
}

resource "mtncloud_network" "db" {
  name        = "${local.name}-db"
  description = "PostgreSQL cluster and etcd; no public addresses"
  cidr        = local.cidr.db
  gateway     = cidrhost(local.cidr.db, 1)
}

resource "mtncloud_network" "mgmt" {
  name        = "${local.name}-mgmt"
  description = "Bastion"
  cidr        = local.cidr.mgmt
  gateway     = cidrhost(local.cidr.mgmt, 1)
}

# One router joins the three networks and gives them a way out (updates, MOS, partner APIs).
resource "mtncloud_router" "edge" {
  name             = "${local.name}-router"
  networks         = [mtncloud_network.app.id, mtncloud_network.db.id, mtncloud_network.mgmt.id]
  external_network = var.external_network
}
