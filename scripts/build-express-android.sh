#!/usr/bin/env bash
# A configuração do Firebase deve ser obtida fora do repositório.
set -euo pipefail
umask 077
variant="${EXPRESS_ANDROID_VARIANT:-motoboy}"
case "$variant" in motoboy|parceiros|clientes) ;; *) exit 2 ;; esac
root="$(git rev-parse --show-toplevel)"
google="$(realpath "${1:?Passe o google-services.json do aplicativo selecionado}")"
output="$(realpath -m "${2:?Informe o caminho de saída do APK}")"
test -r "$google"
test ! -e "$output" || { echo 'Escolha um caminho novo para o APK.' >&2; exit 1; }
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
git -C "$root" archive HEAD | tar -x -C "$work"
cd "$work"
npm ci --no-audit --no-fund
npm run build:web
cp www/firebase-config.example.js www/firebase-config.js
npx --no-install cap add android
cp google-services.json android/app/google-services.json
node scripts/prepare-android.mjs
npx --no-install cap sync android
cp "$google" android/app/google-services.json
node "scripts/$variant-android.mjs"
(cd android && bash gradlew :app:assembleDebug)
apk=android/app/build/outputs/apk/debug/app-debug.apk
tools="${ANDROID_HOME:?Defina ANDROID_HOME}/build-tools/35.0.0"
"$tools/apksigner" verify "$apk"
"$tools/aapt" dump badging "$apk" >badging.txt
grep -F "package: name='com.fmrpbr.express.$variant'" badging.txt
grep -F 'android.permission.POST_NOTIFICATIONS' badging.txt
cp -n "$apk" "$output"
sha256sum "$output"
