# smrt brand

The smrt Design Pack: the name, logo, icons, colours and copy, as picked by the
owner on [smrt#6102](https://github.com/happyvertical/smrt/issues/6102).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./logo/smrt-lockup-dark.svg">
  <img src="./logo/smrt-lockup-light.svg" alt="smrt" width="242">
</picture>

## Name

Write **smrt**: lowercase, no hyphens, also at the start of a sentence. Do not
write "SMRT" or "s-m-r-t" in prose. `pnpm check:readmes` enforces this in the
READMEs.

The rule is for prose and brand surfaces. Code keeps its own spelling:
`SmrtObject`, `SMRT_*` variables, `@smrt()`, package names, the `s-m-r-t.dev`
domain and repository.

## Copy

| Use | Text |
| --- | --- |
| Line | Agentic application framework |
| One sentence | smrt is a TypeScript framework for building operational software and vertical AI agents around the same typed domain model. |
| About 50 words | smrt is a TypeScript framework for agentic applications. Define a business object once, as a decorated class, and use it through persistence, REST, a CLI, MCP tools, agents and web clients. The decorator on each class controls which of those surfaces it exposes. It runs on SQLite, PostgreSQL or DuckDB, under the MIT licence. |
| About 150 words | smrt is a TypeScript framework for building operational software and the agents that work in it. You define business objects once, as decorated classes. From each class smrt derives the database schema, REST endpoints, CLI commands, MCP tools and typed web clients, so people and agents use the same objects under the same rules. The decorator on each class controls which surfaces it exposes. Tenant isolation, permissions and schema migrations are part of the framework. Data lives in SQLite for local work, or in PostgreSQL or DuckDB where a package documents support. Ready-made packages cover common domains, including profiles, content, commerce, events and support, and share one set of Svelte components. smrt is built by Happy Vertical, which uses it in its own products. The code is open source under the MIT licence and published to npm as `@happyvertical/smrt-*` packages. |

Voice: plain and factual. Say what smrt does and name the interface. Do not
claim speed, adoption or savings without a source.

## Address

`smrt.happyvertical.com` is the address to print, as the owner decided. `s-m-r-t.dev` forwards to it.
`happyvertical.github.io/smrt/` hosts the reference docs built from this
repository.

## Logo

| File | Use |
| --- | --- |
| `logo/smrt-lockup-{light,dark}.svg` | Flame and name, for light or dark grounds. The default |
| `logo/smrt-mark.svg` | The flame alone, on any ground, where the name is already nearby |
| `logo/smrt-mark-small.svg` | The flame at 32 px and below |
| `logo/smrt-{lockup,mark}-mono.svg` | Black, for one-colour print |
| `logo/smrt-{lockup,mark}-mono-reversed.svg` | White, for one colour on dark |
| `logo/png/` | Lockups 1452 px wide, marks 512 px wide, transparent |

The glasses are black with an ember line all round, so one flame works on light
and dark. Only the wordmark changes colour. The small flame has a heavier line
and frame, because the ember line blurs away at 16 px on dark.

- Keep clear space of a quarter of the flame's height on every side.
- Minimum height: 24 px for the lockup, 16 px for the small flame.
- The flame keeps its orange and yellow in every theme. Do not recolour,
  stretch, rotate or outline it, or put the light lockup on a dark ground.
- Do not retype the name. The wordmark is Space Grotesk 700 as outlines, so no
  font is needed.

## Icons, avatar and share cards

| File | Use |
| --- | --- |
| `icons/favicon.svg` | Browser tab; follows the viewer's light or dark setting |
| `icons/favicon.ico`, `favicon-{16,32,48}.png` | Browser tab fallback |
| `icons/apple-touch-icon.png`, `icon-{192,512}.png`, `icon-maskable-512.png` | Home screens and web manifests |
| `icons/icon-{light,dark}.svg` | The tile as a master |
| `avatar/smrt-avatar-{light,dark}.{svg,png}` | Profile pictures (1024 px) |
| `share/smrt-og-{light,dark}.{svg,png}` | Share cards, 1200 by 630. Light is the default |

## Colour

The palette is charcoal and gold. [`tokens.json`](./tokens.json) is the source
and [`tokens.css`](./tokens.css) has the same values as `--smrt-brand-*`
variables.

| Token | Light | Dark |
| --- | --- | --- |
| `bg` | `#f5ecdc` | `#171311` |
| `surface` | `#fcf6ea` | `#211b18` |
| `text` | `#4a3b30` | `#d2c6ba` |
| `heading` | `#241812` | `#fbf3ea` |
| `muted` | `#6f5f52` | `#9c8f83` |
| `accent` | `#8a5300` | `#f2a817` |
| `accent-soft` | `#8a5300` | `#f8cf7a` |

The flame is `#e8502a` and `#f9bf2b`, with `#0d100d` frames and an ember
`#c2410c` line. These are art, not text or button colours. The line is at least
3.2:1 on every `bg` and `surface` above and 3.7:1 against the frames; WCAG asks
3:1 for graphics. On the brown tile of the dark icon it is 2.2:1; there the
glasses read against the flame, not the tile.

Lowest contrast of each text colour on `bg` and `surface` (WCAG AA is 4.5):

| Pair | Light | Dark |
| --- | --- | --- |
| text | 9.1 | 10.2 |
| heading | 14.8 | 15.5 |
| muted | 5.2 | 5.4 |
| accent | 5.4 | 8.4 |
| accent-soft | 5.4 | 11.5 |
| button text on button | 7.7 | 7.6 |

`scripts/brand-assets.test.mjs` checks all of these. The light button border is
2.7:1 against the page, so never mark a button by its border alone.

This palette is for smrt's own brand surfaces. It is not the default theme that
apps built on smrt get; those come from `@happyvertical/smrt-ui`.

## Type

Space Grotesk for display, Inter for text, JetBrains Mono for code. All three
are under the SIL Open Font License 1.1; smrt-ui ships the files and their
[licence notes](../packages/smrt-ui/src/themes/fonts/LICENSE.md).

## Regenerate

```bash
node brand/generate.mjs
```

It rewrites everything above, plus the copies in `docs/static` and
`plugins/smrt-kitchen/assets`. Do not edit those by hand. To change the words on
the card, edit and run
[`source/outline-text.py`](./source/outline-text.py) first.
