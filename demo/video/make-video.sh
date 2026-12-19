#!/bin/sh
# Renders demo/video/index.html frames with headless Chrome and joins them with the Piper narration
# (audio/NN.wav, from narration.json) into repo-to-readers.mp4. Needs ffmpeg and Google Chrome.
set -e
cd "$(dirname "$0")"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
W=$(mktemp -d)
# scene order = narration order; parts of one scene share its narration
SCENES="problem:1 app:1 scheme:1 propose:1 publish:1 tree:1 diagram:1 jira:1 back:2 guard:3 ci:1 close:1"
i=0; : > "$W/list.txt"
for sp in $SCENES; do
  i=$((i+1)); n=$(printf '%02d' $i); s=${sp%%:*}; parts=${sp##*:}
  dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "audio/$n.wav")
  seg=$(echo "($dur + 0.9) / $parts" | bc -l)
  k=1
  while [ $k -le $parts ]; do
    "$CHROME" --headless=new --disable-gpu --hide-scrollbars --user-data-dir="$W/profile" \
      --window-size=1920,1080 --virtual-time-budget=6000 --screenshot="$W/$n-$k.png" \
      "file://$PWD/index.html#$s-$k" >/dev/null 2>&1
    ffmpeg -loglevel error -y -loop 1 -framerate 30 -t "$seg" -i "$W/$n-$k.png" \
      -vf "scale=1920:1080,format=yuv420p" -c:v libx264 -preset medium -crf 18 -r 30 "$W/v$n-$k.mp4"
    echo "file '$W/v$n-$k.mp4'" >> "$W/list.txt"
    k=$((k+1))
  done
  # narration of the scene followed by a short pause
  ffmpeg -loglevel error -y -i "audio/$n.wav" -af "apad=pad_dur=0.9" -ar 44100 -ac 1 "$W/a$n.wav"
  echo "file '$W/a$n.wav'" >> "$W/alist.txt"
  echo "$n $s $dur"
done
ffmpeg -loglevel error -y -f concat -safe 0 -i "$W/list.txt" -c copy "$W/video.mp4"
ffmpeg -loglevel error -y -f concat -safe 0 -i "$W/alist.txt" -c pcm_s16le "$W/audio.wav"
ffmpeg -loglevel error -y -i "$W/video.mp4" -i "$W/audio.wav" -c:v copy -c:a aac -b:a 160k -shortest repo-to-readers.mp4
cp "$W"/[0-9]*-*.png frames/ 2>/dev/null || { mkdir -p frames; cp "$W"/[0-9]*-*.png frames/; }
rm -rf "$W"
ffprobe -v error -show_entries format=duration -of csv=p=0 repo-to-readers.mp4
