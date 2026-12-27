# @happyvertical/smrt-android-host

Turns a [`smrt-desktop`](../smrt-desktop) app into an Android app that works on
its own. The phone runs the same server as the desktop, keeps its data in the
app's private storage and needs no account or connection.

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
