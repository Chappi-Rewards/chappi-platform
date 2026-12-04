# Lagos AZ 2: the second database node and the second edge proxy.
#
# MTN Cloud's API does not yet let Terraform pick the availability zone. So, for staging and
# production: create these two servers in the MTN console with the same name, image and size,
# choosing AZ 2 as the fault domain, then put their IDs in var.zone2_instance_ids. The import
# blocks below bring them under Terraform, which manages them from then on.
# With zone2_instance_ids empty (development), Terraform creates them in the default zone.

locals {
  zone2 = {
    "pg-2" = {
      plan           = var.plans.db
      network        = mtncloud_network.db.id
      security_group = mtncloud_security_group.db.name
      floating_ip    = null
      data_volume_gb = var.db_data_volume_gb
      labels         = ["chappi", "postgres", "az2"]
    }
    "edge-2" = {
      plan           = var.plans.edge
      network        = mtncloud_network.app.id
      security_group = mtncloud_security_group.edge.name
      floating_ip    = var.external_network
      data_volume_gb = 0
      labels         = ["chappi", "edge", "az2"]
    }
  }
}

import {
  for_each = var.zone2_instance_ids
  to       = mtncloud_instance.zone2[each.key]
  id       = each.value
}

resource "mtncloud_instance" "zone2" {
  for_each         = local.zone2
  name             = "${local.name}-${each.key}"
  image            = var.image
  plan             = each.value.plan
  networks         = [each.value.network]
  security_groups  = [each.value.security_group]
  floating_ip_pool = each.value.floating_ip
  root_volume_size = each.key == "pg-2" ? 40 : null

  dynamic "data_volume" {
    for_each = each.value.data_volume_gb > 0 ? [each.value.data_volume_gb] : []
    content {
      size      = data_volume.value
      datastore = var.encrypted_datastore
    }
  }

  environment = title(var.environment)
  labels      = each.value.labels
  depends_on  = [mtncloud_router.edge, terraform_data.zone2_guard]

  # pg-2 holds the ledger. Removing either zone-2 server means editing this line first, on purpose.
  lifecycle {
    prevent_destroy = true
  }
}

# Blocking, not a warning: plan and apply stop if staging or production would put both
# database servers in one zone.
resource "terraform_data" "zone2_guard" {
  lifecycle {
    precondition {
      condition = var.environment == "development" || (
        contains(keys(var.zone2_instance_ids), "pg-2") && contains(keys(var.zone2_instance_ids), "edge-2")
      )
      error_message = "Staging and production need pg-2 and edge-2 created in Lagos AZ 2 in the MTN console and listed in zone2_instance_ids."
    }
  }
}
