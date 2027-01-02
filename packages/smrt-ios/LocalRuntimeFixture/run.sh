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
# An optional unpacked candidate package is selected at bundle time only.
sql_package=$(cd "$repo/packages/core/node_modules/@happyvertical/sql" && pwd -P)
sql_entry=${SMRT_IOS_FIXTURE_SQL_DIR:-$sql_package}/dist/index.js
[[ -f "$sql_entry" ]] || { echo "Missing SDK SQL entry" >&2; exit 1; }
NODE_PATH="$sql_package/../..:$repo/packages/core/node_modules:$repo/node_modules" "$repo/node_modules/.bin/esbuild" \
  "$here/diagnostic.mjs" "--alias:@happyvertical/sql=$sql_entry" --bundle --platform=node --format=esm --target=node26 \
  '--banner:js=import { createRequire as createBundleRequire } from "node:module"; const require = createBundleRequire(import.meta.url);' \
  --external:@duckdb/node-api --external:@libsql/client '--external:*.node' --outfile="$app/diagnostic.mjs"
node --check "$app/diagnostic.mjs"

xcrun --sdk iphonesimulator swiftc -parse-as-library "$here/LocalRuntimeFixture.swift" "$here/../Sources/SmrtIosNative/Local/LocalRuntimeStorage.swift" \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" -target arm64-apple-ios17.0-simulator \
  -F "$framework" -framework NodeMobile -Xlinker -rpath -Xlinker @executable_path/Frameworks \
  -o "$app/SmrtLocalRuntimeFixture"

xcrun simctl install "$device" "$app"
launch_and_check() {
  local launch pid container state result
  launch=$(xcrun simctl launch "$device" "$bundle")
  launched=true
  pid=${launch##* }
  container=$(xcrun simctl get_app_container "$device" "$bundle" data)
  state="$container/Library/Application Support/SmrtLocalRuntime"
  result="$state/rendered.json"
  for ((attempt = 0; attempt < 60; attempt++)); do
    if [[ -f "$state/failed" ]] && [[ $(head -n1 "$state/failed" 2>/dev/null) == "$pid" ]]; then
      tail -n +2 "$state/failed" >&2
      return 1
    fi
    if [[ -f "$result" ]] && jq -e --argjson pid "$pid" '
      .pid == $pid and .node == "v26.12.1" and .platform == "ios"' "$result" >/dev/null; then
      cp "$result" "$1"
      cat "$1"
      echo
      return 0
    fi
    sleep 0.5
  done
  echo "The expected diagnostic did not render." >&2
  return 1
}

launch_and_check "$work/first.json"
if jq -e '.status == "blocked"' "$work/first.json" >/dev/null; then
  [[ -z ${SMRT_IOS_FIXTURE_SQL_DIR:-} ]] || { echo 'Candidate refused protected storage.' >&2; exit 1; }
  jq -e '.strictPrivateRootRefused and .trustedParentRefused' "$work/first.json" >/dev/null
  exit 0
fi
xcrun simctl terminate "$device" "$bundle"
launched=false
launch_and_check "$work/second.json"
jq -es 'all(.[]; .status == "protected" and .missingRootRefused and .outsideRefused and .after > 0)
  and .[0].pid != .[1].pid and .[0].after == .[1].before' "$work/first.json" "$work/second.json" >/dev/null
