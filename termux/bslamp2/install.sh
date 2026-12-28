#!/data/data/com.termux/files/usr/bin/bash
# 光唤醒（Termux 版）一次安装脚本：检查 node、建数据目录、写入 wake 命令
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
if ! command -v node >/dev/null 2>&1; then
  echo "✗ 还没装 Node.js。请先运行： pkg update -y && pkg install -y nodejs"
  exit 1
fi
if ! node -v >/dev/null 2>&1; then
  echo "✗ node 已安装但无法运行（可能缺少运行库）。请先执行： pkg update -y && pkg upgrade -y && node -v"
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "✗ Node 版本太低（$(node -v)），需要 22 或更高： pkg install -y nodejs"
  exit 1
fi
mkdir -p "$DIR/data"
chmod 700 "$DIR/data" 2>/dev/null || true
if [ -f "$DIR/data/auth.json" ]; then chmod 600 "$DIR/data/auth.json" 2>/dev/null || true; fi
chmod +x "$DIR/start-web.sh" 2>/dev/null || true
# 写入/更新 wake 命令（alias 放在 ~/.bashrc）
LINE="alias wake='bash $DIR/start-web.sh'"
if [ -f "$HOME/.bashrc" ] && grep -q "^alias wake=" "$HOME/.bashrc" 2>/dev/null; then
  sed -i "s|^alias wake=.*|$LINE|" "$HOME/.bashrc"
else
  mkdir -p "$HOME"
  printf '\n# 光唤醒：输入 wake 启动控制页面\n%s\n' "$LINE" >> "$HOME/.bashrc"
fi
echo "✓ 已就绪（Node $(node -v)）"
echo "  下一步：关掉并重新打开 Termux（或执行 source ~/.bashrc），输入： wake"
echo "  然后手机 Chrome 打开： http://127.0.0.1:8787/"
echo "  如果页面提示未登录：先在电脑上运行 node qr-login-server.mjs 扫码，"
echo "  再把电脑目录下的 data/auth.json 复制到手机 ~/bslamp2/data/ 即可。"
