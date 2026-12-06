---
'@happyvertical/smrt-capacitor-session': minor
---

Opt-in in-app APK updates (#5908): `plugins.SmrtSession.updates` lists the paths of `server.url`'s origin an update may come from, and `Capacitor.Plugins.SmrtSession.installUpdate({ url, sha256, build })` downloads the APK over https into app cache, checks its SHA-256, and opens the system package installer with a FileProvider URI (after the "Install unknown apps" screen when needed). The plugin manifest now carries `REQUEST_INSTALL_PACKAGES`, a `<queries>` entry and its own `SmrtSessionFileProvider`, which hosts merge. Adds `types/index.d.ts`.
