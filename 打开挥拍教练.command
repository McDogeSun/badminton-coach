#!/bin/zsh
# 双击启动：服务没开就先开（仅本机可访问），再用 Chrome 打开页面
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! curl -s -o /dev/null http://localhost:8765/; then
  nohup node serve.mjs >/dev/null 2>&1 &!
  for i in {1..30}; do curl -s -o /dev/null http://localhost:8765/ && break; sleep 0.2; done
fi
open -a "Google Chrome" http://localhost:8765/
