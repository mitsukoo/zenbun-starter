terraform {
  required_version = ">= 1.10, < 2.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }
}
variable "account" { type = string }
variable "zone" { type = string }
variable "domain" { type = string }
variable "label" { type = string }
locals {
  account = var.account
  zone    = var.zone
  domain  = var.domain
  label   = var.label
  bucket  = "${local.label}-${local.account}"
  tags = {
    Project     = "zenbun"
    Environment = "production"
    ManagedBy   = "Terraform"
  }
}
provider "aws" {
  region              = "ap-northeast-1"
  allowed_account_ids = [local.account]
  default_tags { tags = local.tags }
}
provider "aws" {
  alias               = "global"
  region              = "us-east-1"
  allowed_account_ids = [local.account]
  default_tags { tags = local.tags }
}
