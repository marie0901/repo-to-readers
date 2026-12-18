#!/bin/sh
# Makes walkthrough/audio/NN.mp3 from the narrator text of each scene in walkthrough/index.html
# (the `say` fields of PLAN), with the macOS system voice, and prints each file's length.
# The Apple system voices are for personal, non-commercial use: replace them for a public video.
set -e
cd "$(dirname "$0")/walkthrough"
NODE=$(command -v node || echo /opt/homebrew/bin/node)
TMP=$(mktemp -d)
"$NODE" -e '
const fs = require("fs");
const html = fs.readFileSync("index.html", "utf8");
const m = /const PLAN = (\[[\s\S]*?\n\]);/.exec(html);
const PLAN = eval(m[1]);
PLAN.forEach((p, i) => fs.writeFileSync(process.argv[1] + "/" + String(i + 1).padStart(2, "0") + ".txt", p.say));
console.log(PLAN.length + " scenes");
' "$TMP"
rm -f audio/*.mp3
for f in "$TMP"/*.txt; do
  n=$(basename "$f" .txt)
  say -v "Ava (Premium)" -r 172 -o "$TMP/$n.aiff" -f "$f"
  /opt/homebrew/bin/ffmpeg -loglevel error -y -i "$TMP/$n.aiff" -ac 1 -ar 44100 -b:a 64k "audio/$n.mp3"
  printf '%s %s\n' "$n" "$(/opt/homebrew/bin/ffprobe -v error -show_entries format=duration -of csv=p=0 "audio/$n.mp3")"
done
rm -rf "$TMP"
