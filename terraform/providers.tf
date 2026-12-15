# NOTE: use comments to separate provider configs
terraform {
  required_version = "~> 1.17.0"
  required_providers {
    # NOTE: shared providers
    cloudinit = {
      source  = "hashicorp/cloudinit"
      version = "~> 2.4.0"
    }
    ansible = {
      source  = "ansible/ansible"
      version = "~> 1.0"
    }
    external = {
      source  = "hashicorp/external"
      version = "~> 2.0"
    }
    # NOTE: libvirt specific
    libvirt = {
      source  = "dmacvicar/libvirt"
      version = "~> 0.9.8"
    }
    # NOTE: hetzner specific
    hcloud = {
      source  = "hetznercloud/hcloud"
      version = "~> 1.45"
    }
    minio = {
      source  = "aminueza/minio"
      version = "~> 3.48.1"
    }
  }
  backend "local" {
    path = "/var/lib/terraform/example.com/terraform.tfstate"
  }
}

# NOTE: shared provider config
provider "cloudinit" {}
provider "ansible" {}

# NOTE: libvirt specific config
provider "libvirt" {}


# NOTE: hetzner specific config
data "external" "hcloud_token" {
  program = ["bash", "-c", "bw get item hcloud_token | jq '{result: .notes}'"]
}

provider "hcloud" {
  token = data.external.hcloud_token.result.result
}

# NOTE: object store config
data "external" "bucket_access_key" {
  program = ["bash", "-c", "bw get item s3_keys | jq '{result: (.fields[] | select(.name == \"S3_ACCESS_KEY\") | .value)}'"]
}

data "external" "bucket_secret_key" {
  program = ["bash", "-c", "bw get item s3_keys | jq '{result: (.fields[] | select(.name == \"S3_SECRET_KEY\") | .value)}'"]
}

locals {
  backup_region = "fsn1"
}

provider "minio" {
  minio_server   = "${local.backup_region}.your-objectstorage.com"
  minio_region   = local.backup_region
  minio_ssl      = true
  minio_user     = data.external.bucket_access_key.result.result
  minio_password = data.external.bucket_secret_key.result.result
}
