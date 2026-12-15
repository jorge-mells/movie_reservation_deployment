# NOTE: use this to select a module to use. Modules are created based on where infra is provisioned.

# module "libvirt" {
#   source = "./libvirt"
# }

module "hetzner" {
  source        = "./hetzner"
  backup_region = local.backup_region
}
