#!/usr/bin/env bash
# Lane wb-main, once before the flows (env UDID, BUNDLE, DATA): two MP4s into the simulator's Photos for TC-405 —
# a 4 s clip WITH sound (a speech-like tone) and a 2 s clip WITHOUT any audio track. Never fails the lane by itself: when the
# files cannot be made, the video flows fail on their own and the log says why.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
W=$(mktemp -d)
python3 - "$W/tone.wav" <<'PY'
import math, struct, sys, wave
rate, secs = 44100, 4
w = wave.open(sys.argv[1], "wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
frames = bytearray()
for i in range(rate * secs):
    t = i / rate
    f = 140 + 40 * math.sin(2 * math.pi * 1.7 * t)           # a wandering pitch
    env = 0.55 + 0.45 * math.sin(2 * math.pi * 3.1 * t)       # syllable-like beat
    s = sum(math.sin(2 * math.pi * f * k * t) / k for k in range(1, 6))
    frames += struct.pack("<h", int(max(-1, min(1, 0.22 * env * s)) * 32767))
w.writeframes(bytes(frames)); w.close()
PY
afconvert -f m4af -d aac "$W/tone.wav" "$W/tone.m4a" || echo "::warning::afconvert failed"
xcrun swift "$HERE/make-video.swift" "$W/sound.mp4" 4 "$W/tone.m4a" || echo "::warning::make-video (sound) failed"
# 2 minutes with sound at 2 frames per second: long enough that "Create video" is still running when Cancel is tapped (TC-406).
python3 - "$W/long.wav" <<'PY'
import math, struct, sys, wave
rate, secs = 22050, 120
w = wave.open(sys.argv[1], "wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
fr = bytearray()
for i in range(rate * secs):
    t = i / rate
    s = math.sin(2 * math.pi * (150 + 50 * math.sin(2 * math.pi * 0.6 * t)) * t) * (0.5 + 0.5 * math.sin(2 * math.pi * 2.3 * t))
    fr += struct.pack("<h", int(0.25 * s * 32767))
w.writeframes(bytes(fr)); w.close()
PY
afconvert -f m4af -d aac "$W/long.wav" "$W/long.m4a" || echo "::warning::afconvert long failed"
xcrun swift "$HERE/make-video.swift" "$W/long.mp4" 120 "$W/long.m4a" 2 || echo "::warning::make-video (long) failed"
xcrun swift "$HERE/make-video.swift" "$W/silent.mp4" 2 || echo "::warning::make-video (silent) failed"
ls -l "$W"
for f in sound silent long; do
  [ -f "$W/$f.mp4" ] && { xcrun simctl addmedia "$UDID" "$W/$f.mp4" && echo "added $f.mp4"; } || echo "::warning::$f.mp4 missing"
done
# What the files really contain (tracks), for the evidence.
for f in sound silent; do
  [ -f "$W/$f.mp4" ] && { echo "== $f.mp4"; mdls -name kMDItemDurationSeconds -name kMDItemAudioChannelCount "$W/$f.mp4" 2>/dev/null || true; }
done
exit 0
