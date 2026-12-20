"""Synthesizes demo/video/audio/NN.wav from narration.json with Kokoro (voice am_puck, speed 0.88).
Run with the project's Kokoro environment:  .tools/kokoro/bin/python demo/video/make-voice.py [scene-id]
Each sentence is synthesized on its own (the model works best on short chunks) and joined with short pauses."""
import json, re, sys, pathlib
import numpy as np, soundfile as sf
from kokoro_onnx import Kokoro

HERE = pathlib.Path(__file__).resolve().parent
MODEL = HERE.parents[1] / ".tools" / "kokoro-model"
VOICE, SPEED = "am_puck", 0.88
k = Kokoro(str(MODEL / "kokoro-v1.0.onnx"), str(MODEL / "voices-v1.0.bin"))
scenes = json.loads((HERE / "narration.json").read_text())
only = sys.argv[1] if len(sys.argv) > 1 else None
(HERE / "audio").mkdir(exist_ok=True)
for i, s in enumerate(scenes, 1):
    if only and s["id"] != only:
        continue
    parts, sr = [], 24000
    for sent in re.split(r"(?<=[.?!])\s+", s["say"].strip()):
        audio, sr = k.create(sent, voice=VOICE, speed=SPEED, lang="en-us")
        parts += [audio, np.zeros(int(sr * 0.28), dtype=audio.dtype)]
    out = np.concatenate(parts)
    sf.write(HERE / "audio" / f"{i:02d}.wav", out, sr)
    print(f"{i:02d} {s['id']} {len(out) / sr:.1f}s")
