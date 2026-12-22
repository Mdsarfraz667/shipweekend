#!/usr/bin/env bash
# Runs the join race test file RUNS times in a row (default 20) against the real
# test database and stops with a non-zero exit code on the first failing run.
#   bash scripts/race-loop.sh          # 20 runs
#   RUNS=5 bash scripts/race-loop.sh   # fewer runs
# Each run itself repeats every race scenario 20 times (see the test file).
set -euo pipefail

cd "$(dirname "$0")/.."

RUNS="${RUNS:-20}"
TEST_FILE="tests/integration/join-race.test.ts"
LOG_DIR="$(mktemp -d)"
trap 'rm -rf "$LOG_DIR"' EXIT

start=$(date +%s)
for run in $(seq 1 "$RUNS"); do
  log="$LOG_DIR/run-$run.log"
  run_start=$(date +%s)
  if pnpm exec vitest run "$TEST_FILE" --silent=false --reporter=verbose >"$log" 2>&1; then
    waiters=$(grep -o 'scenario [12]: lock waiters observed in gated iterations: [0-9,]*' "$log" | sed 's/lock waiters observed in gated iterations/lock waiters/' | paste -sd ';' -)
    echo "run $run/$RUNS: PASS ($(( $(date +%s) - run_start ))s) ${waiters}"
  else
    echo "run $run/$RUNS: FAIL ($(( $(date +%s) - run_start ))s) — output:"
    tail -n 80 "$log"
    exit 1
  fi
done
echo "race-loop: all $RUNS runs passed in $(( $(date +%s) - start ))s"
