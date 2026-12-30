#!/usr/bin/env bash
set -euo pipefail

# Build outside the repo to keep fixtures and installed dependencies disposable.
if [[ $# != 2 || ! $2 =~ ^r[a-f0-9]{8,24}$ ]]; then
  echo 'Usage: build.sh EMPTY_WORKSPACE r<RANDOM_HEX> (requires JDK 21, Android SDK 36, Gradle 8.14.3)' >&2
  exit 2
fi
source_dir=$(cd "$(dirname "$0")" && pwd)
workspace=$(cd "$1" && pwd)
run_id=$2
if [[ -n $(find "$workspace" -mindepth 1 -maxdepth 1 -print -quit) ]]; then
  echo 'The build workspace must be empty.' >&2
  exit 2
fi

cd "$workspace"
npm install --ignore-scripts --no-audit --no-fund --no-save --registry=https://registry.npmjs.org \
  @capacitor/android@8.6.2 @electric-sql/pglite@0.5.16
assets=src/main/assets
java=src/main/java
mkdir -p "$assets/public/pglite/fs" "$java/com/happyvertical/smrt/capacitor/app" \
  "$java/com/happyvertical/smrt/qualification"
cp "$source_dir"/android/*.gradle "$source_dir"/android/gradle.properties .
cp "$source_dir"/android/AndroidManifest.xml src/main/
cp "$source_dir"/android/*.java "$java/com/happyvertical/smrt/qualification/"
cp "$source_dir"/../android/src/main/java/com/happyvertical/smrt/capacitor/app/{SmrtSqlitePlugin,SqlitePolicy}.java \
  "$java/com/happyvertical/smrt/capacitor/app/"
cp "$source_dir"/web/* "$assets/public/"
dist=node_modules/@electric-sql/pglite/dist
cp "$dist"/*.js "$dist"/*.wasm "$dist"/pglite.data "$assets/public/pglite/"
cp "$dist"/fs/*.js "$assets/public/pglite/fs/"
printf '%s\n' '{"appName":"SMRT storage qualification","webDir":"public","server":{"hostname":"localhost","androidScheme":"https"},"android":{"webContentsDebuggingEnabled":false}}' > "$assets/capacitor.config.json"
printf '%s\n' '[]' > "$assets/capacitor.plugins.json"

gradle_args=(--no-daemon --max-workers=2 "-PrunId=$run_id")
if [[ ${GRADLE_OFFLINE:-0} == 1 ]]; then gradle_args+=(--offline); fi
for version in 1 2; do
  "${GRADLE:-gradle}" "${gradle_args[@]}" "-PqualificationVersion=$version" :assembleDebug
  cp build/outputs/apk/debug/*-debug.apk "qualification-$version.apk"
done
