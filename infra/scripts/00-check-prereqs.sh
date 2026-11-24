#!/usr/bin/env bash
# Verifies required tools are installed and Floci is reachable.
set -uo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh

fail=0
need() {
  if command -v "$1" >/dev/null 2>&1; then echo "ok      $1"; else echo "MISSING $1  -> $2"; fail=1; fi
}
need node "https://nodejs.org (v20+)"
need npm "ships with node"
need git "https://git-scm.com"
need docker "Docker Desktop (WSL2 backend on Windows)"
need aws "AWS CLI v2"
need gitleaks "https://github.com/gitleaks/gitleaks (winget install gitleaks)"
need jq "https://jqlang.org"
need curl "ships with Git Bash"
command -v gh >/dev/null 2>&1 && echo "ok      gh" || echo "warn    gh not found (needed only for PRs)"

if command -v docker >/dev/null 2>&1; then
  docker info >/dev/null 2>&1 && echo "ok      docker daemon running" || { echo "MISSING docker daemon not running"; fail=1; }
fi
if curl -fsS -m 3 "$FLOCI_ENDPOINT/_floci/health" >/dev/null 2>&1 || curl -sS -m 3 -o /dev/null "$FLOCI_ENDPOINT"; then
  echo "ok      Floci reachable at $FLOCI_ENDPOINT"
else
  echo "warn    Floci not reachable (run: docker compose -f infra/docker-compose.yml up -d)"
fi
exit $fail
