#!/usr/bin/env bash
# Replaces the three API processes one after another while people work: `release.sh [rounds] [crash]`.
# With `crash` a process dies in the middle of its requests. Otherwise it finishes them first.
set -euo pipefail
cd "$(dirname "$0")/.."
for _ in $(seq "${1:-1}"); do
  for n in 1 2 3; do
    port=530$n
    [ "${2:-}" = crash ] || { touch "$LAB_DIR/resting-$port"; sleep 20; }
    kill -9 "$(cat "$LAB_DIR/api-$n.pid")"
    touch "$LAB_DIR/resting-$port"
    LAB_INSTANCE=$n PORT=$port node --import tsx simulations/api.ts >>"$LAB_DIR/log/api-$n.log" 2>&1 & echo $! >"$LAB_DIR/api-$n.pid"
    until curl -sf --noproxy 127.0.0.1 "http://127.0.0.1:$port/api/platform-health" >/dev/null; do sleep 0.3; done
    rm -f "$LAB_DIR/resting-$port"
    echo "$(date -u +%T) replaced $n"
    sleep 6
  done
done
