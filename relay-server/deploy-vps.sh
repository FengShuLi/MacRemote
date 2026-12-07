#!/usr/bin/env bash
set -euo pipefail

# 在你的 Linux VPS 上一键部署 Mac Remote 中转服务端（支持 Ubuntu/Debian/CentOS）
# 用法:
#   1. 将整个 relay-server 目录上传到 VPS 的 /opt/mac-remote-relay
#   2. 在 VPS 上执行: sudo bash /opt/mac-remote-relay/deploy-vps.sh

TARGET_DIR="/opt/mac-remote-relay"
mkdir -p "$TARGET_DIR"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ "$SCRIPT_DIR" != "$TARGET_DIR" ]; then
  cp -r "$SCRIPT_DIR/"* "$TARGET_DIR/"
fi

cd "$TARGET_DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "未检测到 Node.js，请先安装 Node.js >= 20 (例如 curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs)"
  exit 1
fi

npm install --omit=dev

cp "$TARGET_DIR/mac-remote-relay.service" /etc/systemd/system/mac-remote-relay.service
systemctl daemon-reload
systemctl enable mac-remote-relay
systemctl restart mac-remote-relay

echo "✅ Mac Remote Relay Server 已启动！"
echo "   状态检查: systemctl status mac-remote-relay"
echo "   健康检查: curl http://127.0.0.1:8787/health"
echo "   请确认 VPS 防火墙/安全组已放行 8787 端口（或配置 Nginx 443 WSS 反代）。"
