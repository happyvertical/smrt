---
id: stability
title: Versioning and stability
sidebar_label: Versioning and stability
---

# Versioning and stability

s-m-r-t is pre-1.0. This page says what that means for you, so you can decide
how tightly to pin and how to upgrade.

## Version scheme

- Every `@happyvertical/smrt-*` package releases on one fixed version line
  (the Changesets fixed group in `.changeset/config.json`). Use the same
  version for every smrt package in your project.
- Versions are `0.MINOR.PATCH`. While the project is pre-1.0, a breaking
  change produces a **minor** bump and every other releasable change produces
  a **patch** bump. Release automation keeps versions below 1.0.0
  (`node scripts/check-version-limit.js` is the read-only check).
- Releases are batched and published automatically; a merged pull request
  does not by itself mean a new version. See
  [Versioning and releases](https://github.com/happyvertical/smrt/blob/main/CHANGESETS.md).

## What to expect

| Change | Where it lands | How you find out |
| --- | --- | --- |
| Bug fix, new feature, additive API | Patch release (`0.77.1` to `0.77.2`) | Release notes and `CHANGELOG.md` |
| Breaking API, schema or behavior change | Minor release (`0.77.x` to `0.78.0`) | Release notes list it under breaking changes; larger migrations ship an upgrade guide such as [UPGRADE-0.27](https://github.com/happyvertical/smrt/blob/main/UPGRADE-0.27.md) |
| Documentation or internal-only change | May not trigger a release by itself | The docs site and repository, not a version |

Breaking changes are allowed in any minor release. Stability is a goal, not
a promise, until 1.0. We try to:

- announce a breaking change in the release notes of the version that makes it,
- deprecate before removing when the old behavior can reasonably be kept for
  one minor release,
- ship a runnable migration for persisted data (`smrt db:migrate` is
  additive-only; destructive or type-changing steps ship as explicit
  commands), and
- keep runtime from creating application schema: migrations and
  `smrt doctor --db` prepare and verify it.

## Supported versions

Only the latest release of each package receives bug and security fixes.
There are no long-term-support branches. To get a fix, upgrade to the latest
release. See [SECURITY.md](https://github.com/happyvertical/smrt/blob/main/SECURITY.md)
and [SUPPORT.md](https://github.com/happyvertical/smrt/blob/main/SUPPORT.md).

## Upgrading safely

1. Read the release notes for every version between yours and the target.
2. Bump all `@happyvertical/smrt-*` packages together to one version.
3. Rebuild, regenerate the manifest, and run your tests.
4. Run `smrt doctor --db` and apply migrations before deploying.
5. Pin an exact version in production and upgrade deliberately.

## When 1.0 ships

A 1.0 release will be announced explicitly. Until then no date is promised,
and "pre-1.0" is the whole stability statement for this project: it is used
in production by its maintainers, and it moves quickly.
