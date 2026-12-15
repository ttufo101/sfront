#!/bin/bash
# Starland 控制面基础环境（Ubuntu 26.04 LTS）
# 幂等：可重复执行
set -euo pipefail

PUBKEY='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEBsOJpP6K1HmierKj32hqHjQO0oqekdDxaairuybBZI starland-deployer'

echo "[1/5] 时区 Asia/Shanghai"
ln -sf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime
echo 'Asia/Shanghai' > /etc/timezone

echo "[2/5] 基础包"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
  chrony ca-certificates curl wget tar gzip unzip jq rsync \
  vim-tiny less mtr-tiny traceroute dnsutils net-tools iproute2 tzdata \
  >/dev/null 2>&1 || apt-get install -y -qq chrony ca-certificates curl wget tar gzip unzip jq rsync vim-tiny less mtr-tiny traceroute dnsutils net-tools iproute2 tzdata

echo "[3/5] chrony 指向 EC2 Time Sync"
cat > /etc/chrony/chrony.conf <<'CHRONY'
# EC2 Amazon Time Sync Service（同 region 内网，不走 NAT）
server 169.254.169.123 prefer iburst minpoll 4 maxpoll 4
pool ntp.ubuntu.com iburst maxsources 2
keyfile /etc/chrony/chrony.keys
driftfile /var/lib/chrony/chrony.drift
logdir /var/log/chrony
rtcsync
makestep 1.0 3
CHRONY
systemctl enable chrony >/dev/null 2>&1 || true
systemctl restart chrony

echo "[4/5] deployer 账号（免密 sudo + 发布公钥）"
if ! id deployer >/dev/null 2>&1; then
  useradd -m -s /bin/bash deployer
fi
install -d -m 700 -o deployer -g deployer /home/deployer/.ssh
printf '%s\n' "$PUBKEY" > /home/deployer/.ssh/authorized_keys
chown deployer:deployer /home/deployer/.ssh/authorized_keys
chmod 600 /home/deployer/.ssh/authorized_keys
printf 'deployer ALL=(ALL) NOPASSWD: ALL\n' > /etc/sudoers.d/90-deployer
chmod 440 /etc/sudoers.d/90-deployer
visudo -cf /etc/sudoers.d/90-deployer >/dev/null

echo "[5/5] 内核参数"
cat > /etc/sysctl.d/99-starland.conf <<'SYSCTL'
fs.file-max = 1000000
fs.nr_open = 1000000
net.core.somaxconn = 4096
net.ipv4.tcp_max_syn_backlog = 8192
net.ipv4.ip_local_port_range = 10240 65000
net.ipv4.tcp_tw_reuse = 1
vm.swappiness = 10
SYSCTL
sysctl -q -p /etc/sysctl.d/99-starland.conf

echo "=== 结果 ==="
echo -n "hostname  : "; hostname
echo -n "timezone  : "; timedatectl show -p Timezone --value
echo -n "chrony    : "; systemctl is-active chrony
echo -n "deployer  : "; id deployer 2>/dev/null | cut -c1-60
echo -n "sudo      : "; sudo -u deployer sudo -n true 2>/dev/null && echo "NOPASSWD ok" || echo "FAIL"
echo -n "nr_open   : "; sysctl -n fs.nr_open
echo -n "somaxconn : "; sysctl -n net.core.somaxconn
echo -n "os        : "; . /etc/os-release; echo "$PRETTY_NAME"
