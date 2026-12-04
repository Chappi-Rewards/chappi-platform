# Servers in Lagos AZ 1. Their zone-2 partners are in zone2.tf.

resource "mtncloud_instance" "bastion" {
  name             = "${local.name}-bastion"
  image            = var.image
  plan             = var.plans.bastion
  networks         = [mtncloud_network.mgmt.id]
  security_groups  = [mtncloud_security_group.bastion.name]
  floating_ip_pool = var.external_network
  environment      = title(var.environment)
  labels           = ["chappi", "bastion"]
  depends_on       = [mtncloud_router.edge]
}

resource "mtncloud_instance" "edge_1" {
  name             = "${local.name}-edge-1"
  image            = var.image
  plan             = var.plans.edge
  networks         = [mtncloud_network.app.id]
  security_groups  = [mtncloud_security_group.edge.name]
  floating_ip_pool = var.external_network
  environment      = title(var.environment)
  labels           = ["chappi", "edge", "az1"]
  depends_on       = [mtncloud_router.edge]
}

resource "mtncloud_instance" "pg_1" {
  name             = "${local.name}-pg-1"
  image            = var.image
  plan             = var.plans.db
  networks         = [mtncloud_network.db.id]
  security_groups  = [mtncloud_security_group.db.name]
  root_volume_size = 40
  data_volume {
    size      = var.db_data_volume_gb
    datastore = var.encrypted_datastore
  }
  environment = title(var.environment)
  labels      = ["chappi", "postgres", "az1"]
  depends_on  = [mtncloud_router.edge]

  # The ledger lives on this disk. Removing this server means editing this line first, on purpose.
  lifecycle {
    prevent_destroy = true
  }
}

# Third etcd member: a small vote so the cluster keeps quorum when one zone is lost.
# Move it to Lagos AZ 3 (Lagos Mainland) when MTN opens it.
resource "mtncloud_instance" "witness" {
  name            = "${local.name}-witness"
  image           = var.image
  plan            = var.plans.witness
  networks        = [mtncloud_network.db.id]
  security_groups = [mtncloud_security_group.db.name]
  environment     = title(var.environment)
  labels          = ["chappi", "etcd", "az1"]
  depends_on      = [mtncloud_router.edge]
}

resource "mtncloud_cluster" "apps" {
  name               = "${local.name}-k8s"
  layout             = "MTN Kubernetes HA (3)"
  description        = "Chappi API, workers, Redis and the database router"
  kubernetes_version = var.kubernetes_version
  labels             = ["chappi"]

  master = {
    plan             = var.plans.k8s
    root_volume_size = 50
    data_volume      = [{ size = 50, datastore = var.encrypted_datastore }] # MTN layouts keep container data here
    networks         = [mtncloud_network.app.name]
    security_groups  = [mtncloud_security_group.k8s.name]
  }

  worker_count = var.k8s_workers.count
  worker = {
    plan        = var.plans.worker
    data_volume = [{ size = 100, datastore = var.encrypted_datastore }]
  }

  autoscaling = {
    min_nodes = var.k8s_workers.min
    max_nodes = var.k8s_workers.max
  }

  depends_on = [mtncloud_router.edge]
}
