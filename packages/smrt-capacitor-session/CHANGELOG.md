# @happyvertical/smrt-capacitor-session

## 0.83.5

No changes in this release.

## 0.83.4

No changes in this release.

## 0.83.3

No changes in this release.

## 0.83.2

No changes in this release.

## 0.83.1

No changes in this release.

## 0.83.0

No changes in this release.

## 0.82.0

No changes in this release.

## 0.81.8

No changes in this release.

## 0.81.7

No changes in this release.

## 0.81.6

No changes in this release.

## 0.81.5

No changes in this release.

## 0.81.4

No changes in this release.

## 0.81.3

No changes in this release.

## 0.81.2

No changes in this release.

## 0.81.1

No changes in this release.

## 0.81.0

No changes in this release.

## 0.80.14

No changes in this release.

## 0.80.13

No changes in this release.

## 0.80.12

No changes in this release.

## 0.80.11

No changes in this release.

## 0.80.10

No changes in this release.

## 0.80.9

No changes in this release.

## 0.80.8

No changes in this release.

## 0.80.7

No changes in this release.

## 0.80.6

No changes in this release.

## 0.80.5

No changes in this release.

## 0.80.4

No changes in this release.

## 0.80.3

No changes in this release.

## 0.80.2

No changes in this release.

## 0.80.1

No changes in this release.

## 0.80.0

No changes in this release.

## 0.79.9

No changes in this release.

## 0.79.8

No changes in this release.

## 0.79.7

No changes in this release.

## 0.79.6

No changes in this release.

## 0.79.5

No changes in this release.

## 0.79.4

No changes in this release.

## 0.79.3

No changes in this release.

## 0.79.2

No changes in this release.

## 0.79.1

No changes in this release.

## 0.79.0

### Minor Changes

- a61c60a: Opt-in in-app APK updates (#5908): `plugins.SmrtSession.updates` lists the paths of `server.url`'s origin an update may come from, and `Capacitor.Plugins.SmrtSession.installUpdate({ url, sha256, build })` downloads the APK over https into app cache, checks its SHA-256, and opens the system package installer with a FileProvider URI (after the "Install unknown apps" screen when needed). The plugin manifest now carries `REQUEST_INSTALL_PACKAGES`, a `<queries>` entry and its own `SmrtSessionFileProvider`, which hosts merge. Adds `types/index.d.ts`. `REQUEST_INSTALL_PACKAGES` merges into every host manifest; hosts that do not use `updates` can remove it with `tools:node="remove"`. `installUpdate` also requires the page to be on `server.url`'s origin, does not follow redirects, ignores a `/` entry, and verifies after the checksum that the APK is this package, the requested newer versionCode, signed like the installed app; it allows one install at a time with a 10 minute deadline and rejects with fixed messages.

## 0.78.11

No changes in this release.

## 0.78.10

No changes in this release.

## 0.78.9

No changes in this release.

## 0.78.8

No changes in this release.

## 0.78.7

No changes in this release.

## 0.78.6

No changes in this release.

## 0.78.5

No changes in this release.

## 0.78.4

No changes in this release.

## 0.78.3

No changes in this release.

## 0.78.2

No changes in this release.

## 0.78.1

No changes in this release.

## 0.78.0

No changes in this release.

## 0.77.9

No changes in this release.

## 0.77.8

No changes in this release.

## 0.77.7

No changes in this release.

## 0.77.6

No changes in this release.

## 0.77.5

No changes in this release.

## 0.77.4

No changes in this release.

## 0.77.3

No changes in this release.

## 0.77.2

No changes in this release.

## 0.77.1

No changes in this release.

## 0.77.0

No changes in this release.

## 0.76.1

No changes in this release.

## 0.76.0

No changes in this release.

## 0.75.1

No changes in this release.

## 0.75.0

No changes in this release.

## 0.74.7

No changes in this release.

## 0.74.6

No changes in this release.

## 0.74.5

No changes in this release.

## 0.74.4

No changes in this release.

## 0.74.3

No changes in this release.

## 0.74.2

No changes in this release.

## 0.74.1

No changes in this release.

## 0.74.0

No changes in this release.

## 0.73.1

No changes in this release.

## 0.73.0

No changes in this release.

## 0.72.0

No changes in this release.

## 0.71.0

No changes in this release.

## 0.70.3

No changes in this release.

## 0.70.2

No changes in this release.

## 0.70.1

No changes in this release.

## 0.70.0

No changes in this release.

## 0.69.0

No changes in this release.

## 0.68.0

No changes in this release.

## 0.67.0

No changes in this release.

## 0.66.1

No changes in this release.

## 0.66.0

No changes in this release.

## 0.65.0

No changes in this release.

## 0.64.0

No changes in this release.

## 0.63.0

No changes in this release.

## 0.62.14

No changes in this release.

## 0.62.13

No changes in this release.

## 0.62.12

No changes in this release.

## 0.62.11

No changes in this release.

## 0.62.10

No changes in this release.

## 0.62.9

No changes in this release.

## 0.62.8

No changes in this release.

## 0.62.7

No changes in this release.

## 0.62.6

No changes in this release.

## 0.62.5

No changes in this release.
