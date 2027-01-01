# Android composition acceptance

Use [the capture fixture](test/composition-proof/) on a new, disposable Google APIs
arm64 emulator. It exercises the published media and upload clients with a real
camera intent and WebViews. It requires no downstream project or live account.
The browser stand-in accepts only the fixture's two provider URLs, simulates an
authorization decision, and returns to the installed app by package. It does
not verify production Digital Asset Links, provider behavior or physical hardware.

## Stock build and upgrade

Run in `packages/smrt-android` after building the workspace. Use Node 26, JDK 21,
Android SDK 36 and an approved disposable signer. Set `serial` to the dedicated
AVD serial. Create a private temporary directory outside the checkout.

```sh
umask 077
scratch=$(mktemp -d)
app="$scratch/app"
pkg="$app/node_modules/@happyvertical/smrt-android"
mkdir -p "$pkg"
archive=$(npm pack --silent --ignore-scripts --pack-destination "$scratch")
tar -xzf "$scratch/$archive" --strip-components=1 -C "$pkg"
node test/composition-proof/prepare.mjs "$app" 1.0.1
node "$pkg/bin/smrt-android.mjs" build --release --config "$app" --out "$scratch/out"
```

Check the zip for packaged client assets and the absence of `libnode.so` and
`server.zip`. Follow [the signing checks](NATIVE-SESSION-RELEASE.md#release-artifacts)
for each build. Install the APK and enable airplane mode. Tap **Take photo**,
confirm in the camera, then **Check file**. Record the SHA-256 prefix. Stop and
relaunch, then repeat the two Node commands with version 1.0.2 and install the
new signed APK using `adb -s "$serial" install -r`. Require the same digest,
application ID, v2 and v3 signer, and a higher version code. A downgrade without
forcing must fail and leave the updated installation readable.

## Local provider fixture

Use this separate test build to exercise HTTPS on the emulator. Keep these
resources out of the app template and distribution. The Android SDK's
`10.0.2.2` reaches the host loopback. The mock proxy only accepts CONNECT
to `proof.invalid:443` and serves it in-process. Its only HTTP resource is a
local 204 connectivity probe for the disposable emulator.

1. Create a temporary CA and server certificate for `DNS:proof.invalid` in
   `$scratch/tls` as `ca.crt`, `server.crt`, `server.key`. Keep keys private.
   Write `tenant-a` into `$scratch/tls/owner`. Run
   `node test/composition-proof/provider.mjs "$scratch/tls"` in another terminal.
2. In **only** `$scratch/out/work/project/app/src/main/res`, copy the public
   CA to `raw/test_ca.crt` and add this entry to `xml/network_security.xml`
   inside `network-security-config`. Repeat after each CLI rebuild. No trust
   changes are needed on the computer or emulator.

   ```xml
   <domain-config cleartextTrafficPermitted="false">
     <domain includeSubdomains="false">proof.invalid</domain>
     <trust-anchors><certificates src="@raw/test_ca"/></trust-anchors>
   </domain-config>
   ```

3. Run `sh gradlew :app:assembleRelease` in the staged project and sign
   `app/build/outputs/apk/release/app-release-unsigned.apk` with the same
   disposable key. Install in place. Build the browser fixture as follows.

   ```sh
   tools="$ANDROID_HOME/build-tools/36.0.0"
   jar="$ANDROID_HOME/platforms/android-36/android.jar"
   cp -R test/composition-proof/browser "$scratch/browser"
   (
     cd "$scratch/browser"
     mkdir classes
     javac --release 11 -classpath "$jar" -d classes Return.java
     "$tools/d8" --min-api 30 --lib "$jar" --output . classes/invalid/smrt/browser/Return.class
     "$tools/aapt2" link -I "$jar" --manifest AndroidManifest.xml -o browser.apk
     zip -q browser.apk classes.dex
     "$tools/zipalign" -f 4 browser.apk browser-unsigned.apk
   )
   ```

4. Sign the browser APK with the disposable signer and install it on the
   dedicated emulator only. Select it to handle `proof.invalid` and make it
   the only available browser there. Set the emulator HTTP proxy to
   `10.0.2.2:17766`. To exercise Android’s own scheduling on this isolated
   network, point the **disposable emulator only** at the local 204 probe before
   reconnecting. The API 36 Google APIs image accepts these settings. The test
   service still requires HTTPS and its own certificate for all app requests.

   ```sh
   adb -s "$serial" shell cmd connectivity airplane-mode enable
   adb -s "$serial" shell settings put global captive_portal_http_url http://10.0.2.2:17766/ready
   adb -s "$serial" shell device_config put connectivity captive_portal_use_https 0
   adb -s "$serial" shell cmd connectivity airplane-mode disable
   ```

   Require “Local connectivity probe received” in the test service log and
   `VALIDATED` in the active network’s `dumpsys connectivity` output. Discard
   the entire AVD after the test. Never change these settings on a normal
   device or an existing developer AVD.

## Acceptance checks

- Open **Cloud**. Require “No bridge or local handle”. Tap **Sign in**, then
  **Hosted deny**. Require a stopped sign-in and zero returns. Try again,
  `adb -s "$serial" shell am force-stop invalid.smrt.capture` while the external
  provider is visible, and tap **Hosted accept**. Require a signed-in hosted
  page, one callback, no native tokens and no upload. Return via **Offline**.
- Tap **Authorize uploads**, **Native accept**, then **Refresh**. In airplane
  mode tap **Queue file**. Explicitly confirm the previously unowned draft.
  Require one queued entry. Sign out. **Check file** must now fail.
- Restore connectivity. Set `owner` to `tenant-b` before authorizing again.
  **Refresh** shows an empty queue. The fixture deliberately reuses the
  previous opaque handle. **Check file** and **Queue file** must both fail.
  Sign out. Repeat with `tenant-a` on 1.0.3, replacing the path prefix
  `/uploads` with `/alternate` in all upload URLs before building. Require the
  same denials and zero upload requests. Do not uninstall or clear data.
- Restore the original configuration in a higher version, authorize as
  `tenant-a`, then **Refresh**. Require the original queue and digest. Tap
  **Resume**. The server persists the upload and returns 503 on its first
  commit. Resume again if needed. Require **done**, one delivery with the
  captured hash and no second delivery after a restart, **Queue file** and
  **Resume**. **Fetch data** requires a CORS response without host credentials
  and verifies that the client refuses a remote script and offsite redirect.
  Check Chromium’s CSP violations and require zero unexpected service requests.
- To exercise automatic delivery, restart the synthetic server with an empty
  ledger, sign out and authorize again. In airplane mode capture a fresh photo
  and queue it. Reconnect without tapping **Resume** or running the job by hand.
  The local connectivity probe should trigger scheduling. Check the matching
  SHA-256 prefix and exactly one delivery even after the 503 and retry.
- On API 36, the isolated proxy refuses Android's public network validation
  probes. If the upload remains queued after **Resume**, inspect
  `adb -s "$serial" shell dumpsys jobscheduler invalid.smrt.capture`. For an
  already scheduled `SmrtUploadJobService` blocked by `CONNECTIVITY`, run
  `adb -s "$serial" shell cmd jobscheduler run -f invalid.smrt.capture 1397576277`.
  Repeat after **Resume** to recover the lost acknowledgement. Record manual
  dispatch separately. This proves job execution and retry, not autonomous
  scheduling on an Internet-validated connection.
- Repeat the restored build with `--bundle` and the
  [packed test bundle layout](test/packed.mjs). Make the test entry throw on
  startup. Choose **On this device** and wait for the failure. Return to the
  packaged client, check the file and repeat the hosted login independently.

Stop the fixture service, dispose of the dedicated AVD and remove the entire
temporary directory including the test keys. Record anonymized counts, build
numbers and hashes only.
