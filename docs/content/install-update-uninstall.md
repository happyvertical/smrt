---
title: Install, update and uninstall
description: Add SMRT packages to a project, keep them current and remove them.
---

# Install, update and uninstall

SMRT is a set of npm packages under the `@happyvertical` scope. Requirements:
the Node and pnpm versions in the root `package.json`.

## Install

```bash
pnpm add @happyvertical/smrt-core @happyvertical/smrt-vitest
```

Packages publish to the HappyVertical registry first (`npm.happyvertical.com`)
and are mirrored to npmjs afterwards. The mirror can lag a release; if a
version is not on npmjs yet, wait or point the `@happyvertical` scope at the
primary registry in `.npmrc`.

All `@happyvertical/smrt-*` packages release together at one version. Keep
them on the same version.

## Update

```bash
pnpm update "@happyvertical/*" --latest
pnpm build && pnpm test
```

Read the GitHub release notes for the version range first. While the version
is below 1.0, a breaking change raises the minor version; see
the stability policy (added in the launch readiness pull request). After updating, run
`smrt doctor --db` and `db:status --parity` to see whether new migrations are
needed. The runtime never alters your schema.

To go back, see the release rollback runbook.

## Uninstall

```bash
pnpm remove @happyvertical/smrt-core @happyvertical/smrt-vitest
```

SMRT stores data only in your own database. Removing the packages leaves
tables, including the `_smrt_` system tables, in place; drop them yourself
if you no longer need the data. Back up first.

## Desktop wrapper

The desktop wrapper in `packages/smrt-desktop` is a build input for products,
not a download. Per-product installers, the in-app updater and Windows
signing are tracked on the launch readiness issue, and none ships yet. On
macOS and Linux an installed app is removed by deleting the app or removing
the package; its data lives in the app data directory chosen by the product.
