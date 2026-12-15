data "aws_availability_zones" "available" {
  state = "available"
}

resource "aws_vpc" "this" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = { Name = "${var.project}-${var.env}" }
}

resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.this.id
  cidr_block              = var.public_subnet_cidr
  availability_zone       = local.az
  map_public_ip_on_launch = false

  tags = { Name = "${var.project}-${var.env}-public" }
}

resource "aws_subnet" "private" {
  vpc_id            = aws_vpc.this.id
  cidr_block        = var.private_subnet_cidr
  availability_zone = local.az

  tags = { Name = "${var.project}-${var.env}-private" }
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id

  tags = { Name = "${var.project}-${var.env}-igw" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id

  tags = { Name = "${var.project}-${var.env}-public" }
}

resource "aws_route" "public_default" {
  route_table_id         = aws_route_table.public.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.this.id
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table" "private" {
  vpc_id = aws_vpc.this.id

  tags = { Name = "${var.project}-${var.env}-private" }
}

resource "aws_route_table_association" "private" {
  subnet_id      = aws_subnet.private.id
  route_table_id = aws_route_table.private.id
}

resource "aws_eip" "edge" {
  domain = "vpc"

  tags = { Name = "${var.project}-${var.env}-edge" }
}

# S3 网关端点：免费，制品下载与静态站同步不走 NAT，不产生数据处理费
resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.this.id
  service_name      = "com.amazonaws.${var.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [aws_route_table.private.id]

  tags = { Name = "${var.project}-${var.env}-s3" }
}

# 私有子网默认路由指向 edge 的网卡。这一条就是整个方案的出网入口。
resource "aws_route" "private_default" {
  route_table_id         = aws_route_table.private.id
  destination_cidr_block = "0.0.0.0/0"
  network_interface_id   = aws_instance.edge.primary_network_interface_id
}

resource "aws_route53_zone" "private" {
  name          = var.private_zone
  force_destroy = true

  vpc {
    vpc_id = aws_vpc.this.id
  }

  tags = { Name = "${var.project}-${var.env}-private-zone" }
}

resource "aws_route53_record" "app" {
  zone_id = aws_route53_zone.private.zone_id
  name    = local.app_fqdn
  type    = "A"
  ttl     = 60
  records = [aws_instance.app.private_ip]
}

resource "aws_route53_record" "public" {
  count = var.public_domain != "" && var.public_zone_id != "" ? 1 : 0

  zone_id = var.public_zone_id
  name    = var.public_domain
  type    = "A"
  ttl     = 60
  records = [aws_eip.edge.public_ip]
}

# ---------------------------------------------------------------- 安全组

resource "aws_security_group" "edge" {
  name        = "${var.project}-${var.env}-edge"
  description = "公网入口 80/443；22 只对 app 开；并做私有子网 NAT 出口"
  vpc_id      = aws_vpc.this.id
}

resource "aws_security_group" "app" {
  name        = "${var.project}-${var.env}-app"
  description = "业务服务，只接受来自 edge 的入口流量与同组互访"
  vpc_id      = aws_vpc.this.id
}

resource "aws_security_group_rule" "edge_http" {
  type              = "ingress"
  from_port         = 80
  to_port           = 80
  protocol          = "tcp"
  cidr_blocks       = ["0.0.0.0/0"]
  ipv6_cidr_blocks  = ["::/0"]
  security_group_id = aws_security_group.edge.id
  description       = "ACME 验证 + HTTP 跳转"
}

resource "aws_security_group_rule" "edge_https" {
  type              = "ingress"
  from_port         = 443
  to_port           = 443
  protocol          = "tcp"
  cidr_blocks       = ["0.0.0.0/0"]
  ipv6_cidr_blocks  = ["::/0"]
  security_group_id = aws_security_group.edge.id
  description       = "唯一对外业务入口"
}

# 前端静态站仍然由 deployer 推，所以 22 必须对 app 开；但对公网不开，运维走 SSM
resource "aws_security_group_rule" "edge_ssh_from_app" {
  type                     = "ingress"
  from_port                = var.ssh_port
  to_port                  = var.ssh_port
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.app.id
  security_group_id        = aws_security_group.edge.id
  description              = "deployer 发布前端静态站"
}

# 单网卡 NAT 的关键一条：私有子网的出站包会从 eth0 进到 edge，
# 没有这条规则安全组会在入口直接丢弃，表现为「内网通、公网全超时」。
resource "aws_security_group_rule" "edge_nat_from_app" {
  type                     = "ingress"
  from_port                = 0
  to_port                  = 0
  protocol                 = "-1"
  source_security_group_id = aws_security_group.app.id
  security_group_id        = aws_security_group.edge.id
  description              = "NAT 转发入口"
}

resource "aws_security_group_rule" "edge_egress" {
  type              = "egress"
  from_port         = 0
  to_port           = 0
  protocol          = "-1"
  cidr_blocks       = ["0.0.0.0/0"]
  ipv6_cidr_blocks  = ["::/0"]
  security_group_id = aws_security_group.edge.id
  description       = "反代上游 + NAT 出网 + SSM + apt"
}

resource "aws_security_group_rule" "app_from_edge" {
  for_each = {
    gateway_in  = 12001
    gateway_cs  = 12002
    fileupload  = 8080
    epusdt      = 8001
    ssh         = var.ssh_port
  }

  type                     = "ingress"
  from_port                = each.value
  to_port                  = each.value
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.edge.id
  security_group_id        = aws_security_group.app.id
  description              = "from edge: ${each.key}"
}

resource "aws_security_group_rule" "app_self" {
  type              = "ingress"
  from_port         = 0
  to_port           = 0
  protocol          = "-1"
  self              = true
  security_group_id = aws_security_group.app.id
  description       = "同组互访，为将来拆分预留"
}

resource "aws_security_group_rule" "app_egress" {
  type              = "egress"
  from_port         = 0
  to_port           = 0
  protocol          = "-1"
  cidr_blocks       = ["0.0.0.0/0"]
  ipv6_cidr_blocks  = ["::/0"]
  security_group_id = aws_security_group.app.id
  description       = "经 NAT 出网：数据面 SSH、SSM、apt、S3、支付回调"
}
