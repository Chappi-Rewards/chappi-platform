output "bastion_public_ip" {
  value = mtncloud_instance.bastion.public_ip
}

output "edge_public_ips" {
  description = "Point api.<domain> at both (two A records)."
  value       = [mtncloud_instance.edge_1.public_ip, mtncloud_instance.zone2["edge-2"].public_ip]
}

output "kubernetes_api_url" {
  value = mtncloud_cluster.apps.api_url
}

output "postgres_nodes" {
  value = {
    "pg-1"    = mtncloud_instance.pg_1.private_ip
    "pg-2"    = mtncloud_instance.zone2["pg-2"].private_ip
    "witness" = mtncloud_instance.witness.private_ip
  }
}

output "backup_bucket" {
  value = { name = mtncloud_mos_bucket.pg_backups.name, endpoint = mtncloud_mos_bucket.pg_backups.endpoint_url }
}

output "files_bucket" {
  value = { name = mtncloud_mos_bucket.files.name, endpoint = mtncloud_mos_bucket.files.endpoint_url }
}

# Inventory for the Ansible playbook that configures PostgreSQL, etcd and the edge proxies.
resource "local_file" "ansible_inventory" {
  filename        = "${path.module}/../ansible/inventory/${var.environment}.ini"
  file_permission = "0644"
  content = templatefile("${path.module}/inventory.tftpl", {
    bastion     = mtncloud_instance.bastion.public_ip
    pg_1        = mtncloud_instance.pg_1.private_ip
    pg_2        = mtncloud_instance.zone2["pg-2"].private_ip
    witness     = mtncloud_instance.witness.private_ip
    edge_1      = mtncloud_instance.edge_1.private_ip
    edge_2      = mtncloud_instance.zone2["edge-2"].private_ip
    bucket      = mtncloud_mos_bucket.pg_backups.name
    endpoint    = mtncloud_mos_bucket.pg_backups.endpoint_url
    env         = var.environment
    admin_cidrs = jsonencode(var.admin_cidrs)
  })
}
