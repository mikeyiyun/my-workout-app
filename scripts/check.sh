#!/bin/sh
# Every check this repo has, in one place: run by the pre-commit hook and by the publish workflow.
# Usage: sh scripts/check.sh [--staged]   (from anywhere in the repo; the hook passes --staged, see check-pages.js)
set -e
cd "$(dirname "$0")/.."
python3 scripts/build-catalog.py --check
node scripts/check-pages.js "$@"
node --test --test-reporter=dot tests/*.test.js
