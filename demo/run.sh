#!/bin/sh
# Usage: ./run.sh plan | dry-run | publish      (reads demo.env; prints no credentials)
set -e
cd "$(dirname "$0")"
export PATH="$PWD/../.tools/node/bin:$PATH" # the project's Node 24
CLI="node ../sender/bin/confluence-inbox.js --dir shop"
case "$1" in
  plan) exec $CLI plan ;;
esac
set -a; . ./demo.env; set +a
[ -n "$CONFLUENCE_USERNAME" ] && [ -n "$CONFLUENCE_API_TOKEN" ] || { echo "demo.env: CONFLUENCE_USERNAME or CONFLUENCE_API_TOKEN is empty"; exit 2; }
case "$1" in
  dry-run) exec $CLI publish --dry-run ;;
  publish) exec $CLI publish ;;
  *) echo "usage: run.sh plan | dry-run | publish"; exit 2 ;;
esac
