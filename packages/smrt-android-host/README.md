# @happyvertical/smrt-android-host

Turns a [`smrt-desktop`](../smrt-desktop) app into an Android app that works on
its own. The phone runs the same server as the desktop, keeps its data in the
app's private storage and needs no account or connection. The same app can
instead [show the app on the owner's computer](#connect-to-a-computer).

> **Status: `Experimental`** — Test builds only. The CLI is distributed via npm for template builds and makes debug APKs with a community build of Node for
> Android. Signing, store releases and iOS are not covered.

## Use

Add `smrt-android.json` beside your app's Android files:

```json
{
  "version": 1,
  "app": "../desktop",
  "applicationId": "com.example.app",
  "icon": "icon.png",
  "iconBackground": "#ffffff"
}
```

| Key | Meaning |
|---|---|
| `app` | The `smrt-desktop` app to package. Its `smrt-desktop.json` supplies the name, look, help pages and routes, and its `package.json` the version. |
| `applicationId` | The permanent Android identity. Test builds add `.dev`, so they install beside a release and never share its data. |
| `icon`, `iconBackground` | A square PNG and the colour behind it. |

Build the app, then package it:

```sh
smrt app build
smrt-android build --config apps/android
adb install -r apps/android/dist/com.example.app.dev-0.1.0.apk
```

It needs JDK 21, the Android SDK (`ANDROID_HOME`), the NDK
(`ANDROID_NDK_HOME`), and `zip` and `unzip`. Node for Android is downloaded once
into `~/.cache/smrt-android` and checked against a pinned SHA-256.

`--bundle DIR` packages an existing
`smrt desktop bundle --target aarch64-unknown-linux-gnu` output.

## What the app does

- **First start** unpacks the server (a few seconds); later starts reuse it. An
  update unpacks beside the old version and switches only when complete.
- **Storage** is `<data dir>/smrt`, open to this app only. smrt checks
  everything inside it as strictly as on a desktop and refuses anything outside.
  Android backup and device transfer are off, because a copied installation would
  fail smrt's ownership check. **There is no backup yet**: uninstalling the app or
  losing the phone loses its data.
- **Sign-in** uses a new secret for each start. Another app on the phone can
  reach the port but cannot sign in.
- **In the background** the server keeps working for about three minutes, enough
  for a sign-in in the browser or a reply. Then Android cuts its network and may
  stop it to free memory. Saved data is on disk, and the app starts again where
  it was.
- **Files**: uploads use the system file picker, downloads are saved through it,
  and links to other sites open in the browser.

## Connect to a computer

The first start asks where the owner's data is: on this phone, or on their
computer. Someone who already has data in the app is not asked. Touching and
holding the app icon brings the question back. Neither choice deletes anything,
and the computer mode never opens `<data dir>/smrt`.

On the computer, `smrt-desktop`'s
[phone access](../smrt-desktop/README.md#phone-access) must be on, with a
[list of pages](../smrt-desktop/README.md#pages-on-the-phone). The phone scans
the code shown there, or takes it as pasted text. It then tries the ways in that
the code names, in order: home network, tailnet, relay. On each it accepts only
the key in the code.

| The phone shows | When |
|---|---|
| The computer's pages | It answers. The phone checks every 20 seconds while the app is on screen. |
| "Your computer is not answering" | Asleep, off or no network. The page stays behind it, and the phone keeps trying and looks again when its network changes. |
| "This phone is not paired any more" | The computer said so itself. Nothing else ends a pairing: not a network failure, another machine at the address, or a 401 of a page. |

"Forget this computer" removes the pairing and the pages' stored data from the
phone, also while the computer is away. The computer still lists the phone until
it is revoked there.

**How it is kept apart.** A small Node server in the app (`lib/computer`) holds
the credential and shows the pages to the app's WebView at `127.0.0.1`.

- Other apps on the phone can reach that port. Pages need a cookie that only the
  address with this start's secret sets. The app's own calls need a second
  secret, which never leaves the process that runs the server.
- The credential is in an owner-only file and is added to requests on their way
  out. No page or answer contains it.
- A request can only go to the paired computer. There is no way to name another
  destination, `CONNECT` and upgrades are refused, and an added content policy
  lets pages load from and send to their own address only. A picture from
  another site is therefore not shown.
- Pairing and phone session routes (`/api/mobile/`) are refused to pages.

Scanning uses CameraX (Apache 2.0) and ML Kit barcode scanning, as `smrt-android`
does. ML Kit is under [Google's terms](https://developers.google.com/ml-kit/terms),
not an open licence. It reads the code on the phone, and the app leaves out the
part that would send usage figures to Google. Together they add about 24 MB to a
debug APK: 6 MB of native code and models, the rest code that a release build
shrinks. The camera permission is asked for when scanning, and pasting needs none.

## Native packages

An app bundle carries the Linux builds of its native packages. Those cannot run
on Android, so a package that declares in its `package.json` `os` that it does
not support Android is left out, and the build lists it. Code that needs one
fails when it loads it, as on any system the package has no build for:

| Package | Not available on Android |
|---|---|
| `libsql` | Nothing: databases use Node's own SQLite. |
| `sharp`, `@resvg/resvg-js` | Resizing and converting images. |
| `@napi-rs/canvas` | Drawing PDF pages as images. |

The build refuses any other native file and names it.

Requirements: Android 10 or newer on a 64-bit ARM phone.
