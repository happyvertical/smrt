---
"@happyvertical/smrt-android": minor
---

Consolidate Android packaging under `@happyvertical/smrt-android`. Migrate the
previous `smrt-android-host` command by supplying the app's staged server
bundle with `--bundle`. The Android package provides opt-in device media,
files, location, sign-in, uploads and update tooling. The iOS SwiftPM product
now lives at `SmrtIos` and preserves the hosted browser session. Secure iOS
standalone execution remains pending.
