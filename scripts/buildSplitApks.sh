#!/bin/bash
# One signed APK per architecture, in the folder given, named like the other files of the release.
# F-Droid downloads them: keep the names equal to fdroid/fr.breezeapps.yfokon.yml
set -euo pipefail

out=$1
version=$(node -p "require('./package.json').version")
apks=src-tauri/gen/android/app/build/outputs/apk

pnpm tauri android build --apk --split-per-abi

mkdir -p "$out"
cp "$apks/arm/release/app-arm-release.apk" "$out/Yfokon_${version}_armeabi-v7a.apk"
cp "$apks/arm64/release/app-arm64-release.apk" "$out/Yfokon_${version}_arm64-v8a.apk"
cp "$apks/x86/release/app-x86-release.apk" "$out/Yfokon_${version}_x86.apk"
cp "$apks/x86_64/release/app-x86_64-release.apk" "$out/Yfokon_${version}_x86_64.apk"
