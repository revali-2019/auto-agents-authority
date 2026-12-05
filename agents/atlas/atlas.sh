#!/usr/bin/env bash
# Run Atlas (the trading agent) in a Coder workspace.
#   ./agents/atlas/atlas.sh setup     # asks for the trade PIN once, saves it to ~/.atlas.env (only you can read it)
#   ./agents/atlas/atlas.sh start     # starts Atlas in the background
#   ./agents/atlas/atlas.sh status    # running or not, and the last lines of the log
#   ./agents/atlas/atlas.sh logs      # follow the log (Ctrl-C stops watching, not Atlas)
#   ./agents/atlas/atlas.sh stop
#   ./agents/atlas/atlas.sh restart
#   ./agents/atlas/atlas.sh update    # git pull, then restart
#   ./agents/atlas/atlas.sh run       # run in this terminal (foreground)
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
ENV_FILE="$HOME/.atlas.env"
LOG="$HOME/atlas.log"
PID_FILE="$HOME/.atlas.pid"

load_env() {
  [ -f "$ENV_FILE" ] || { echo "No settings yet. Run: $0 setup"; exit 1; }
  set -a; . "$ENV_FILE"; set +a
}
running() { [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; }

case "${1:-help}" in
  setup)
    command -v node >/dev/null || { echo "Node.js is not installed in this workspace."; exit 1; }
    read -r -p "App URL [https://ea-auto-agents.vercel.app]: " url
    read -r -s -p "Trade PIN (hidden): " pin; echo
    [ -n "$pin" ] || { echo "PIN is required."; exit 1; }
    umask 077
    printf 'APP_URL=%s\nTRADE_PIN=%s\nAGENT_NAME=Atlas\nPOLL_SEC=3\n' "${url:-https://ea-auto-agents.vercel.app}" "$pin" > "$ENV_FILE"
    echo "Saved to $ENV_FILE. Next: $0 start"
    ;;
  start)
    load_env
    if running; then echo "Atlas is already running (pid $(cat "$PID_FILE"))."; exit 0; fi
    nohup node "$HERE/atlas.mjs" >> "$LOG" 2>&1 &
    echo $! > "$PID_FILE"
    sleep 2
    if running; then echo "Atlas started (pid $(cat "$PID_FILE")). Log: $LOG"; tail -n 3 "$LOG"
    else echo "Atlas stopped right away. Last log lines:"; tail -n 10 "$LOG"; exit 1; fi
    ;;
  stop)
    if running; then kill "$(cat "$PID_FILE")"; rm -f "$PID_FILE"; echo "Atlas stopped."
    else rm -f "$PID_FILE"; echo "Atlas was not running."; fi
    ;;
  restart) "$0" stop; "$0" start ;;
  status)
    if running; then echo "Atlas is RUNNING (pid $(cat "$PID_FILE"))."; else echo "Atlas is STOPPED."; fi
    [ -f "$LOG" ] && { echo "--- last lines of $LOG"; tail -n 8 "$LOG"; }
    ;;
  logs) touch "$LOG"; tail -n 20 -f "$LOG" ;;
  update) git -C "$REPO" pull --ff-only; "$0" restart ;;
  run) load_env; exec node "$HERE/atlas.mjs" ;;
  *) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//' ;;
esac
