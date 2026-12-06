---
id: release-rollback
title: Rollback and deprecation
sidebar_label: Rollback and deprecation
---

# Rolling back or deprecating a bad release

This is the maintainer procedure when a published release is broken. It
reflects how releases are published today: to the primary registry
`https://npm.happyvertical.com/` first, then mirrored to npmjs (best-effort,
forward-only). See
[Versioning and releases](https://github.com/happyvertical/smrt/blob/main/CHANGESETS.md).

Published versions are immutable. **Fix forward**; do not try to replace a
version.

## Consumers: get back to a good version

1. Pin the last good version of every `@happyvertical/smrt-*` package (they
   share one version line) and reinstall from the lockfile.
2. If the bad version changed persisted data, restore from your own backup.
   s-m-r-t never creates or alters application schema at runtime; only the
   migrations you ran did.

## Maintainers: respond to a bad release

1. **Stop the line.** Pause scheduled and manual release dispatch (the
   release window controls in
   [release-window.md](https://github.com/happyvertical/smrt/blob/main/.github/release-window.md))
   so another batch does not publish on top of the bad one.
2. **Open an incident issue** that names the bad version, the symptom, the
   affected packages and the safe version to use.
3. **Fix forward.** Merge the fix through the normal pull request path. The
   next batch publishes a new patch version; there is no republish of the bad
   version number.
4. **Deprecate the bad version** on every registry that serves it so installs
   print a warning that points to the fixed version:

   ```bash
   npm deprecate "@happyvertical/smrt-core@0.77.1" \
     "Broken: <symptom>. Use 0.77.2 or later. See <incident issue URL>." \
     --registry https://npm.happyvertical.com/ \
     --@happyvertical:registry=https://npm.happyvertical.com/
   ```

   Repeat for each affected package, and again against npmjs if the version
   was mirrored. Deprecation needs the registry publish credential, which only
   the owner holds.
5. **Announce** in GitHub Discussions (Announcements) and in the fixed
   version's release notes.
6. **Unpublish only for secrets or malicious content.** npmjs reserves an
   unpublished version forever, and the mirror records such a version as
   skipped. If a version exists on both registries with different checksums,
   the mirror reports `DIVERGED`; that cannot be reconciled and needs a new
   version.

## After the incident

Record what the release gate missed and add a check for it (release gates are
in `publish.yml`; the consumer canary and planner gate are described in
`CHANGESETS.md`).
