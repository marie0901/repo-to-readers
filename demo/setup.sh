#!/bin/sh
# Asks for the Atlassian account email and an API token and stores them in demo.env (this folder only).
# The token is not shown while you paste it. Nothing is sent anywhere by this script.
set -e
cd "$(dirname "$0")"
printf 'Confluence site address (for example https://your-site.atlassian.net): '
read -r SITE
SITE="${SITE%/}"; SITE="${SITE%/wiki}"
printf 'Atlassian account email: '
read -r EMAIL
printf 'API token (paste, it stays hidden, then Enter): '
stty -echo; read -r TOKEN; stty echo; printf '\n'
[ -n "$SITE" ] && [ -n "$EMAIL" ] && [ -n "$TOKEN" ] || { echo "Empty value, nothing saved."; exit 1; }
case "$SITE$EMAIL$TOKEN" in *"'"*) echo "A value contains a quote character, nothing saved."; exit 1 ;; esac
umask 077
{
  echo "CONFLUENCE_URL=$SITE/wiki"
  echo "CONFLUENCE_USERNAME='$EMAIL'"
  echo "CONFLUENCE_API_TOKEN='$TOKEN'"
} > demo.env
echo "Saved to demo.env (token length: ${#TOKEN}). Tell Claude: ready."
