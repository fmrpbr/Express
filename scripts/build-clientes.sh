#!/usr/bin/env bash
set -euo pipefail
EXPRESS_ANDROID_VARIANT=clientes exec "$(dirname "$0")/build-express-android.sh" "$@"
