#!/bin/sh
set -eu
cd "$(dirname "$0")"
for f in *.svg; do
  rsvg-convert -w 512 -h 512 "$f" -o "${f%.svg}.png"
done
ls -la *.png
