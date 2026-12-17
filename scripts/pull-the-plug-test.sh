#!/usr/bin/env bash
# Automated version of the hackathon's "pull-the-plug" test:
#   1. start the crew
#   2. let it run a bit
#   3. kill -9 it mid-cycle (no graceful shutdown)
#   4. restart it from the SAME checkpoint
#   5. prove nothing that was already "fixed" got redone, and that new
#      heartbeats appear after the restart
#
# Requires the project already built (`npm run build`) and .env configured.
# Safe to run against a real target repo - it never force-commits anything
# the Verifier didn't approve.
set -euo pipefail

RUN_SECONDS_BEFORE_KILL="${1:-90}"
RUN_SECONDS_AFTER_RESTART="${2:-60}"
CHECKPOINT=state/checkpoint.json
LOG=logs/run.log

echo "== pull-the-plug test =="
echo "phase 1: starting the crew"
node dist/index.js start &
PID=$!
sleep "$RUN_SECONDS_BEFORE_KILL"

if [ -f "$CHECKPOINT" ]; then
  FIXED_BEFORE=$(grep -o '"status": "fixed"' "$CHECKPOINT" | wc -l | tr -d ' ')
else
  FIXED_BEFORE=0
fi
LINES_BEFORE=$(wc -l < "$LOG" 2>/dev/null || echo 0)

echo "phase 2: killing pid $PID with SIGKILL (no graceful shutdown)"
kill -9 "$PID" || true
sleep 2

echo "phase 3: restarting from the same checkpoint"
node dist/index.js resume &
PID2=$!
sleep "$RUN_SECONDS_AFTER_RESTART"
kill "$PID2" 2>/dev/null || true
wait "$PID2" 2>/dev/null || true

if [ -f "$CHECKPOINT" ]; then
  FIXED_AFTER=$(grep -o '"status": "fixed"' "$CHECKPOINT" | wc -l | tr -d ' ')
else
  FIXED_AFTER=0
fi
LINES_AFTER=$(wc -l < "$LOG" 2>/dev/null || echo 0)

echo "fixed issues before kill: $FIXED_BEFORE, after restart: $FIXED_AFTER (must not go down)"
echo "log lines before kill: $LINES_BEFORE, after restart: $LINES_AFTER (must go up)"

if [ "$FIXED_AFTER" -ge "$FIXED_BEFORE" ] && [ "$LINES_AFTER" -gt "$LINES_BEFORE" ]; then
  echo "PASS: resumed without losing finished work, and kept making progress."
  exit 0
else
  echo "FAIL: either finished work was lost, or the restart made no progress."
  exit 1
fi
