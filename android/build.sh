#!/usr/bin/env bash
# Requires Android SDK 35, JDK (or ECJ_JAR), npm, zip, and an existing signing identity.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ANDROID_SDK_ROOT:?Set ANDROID_SDK_ROOT to your Android SDK directory}"
: "${APK_KEYSTORE:?Set APK_KEYSTORE to the signing keystore}"
: "${APK_STOREPASS_FILE:?Set APK_STOREPASS_FILE to its password file}"
platform="$ANDROID_SDK_ROOT/platforms/android-35/android.jar"
tools_dir="$ANDROID_SDK_ROOT/build-tools/35.0.0"
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
mkdir -p "$build/classes" "$build/dex" android/out
npm run build
"$tools_dir/aapt2" compile --dir android/res -o "$build/resources.zip"
"$tools_dir/aapt2" link -o "$build/base.apk" -I "$platform" --manifest android/AndroidManifest.xml -A dist "$build/resources.zip"
sources=(android/src/jp/tsuzuri/memo/*.java)
if [[ -n "${ECJ_JAR:-}" ]]; then
  java -jar "$ECJ_JAR" -proc:none -1.8 -encoding UTF-8 -bootclasspath "$platform:$tools_dir/core-lambda-stubs.jar" -d "$build/classes" "${sources[@]}"
else
  javac -source 8 -target 8 -encoding UTF-8 -bootclasspath "$platform:$tools_dir/core-lambda-stubs.jar" -d "$build/classes" "${sources[@]}"
fi
(cd "$build/classes" && zip -qr "$build/classes.jar" .)
"$tools_dir/d8" --lib "$platform" --min-api 29 --output "$build/dex" "$build/classes.jar"
(cd "$build/dex" && zip -q "$build/base.apk" classes.dex)
"$tools_dir/zipalign" -f 4 "$build/base.apk" "$build/aligned.apk"
"$tools_dir/apksigner" sign --ks "$APK_KEYSTORE" --ks-key-alias "${APK_KEY_ALIAS:-tsuzuri}" --ks-pass "file:$APK_STOREPASS_FILE" --v4-signing-enabled false --out android/out/tsuzuri-2.0.0.apk "$build/aligned.apk"
"$tools_dir/apksigner" verify --verbose --print-certs android/out/tsuzuri-2.0.0.apk
