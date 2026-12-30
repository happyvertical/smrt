# @happyvertical/smrt-capacitor-app

Bundled Capacitor app kit for static web apps packaged inside an Android installer
(companion to `@happyvertical/smrt-capacitor-session`, which serves live-site
WebView cookie shells).

## Layout

- `src/config.ts` (`./config`): environment-validated Capacitor config builder
  (`defineBundledAppConfig`).
- `src/bundle.ts` (`./bundle`): clean static web app copier (`bundleWebApp`).
- `src/validate.ts` (`./validate`): Node-only validator (`validateBundledApp`)
  enforcing app ID, no release `server.url`, no cleartext traffic, plugin and
  permission allow-lists, non-debuggable builds, and release signing config.
- `src/storage.ts` (`./storage`): web-safe `SecureTokenStore` interface,
  browser/memory fallback, and Android Keystore AES-256-GCM native plugin.
- `src/device.ts` (`./device`): unified `DeviceBridge` interface
  (photo-to-file, video-by-path, location permissions, file picker, SAF
  folder/USB import, durable readback, share) with browser fallback and Android
  native plugin.
- `src/connections.ts` and `src/desktop.ts` manage a selected remote server
  and the paired Android transport. Keep device and account credentials separate.
- `src/local.ts` and `src/sqlite.ts` own the on-device profile, recovery
  and Android database. Use the current transaction for every app write and
  attachment. A change of destination never authorizes a data transfer.
- `src/upload.ts` (`./upload`): web-safe `UploadQueue` for large media
  files (resumable multipart upload from a `DeviceFileRef`, server contract in
  the file header) with a native `SmrtUpload` plugin and a browser fallback.
- `src/release.ts` (`./release`) and `scripts/sign-apk.sh`: signed APK
  helpers (v2+v3 signing from env/file secrets without printing them, streaming
  SHA-256, and version manifest JSON matching `smrt-capacitor-session`).
- `src/cli.ts` (`smrt-capacitor-app`): CLI entry for `bundle`, `validate`,
  `manifest`, and `sign-apk`.

## Validation

```bash
pnpm --filter @happyvertical/smrt-capacitor-app build
pnpm --filter @happyvertical/smrt-capacitor-app typecheck
pnpm --filter @happyvertical/smrt-capacitor-app test
```

## Invariants

- Web-safe entrypoints carry no Android-only runtime assumptions so an iOS shell
  can implement the same interfaces later.
- Release and staging bundled configs forbid `server.url`, cleartext traffic,
  mixed content, and WebView debugging.
- Never embed private app names, domains, signing credentials, or secrets in
  this package.
