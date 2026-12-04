variable "mtncloud_url" {
  description = "MTN Cloud console URL."
  type        = string
  default     = "https://console.cloud.mtn.ng"
}

variable "mtncloud_access_token" {
  description = "MTN Cloud API token. Set with TF_VAR_mtncloud_access_token or MTNCLOUD_API_TOKEN; never in a file."
  type        = string
  sensitive   = true
  default     = null
}

variable "environment" {
  description = "development, staging or production. Each lives in its own MTN project."
  type        = string
  validation {
    condition     = contains(["development", "staging", "production"], var.environment)
    error_message = "environment must be development, staging or production."
  }
}

variable "project" {
  description = "MTN Cloud project name for this environment, for example chappi-prod."
  type        = string
}

variable "group" {
  description = "MTN Cloud group. Today the only one customers see is MTNNG_CLOUD_AZ_1."
  type        = string
  default     = "MTNNG_CLOUD_AZ_1"
}

variable "external_network" {
  description = "External network for the router and public IPs, for example public-network-02 (data source mtncloud_external_networks lists them)."
  type        = string
}

variable "image" {
  description = "Server image."
  type        = string
  default     = "MTN-U24.04LTS"
}

variable "admin_cidrs" {
  description = "Office or VPN addresses allowed to reach the bastion over SSH."
  type        = list(string)
}

variable "plans" {
  description = "Server sizes by role (data source mtncloud_plans lists a project's sizes)."
  type = object({
    bastion = string
    edge    = string
    db      = string
    witness = string
    k8s     = string
    worker  = string
  })
  default = {
    bastion = "G1S2"
    edge    = "G2S4"
    db      = "G4S16"
    witness = "G1S2"
    k8s     = "G2S4"
    worker  = "G4S16"
  }
}

variable "db_data_volume_gb" {
  description = "Data disk per database node, in GB."
  type        = number
  default     = 200
}

variable "encrypted_datastore" {
  description = "Datastore for disks that hold personal or financial data: encrypted at rest."
  type        = string
  default     = "ENCR_AT_REST"
}

variable "k8s_workers" {
  description = "Kubernetes workers: starting count and autoscaling range."
  type        = object({ count = number, min = number, max = number })
  default     = { count = 3, min = 3, max = 6 }
}

variable "kubernetes_version" {
  description = "Kubernetes version as MTN's layout lists it. Null for the layout's default."
  type        = string
  default     = null
}

variable "zone2_instance_ids" {
  description = <<-EOT
    IDs of servers created in the MTN console in Lagos AZ 2, keyed "pg-2" and "edge-2".
    MTN's API does not yet let Terraform choose the zone, so these two are made in the console
    (fault domain AZ 2) and imported. Leave empty only for development, where one zone is acceptable.
  EOT
  type        = map(string)
  default     = {}
}
