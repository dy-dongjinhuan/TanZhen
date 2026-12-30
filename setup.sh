#!/bin/sh
# 探真本地自部署：克隆上游 Dubias（检测引擎+参考库）到同级目录，安装依赖
set -e
cd "$(dirname "$0")/.."
if [ ! -d dubias ]; then
  git clone --depth 1 https://github.com/Ikaleio/dubias.git dubias
else
  echo "dubias 已存在，更新中..."; git -C dubias pull --ff-only || true
fi
cd TanZhen 2>/dev/null || cd "$(basename "$OLDPWD")" 2>/dev/null || true
# 回到本仓库目录（setup.sh 所在目录）
cd "$(dirname "$0")"
if ! command -v bun >/dev/null 2>&1; then
  echo "未找到 Bun，请先安装：curl -fsSL https://bun.sh/install | bash"; exit 1
fi
bun install
echo ""
echo "完成。启动：PORT=8787 bun run server.ts"
echo "然后打开 http://localhost:8787"
echo "可选：Cloudflare Turnstile 机器人验证——把 Secret Key 写入本目录 turnstile-secret.txt（或设 TURNSTILE_SECRET_FILE），并把 server.ts 里的 TURNSTILE_SITE_KEY 换成你自己的；不写则自动关闭验证。"
