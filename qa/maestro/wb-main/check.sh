#!/usr/bin/env bash
# Lane wb-main, after the flows (env UDID, BUNDLE, DATA, OUT): what the app left in its data folder (TC-406: no half-made video
# after Cancel; TC-410: nothing left after Delete all) → <OUT>/data-files.txt for the evidence. Never fails the lane.
find "$DATA" -type f \( -path '*Documents*' -o -path '*Library/Application Support*' \) -exec ls -l {} \; 2>/dev/null | sed "s#$DATA##" | sort -k9 > "$OUT/data-files.txt" || true
wc -l "$OUT/data-files.txt" || true
exit 0
