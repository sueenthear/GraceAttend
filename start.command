#!/usr/bin/env bash
set -euo pipefail

# Switch to the directory containing this script (needed when double-clicked in Finder)
cd "$(dirname "$0")"

# Ensure common macOS paths for uv (official installer & Homebrew) are available
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

if ! command -v uv >/dev/null 2>&1; then
  echo "未检测到 uv，请先在终端运行以下命令安装："
  echo '  curl -LsSf https://astral.sh/uv/install.sh | sh'
  echo ""
  read -r -p "按回车键退出..."
  exit 1
fi

uv run graceattend --host 0.0.0.0 --port 8000
