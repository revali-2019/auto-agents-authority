#!/usr/bin/env bash
# Run the three trading agents (Scout, Trimmer, RedTeam) in a Coder workspace.
#   ./agents/trading/trading.sh start     # starts all three in the background (uses the PIN saved by atlas.sh setup)
#   ./agents/trading/trading.sh status    # which are running + last lines
#   ./agents/trading/trading.sh logs      # follow all three logs together (Ctrl-C stops watching only)
#   ./agents/trading/trading.sh stop
#   ./agents/trading/trading.sh restart
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$HOME/.atlas.env"
AGENTS=(Scout Trimmer RedTeam)
log() { echo "$HOME/trading-$1.log"; }
pidf() { echo "$HOME/.trading-$1.pid"; }
running() { [ -f "$(pidf "$1")" ] && kill -0 "$(cat "$(pidf "$1")")" 2>/dev/null; }

case "${1:-help}" in
  start)
    [ -f "$ENV_FILE" ] || { echo "No PIN saved yet. Run: ./agents/atlas/atlas.sh setup"; exit 1; }
    set -a; . "$ENV_FILE"; set +a
    for a in "${AGENTS[@]}"; do
      if running "$a"; then echo "$a already running"; continue; fi
      AGENT="$a" nohup node "$HERE/agent.mjs" >> "$(log "$a")" 2>&1 &
      echo $! > "$(pidf "$a")"; echo "$a started (pid $!)"; sleep 1
    done
    ;;
  stop) for a in "${AGENTS[@]}"; do if running "$a"; then kill "$(cat "$(pidf "$a")")"; echo "$a stopped"; fi; rm -f "$(pidf "$a")"; done ;;
  restart) "$0" stop; "$0" start ;;
  status) for a in "${AGENTS[@]}"; do if running "$a"; then echo "$a RUNNING"; else echo "$a STOPPED"; fi; [ -f "$(log "$a")" ] && tail -n 3 "$(log "$a")"; done ;;
  logs) for a in "${AGENTS[@]}"; do touch "$(log "$a")"; done; tail -n 5 -f "$(log Scout)" "$(log Trimmer)" "$(log RedTeam)" ;;
  *) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//' ;;
esac
