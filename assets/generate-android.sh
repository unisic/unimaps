#!/bin/sh
# Regenerates the Android launcher icons and splash screens from assets/*.png (needs ImageMagick for the fix-up).
# @capacitor/assets insets the adaptive foreground to 72dp of the 108dp layer; icon-foreground.png is the maskable
# icon (art already inside the 66% safe zone), so the insets go and the foreground is rebuilt at full layer size.
set -eu
cd "$(dirname "$0")/.."
npx --yes @capacitor/assets@4.0.0 generate --android \
  --iconBackgroundColor '#0f0e15' --iconBackgroundColorDark '#0f0e15' \
  --splashBackgroundColor '#0f0e15' --splashBackgroundColorDark '#0f0e15'
res=android/app/src/main/res
for xml in ic_launcher ic_launcher_round; do
  cat > "$res/mipmap-anydpi-v26/$xml.xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
XML
done
for d in ldpi:81 mdpi:108 hdpi:162 xhdpi:216 xxhdpi:324 xxxhdpi:432; do
  magick assets/icon-foreground.png -resize "${d#*:}x${d#*:}" "$res/mipmap-${d%:*}/ic_launcher_foreground.png"
done
rm -f "$res"/mipmap-*/ic_launcher_background.png
