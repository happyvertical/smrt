#!/usr/bin/env bash
# Signs an Android release APK (v2+v3) using credentials from environment
# variables or secret files without ever printing secret values (#6569, slice U7).
#
# Usage:
#   sign-apk.sh <unsigned.apk> <signed.apk>
#
# Environment variables:
#   SMRT_APK_KEYSTORE                 Path to readable .p12/.jks keystore (required)
#   SMRT_APK_KEY_ALIAS                Key alias inside the keystore (required)
#   SMRT_APK_KEYSTORE_PASSWORD_FILE   Path to readable keystore password file
#   SMRT_APK_KEYSTORE_PASSWORD        Password value (written to a 0600 temp file and wiped on exit)
#   SMRT_APK_KEY_PASSWORD_FILE        Optional key password file (defaults to keystore password)
#   SMRT_APK_KEY_PASSWORD             Optional key password value
#   SMRT_APK_CHECKSUM_OUT             Optional path to write "<sha256>  <basename>" checksum file
#   APKSIGNER                         Optional path to apksigner binary
set -euo pipefail

die() { echo "sign-apk: $*" >&2; exit 1; }

[ $# -eq 2 ] || { echo "usage: $0 <unsigned.apk> <signed.apk>" >&2; exit 2; }
in_apk="$1"
out_apk="$2"
[ -f "$in_apk" ] || die "$in_apk is not a file"

keystore="${SMRT_APK_KEYSTORE:-}"
alias_name="${SMRT_APK_KEY_ALIAS:-}"
[ -n "$keystore" ] && [ -r "$keystore" ] || die "SMRT_APK_KEYSTORE is unset or not readable"
[ -n "$alias_name" ] || die "SMRT_APK_KEY_ALIAS is required"

tmp_files=()
cleanup() {
  for f in "${tmp_files[@]:-}"; do
    [ -n "$f" ] && rm -f "$f"
  done
}
trap cleanup EXIT

secret_file_path=""
make_secret_file() {
  local value="$1"
  local tmp
  tmp="$(mktemp)"
  chmod 600 "$tmp"
  printf '%s' "$value" > "$tmp"
  tmp_files+=("$tmp")
  secret_file_path="$tmp"
}

ks_pass_file="${SMRT_APK_KEYSTORE_PASSWORD_FILE:-}"
if [ -z "$ks_pass_file" ]; then
  [ -n "${SMRT_APK_KEYSTORE_PASSWORD:-}" ] || die "set SMRT_APK_KEYSTORE_PASSWORD_FILE or SMRT_APK_KEYSTORE_PASSWORD"
  make_secret_file "$SMRT_APK_KEYSTORE_PASSWORD"
  ks_pass_file="$secret_file_path"
else
  [ -r "$ks_pass_file" ] || die "SMRT_APK_KEYSTORE_PASSWORD_FILE is not readable"
fi

key_pass_args=()
if [ -n "${SMRT_APK_KEY_PASSWORD_FILE:-}" ]; then
  [ -r "$SMRT_APK_KEY_PASSWORD_FILE" ] || die "SMRT_APK_KEY_PASSWORD_FILE is not readable"
  key_pass_args=(--key-pass "file:$SMRT_APK_KEY_PASSWORD_FILE")
elif [ -n "${SMRT_APK_KEY_PASSWORD:-}" ]; then
  make_secret_file "$SMRT_APK_KEY_PASSWORD"
  key_pass_args=(--key-pass "file:$secret_file_path")
fi

apksigner="${APKSIGNER:-}"
if [ -z "$apksigner" ] && [ -n "${ANDROID_HOME:-}" ]; then
  apksigner="$(find -L "$ANDROID_HOME"/build-tools -maxdepth 2 -name apksigner 2>/dev/null | sort -V | tail -n1 || true)"
fi
[ -n "$apksigner" ] || apksigner="$(command -v apksigner || true)"
[ -n "$apksigner" ] || die "no apksigner found (set APKSIGNER, ANDROID_HOME, or add apksigner to PATH)"
command -v keytool >/dev/null || die "no keytool (JDK) found on PATH"

rm -f "$out_apk"
"$apksigner" sign \
  --ks "$keystore" \
  --ks-pass "file:$ks_pass_file" \
  --ks-key-alias "$alias_name" \
  "${key_pass_args[@]}" \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$out_apk" \
  "$in_apk"
[ -f "$out_apk" ] || die "apksigner wrote no output to $out_apk"

verified="$("$apksigner" verify --verbose --print-certs "$out_apk")" || die "apksigner verification failed for $out_apk"
printf '%s\n' "$verified" | grep -q 'Verified using v2 scheme (APK Signature Scheme v2): true' || die "$out_apk missing v2 signature"
printf '%s\n' "$verified" | grep -q 'Verified using v3 scheme (APK Signature Scheme v3): true' || die "$out_apk missing v3 signature"

cert="$(printf '%s\n' "$verified" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p' | head -n1 | tr 'A-F' 'a-f')"
expected="$(keytool -list -v -keystore "$keystore" -storepass:file "$ks_pass_file" -alias "$alias_name" | sed -n 's/^[[:space:]]*SHA256: //p' | head -n1 | tr -d ':' | tr 'A-F' 'a-f')"
[ -n "$expected" ] && [ "$cert" = "$expected" ] || die "APK signer certificate does not match keystore alias certificate"

if [ -n "${SMRT_APK_CHECKSUM_OUT:-}" ]; then
  if command -v sha256sum >/dev/null; then
    apk_sum="$(sha256sum "$out_apk" | awk '{print $1}')"
  else
    apk_sum="$(shasum -a 256 "$out_apk" | awk '{print $1}')"
  fi
  printf '%s  %s\n' "$apk_sum" "$(basename "$out_apk")" > "$SMRT_APK_CHECKSUM_OUT"
fi

echo "sign-apk: $out_apk signed (v2+v3), certificate SHA-256 $cert"
