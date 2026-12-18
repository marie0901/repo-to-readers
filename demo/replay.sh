#!/bin/sh
# Publishes petalpost/product-docs commit by commit, oldest first, so that every page in Confluence
# gets the versions it has in Git. Usage: ./replay.sh [first] [last]   (numbers of commits, from 1)
# Reads demo.env; prints no credentials. PAUSE=seconds between commits (default 35).
set -e
cd "$(dirname "$0")"
export PATH="$PWD/../.tools/node/bin:$PATH" # the project's Node 24
REPO=petalpost/product-docs
CFG="$PWD/petalpost.local.yml"
set -a; . ./demo.env; set +a
[ -n "$CONFLUENCE_USERNAME" ] && [ -n "$CONFLUENCE_API_TOKEN" ] || { echo "demo.env: CONFLUENCE_USERNAME or CONFLUENCE_API_TOKEN is empty"; exit 2; }
trap 'git -C "$REPO" checkout -q main' EXIT
i=0
for c in $(git -C "$REPO" rev-list --reverse main); do
  i=$((i+1))
  [ "$i" -lt "${1:-1}" ] && continue
  [ "$i" -gt "${2:-999}" ] && break
  git -C "$REPO" checkout -q "$c"
  echo "== $i $(git -C "$REPO" log -1 --format='%ad %s' --date=short)"
  node ../sender/bin/confluence-inbox.js --dir "$REPO" --config "$CFG" publish | tail -n +2
  sleep "${PAUSE:-35}"
done
