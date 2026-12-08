#!/usr/bin/env bash
# Keeps the mobile demo alive and self-healing: the backend, a public tunnel, and the address the team QR resolves to.
# Run:  ./scripts/run-demo.sh   (leave it running; it restarts anything that stops and republishes the new address)
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; REPO="adithyameroju/Claim-in-a-Clip"; LOG=/tmp/cc-tunnel.log
cd "$ROOT/backend"
command -v caffeinate >/dev/null && { caffeinate -dims -w $$ & }
ensure_server() { curl -s -m 3 localhost:8787/health >/dev/null || { (node --env-file=.env server.js >/tmp/cc-server.log 2>&1 &); sleep 2; }; }
publish() { # writes tunnel.json on the 'tunnel' branch (address only, no secrets)
  local body sha; body=$(printf '{"url":"%s","updated":"%s"}' "$1" "$(date -u +%FT%TZ)" | base64 | tr -d '\n')
  sha=$(gh api "repos/$REPO/contents/tunnel.json?ref=tunnel" --jq .sha 2>/dev/null || true)
  gh api -X PUT "repos/$REPO/contents/tunnel.json" -f message="demo address" -f content="$body" -f branch=tunnel ${sha:+-f sha="$sha"} >/dev/null
}
while true; do
  ensure_server
  : > "$LOG"; cloudflared tunnel --url http://localhost:8787 >"$LOG" 2>&1 & TP=$!
  URL=""; for i in $(seq 1 40); do URL=$(grep -o "https://[a-z0-9-]*\.trycloudflare\.com" "$LOG" | tail -1); [ -n "$URL" ] && break; sleep 2; done
  if [ -n "$URL" ]; then sleep 8; publish "$URL" && echo "$(date +%T) live at $URL"; fi
  # watchdog: restart the tunnel when it stops answering
  fails=0; while kill -0 $TP 2>/dev/null; do ensure_server
    if curl -s -m 8 -o /dev/null "$URL/health"; then fails=0; else fails=$((fails+1)); fi
    [ $fails -ge 3 ] && break; sleep 20; done
  kill $TP 2>/dev/null; sleep 3
done
