#!/data/data/com.termux/files/usr/bin/bash
# 光唤醒 Web 启动脚本（Termux）
cd "$(dirname "$0")" || exit 1
export WAKE_DATA_DIR="${WAKE_DATA_DIR:-$PWD/data}"
export MIJIA_CLOUD_LIB="${MIJIA_CLOUD_LIB:-$PWD/mijia-cloud/scripts}"
exec node app/wake-web.mjs --host 127.0.0.1 --port "${WAKE_WEB_PORT:-8787}"
