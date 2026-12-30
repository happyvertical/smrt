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
- `src/cli.ts` (`smrt-capacitor-app`): CLI entry for bundling and validation.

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
