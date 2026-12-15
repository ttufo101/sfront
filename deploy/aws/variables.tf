variable "region" {
  description = "AWS 区域。与数据面落地机的地域无关，控制面就近即可。"
  type        = string
  default     = "us-east-1"
}

variable "project" {
  description = "资源名前缀与 Project tag。"
  type        = string
  default     = "starland"
}

variable "env" {
  description = "环境标识，进 Env tag。"
  type        = string
  default     = "prod"
}

variable "vpc_cidr" {
  description = "VPC 网段。不要与数据面内网、办公网重叠。"
  type        = string
  default     = "10.0.0.0/16"
}

variable "public_subnet_cidr" {
  description = "公有子网，只承载 edge。"
  type        = string
  default     = "10.0.1.0/24"
}

variable "private_subnet_cidr" {
  description = "私有子网，承载全部业务服务与 MySQL。"
  type        = string
  default     = "10.0.2.0/24"
}

variable "availability_zone" {
  description = "留空则取区域内第一个可用区。单 AZ 是本方案的既定取舍。"
  type        = string
  default     = ""
}

variable "edge_instance_type" {
  description = "edge 跑 openresty + 静态站 + NAT。t3 是 x86，与现有 linux/amd64 二进制一致。"
  type        = string
  default     = "t3.small"
}

variable "app_instance_type" {
  description = "app 跑 11 个 Go 服务 + MySQL。4GB 是实测留一倍余量的规格。"
  type        = string
  default     = "t3.medium"
}

variable "edge_volume_gb" {
  description = "edge 根盘。静态站 + 日志 + certbot。"
  type        = number
  default     = 20
}

variable "app_volume_gb" {
  description = "app 根盘。MySQL 数据 + 11 个 ELF + 制品缓存。"
  type        = number
  default     = 40
}

variable "private_zone" {
  description = "Route53 私有托管区域名。nginx 只写域名，不写 IP。"
  type        = string
  default     = "internal.starland"
}

variable "public_domain" {
  description = "对外域名。留空则不建公网 A 记录，需手工把 DNS 指向 EIP。"
  type        = string
  default     = ""
}

variable "public_zone_id" {
  description = "对外域名所在的 Route53 托管区 ID。与 public_domain 同时提供才建记录。"
  type        = string
  default     = ""
}

variable "deployer_public_key" {
  description = "deployer 账号的 ed25519 公钥（与 t_deploy_secret 里那把全局密钥对应的公钥）。两台机器都会写入。"
  type        = string
}

variable "certbot_email" {
  description = "Let's Encrypt 注册邮箱。不用 ALB 就没有 ACM，证书靠 certbot。"
  type        = string
}

variable "ssh_port" {
  description = "SSH 端口。从 app 到 edge 的发布通道用它；不对公网开放。"
  type        = number
  default     = 22
}
