# Database backups: write-once, so a compromised server cannot delete them.
resource "mtncloud_mos_bucket" "pg_backups" {
  name_prefix         = "${local.name}-pgbackup-"
  console_name        = "${local.name} database backups"
  endpoint            = "private"
  object_lock_enabled = true
  force_destroy       = false
}

# Product images, receipts and audit photos.
resource "mtncloud_mos_bucket" "files" {
  name_prefix   = "${local.name}-files-"
  console_name  = "${local.name} files"
  endpoint      = "public"
  force_destroy = false
}
