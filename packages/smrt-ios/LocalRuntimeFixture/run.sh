#!/bin/bash
set -euo pipefail

# Run only against a dedicated, already booted arm64 iOS simulator.
[[ $# == 1 ]] || { echo "usage: $0 <dedicated booted simulator UUID>" >&2; exit 2; }
device=$1
[[ $device =~ ^[A-Fa-f0-9-]{36}$ ]] || { echo "A simulator UUID is required." >&2; exit 2; }
xcrun simctl list devices booted | grep -Fq "$device" || { echo "Boot the dedicated simulator first." >&2; exit 2; }

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/smrt-local-ios.XXXXXX")
bundle=com.happyvertical.smrt.local-runtime-fixture
launched=false
cleanup() {
  if $launched; then xcrun simctl terminate "$device" "$bundle" >/dev/null 2>&1 || true; fi
  rm -rf "$work"
}
trap cleanup EXIT
archive=$work/nodejs-mobile-ios-26.12.1-0.zip
if [[ -n ${SMRT_IOS_FIXTURE_ARCHIVE:-} ]]; then
  cp "$SMRT_IOS_FIXTURE_ARCHIVE" "$archive"
else
  curl -fLsS --retry 2 \
    https://github.com/fogtape/nodejs-mobile/releases/download/v26.12.1-0/nodejs-mobile-ios-26.12.1-0.zip \
    -o "$archive"
fi
printf '%s  %s\n' 7497ed7513016dd66c4ade068234f11374be4d9f58f47aaf63b857e4c968da1f "$archive" | shasum -a 256 -c
unzip -q "$archive" 'NodeMobile.xcframework/ios-arm64-simulator/*' -d "$work"
framework=$work/NodeMobile.xcframework/ios-arm64-simulator
app=$work/SmrtLocalRuntimeFixture.app
mkdir -p "$app/Frameworks"
ditto "$framework/NodeMobile.framework" "$app/Frameworks/NodeMobile.framework"
cp "$here/Info.plist" "$here/start.cjs" "$app/"
NODE_PATH="$repo/packages/core/node_modules:$repo/node_modules" "$repo/node_modules/.bin/esbuild" \
  "$here/diagnostic.mjs" --bundle --platform=node --format=esm --target=node26 \
  '--banner:js=import { createRequire as createBundleRequire } from "node:module"; const require = createBundleRequire(import.meta.url);' \
  --external:@duckdb/node-api --external:@libsql/client '--external:*.node' --outfile="$app/diagnostic.mjs"
node --check "$app/diagnostic.mjs"

xcrun --sdk iphonesimulator swiftc -parse-as-library "$here/LocalRuntimeFixture.swift" \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" -target arm64-apple-ios17.0-simulator \
  -F "$framework" -framework NodeMobile -Xlinker -rpath -Xlinker @executable_path/Frameworks \
  -o "$app/SmrtLocalRuntimeFixture"

xcrun simctl install "$device" "$app"
launch=$(xcrun simctl launch "$device" "$bundle")
launched=true
pid=${launch##* }
container=$(xcrun simctl get_app_container "$device" "$bundle" data)
state="$container/Library/Application Support/SmrtLocalRuntimeFixture"
for ((attempt = 0; attempt < 60; attempt++)); do
  if [[ -f "$state/failed" ]] && [[ $(head -n1 "$state/failed" 2>/dev/null) == "$pid" ]]; then
    tail -n +2 "$state/failed" >&2
    exit 1
  fi
  if [[ -f "$state/rendered.json" ]] && jq -e --argjson pid "$pid" '
    .pid == $pid and .node == "v26.12.1" and .platform == "ios" and .status == "blocked" and
    .strictPrivateRootRefused and .trustedParentRefused' "$state/rendered.json" >/dev/null; then
    [[ ! -e "$state/private-root.sqlite" && ! -e "$state/trusted-parent.sqlite" ]]
    cat "$state/rendered.json"
    echo
    exit 0
  fi
  sleep 0.5
done
echo "The expected diagnostic did not render." >&2
exit 1
