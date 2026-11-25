#!/usr/bin/env bash
# Runs all scripted security tests (ST-01 ... ST-20) against the deployed stack and writes
# docs/12-security-tests.md. Prerequisites: deploy-all.sh and seed.sh have been run.
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh   # puts aws/docker/gitleaks on the PATH on Windows
node tests/security/run.mjs
