terraform {
  # 1.7 or later: import blocks with for_each bring zone-2 servers under management (see zone2.tf).
  required_version = ">= 1.7.0"
  required_providers {
    mtncloud = {
      # Community provider, pre-release. Not made by MTN.
      # 0.7.0 is the first release with everything used here: MOS buckets (0.6.0) and their
      # name_prefix (0.7.0). The 0.7.x pin matches the docs scripts/check_terraform.py checks against.
      # Moving to a newer release: read its changelog, rerun the checker against that release's
      # docs, and run terraform validate and plan before applying.
      source  = "jose-henry/mtncloud"
      version = "~> 0.7.0"
    }
    local = {
      source  = "hashicorp/local"
      version = "~> 2.5"
    }
  }
  # State holds addresses and IDs, never passwords (the database admin password is write-only).
  # Keep it in an MOS bucket with object lock, through the S3-compatible backend:
  # terraform init -backend-config=backend.hcl   (see backend.hcl.example)
  backend "s3" {}
}

provider "mtncloud" {
  url          = var.mtncloud_url
  access_token = var.mtncloud_access_token # or MTNCLOUD_API_TOKEN
  project      = var.project
  group        = var.group
}
