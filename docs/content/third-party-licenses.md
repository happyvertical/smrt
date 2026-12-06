---
title: Third-party licence notices
description: How dependency licences are tracked and which ones need attention.
---

# Third-party licence notices

SMRT is MIT licensed (see `LICENSE`). Each published package declares its own
dependencies; consumers receive them through their package manager with their
own licence files.

## Regenerate the list

```bash
pnpm licenses list --prod --json
```

The command covers the whole workspace, including examples and the docs and
site tooling, so it is a superset of what any one package ships. Check a
package with `pnpm --filter <package> licenses list --prod`.

## Licence families in the production tree

Mostly permissive: MIT, Apache-2.0, ISC, BSD-2-Clause, BSD-3-Clause, 0BSD,
BlueOak-1.0.0, CC0-1.0, Unlicense.

Needs attention before a package that depends on them is redistributed:

| Licence | Packages (workspace-wide) | Note |
| --- | --- | --- |
| MPL-2.0 | `@resvg/resvg-js`, `axe-core`, `ical.js`, `lightningcss`, `satori` | File-level copyleft; unmodified use is fine; keep the notice |
| LGPL-3.0 | `@img/sharp-libvips-*`, `openpgp` | Dynamic linking through the package manager; do not statically bundle |
| CC-BY-4.0 | `caniuse-lite` | Data; attribution required |
| Custom or non-SPDX | `gsap` (no-charge licence), `@sqliteai/sqlite-vector*`, `@remotion/whisper-web`, `js-clipper` (boost) | Read the licence; confirm it covers your distribution |
| Missing field | `map-stream`, `sqlite-vss-darwin-arm64` | Metadata gap; check the upstream repository |

Default: these are tooling or optional engines, not part of the core
`@smrt()` runtime. A package that bundles one of them into a distributable
(for example the desktop wrapper) lists it in its own notices before release.
To override: comment on the launch readiness issue naming the package.

This table is a maintainer aid, not legal advice.
