terraform {
  required_version = ">= 1.5"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.60"
    }
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = local.tags
  }
}

locals {
  tags = {
    Project   = var.project
    Env       = var.env
    ManagedBy = "terraform"
  }

  az       = var.availability_zone != "" ? var.availability_zone : data.aws_availability_zones.available.names[0]
  app_fqdn = "app.${var.private_zone}"
}
