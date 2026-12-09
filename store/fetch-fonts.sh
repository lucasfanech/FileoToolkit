#!/bin/sh
# Polices de secours (OFL, Google Fonts) pour rendre les visuels Play Store dans toutes les écritures.
set -e
cd "$(dirname "$0")" && mkdir -p .fonts && cd .fonts
B=https://raw.githubusercontent.com/google/fonts/main/ofl
for p in "notosansdevanagari/NotoSansDevanagari%5Bwdth,wght%5D.ttf" "notosansbengali/NotoSansBengali%5Bwdth,wght%5D.ttf" \
         "notosansarabic/NotoSansArabic%5Bwdth,wght%5D.ttf" "notosanssc/NotoSansSC%5Bwght%5D.ttf" "notosansjp/NotoSansJP%5Bwght%5D.ttf"; do
  f=$(basename "$p" | sed 's/%5B.*//')
  [ -f "$f.ttf" ] || curl -sSfL -o "$f.ttf" "$B/$p"
done
