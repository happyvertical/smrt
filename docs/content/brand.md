---
id: brand
title: smrt brand
sidebar_label: Brand & Design Pack
---

# smrt brand & Design Pack

The official smrt Design Pack defines the name, logo lockups, flame mark, `charcoal-gold` colour tokens, typography, and public copy rules. Canonical source assets live in [`brand/`](https://github.com/happyvertical/smrt/tree/main/brand) and [`brand/README.md`](https://github.com/happyvertical/smrt/blob/main/brand/README.md).

## Name & copy rules

- **Lowercase `smrt` everywhere in prose**: including at the start of sentences, in headings, navigation labels, and page titles. Never write `SMRT` or `s-m-r-t` in prose (`pnpm check:readmes` enforces this across repository READMEs).
- **Code symbols keep their casing**: `SmrtObject`, `SMRT_*` environment variables, `@smrt()`, `@happyvertical/smrt-*` package names, and `s-m-r-t.dev` keep their exact identifiers.
- **Voice**: plain, factual, and understating. Lead with **agentic software** and **application logic** (never *business logic*). State what smrt does and name the shipped interface without unverified speed or adoption claims.
- **No version numbers in marketing prose**: keep copy unpinned (for example, `npx -y @happyvertical/smrt-cli`).

## Logo & clear space

All SVG and PNG masters live under [`brand/logo/`](https://github.com/happyvertical/smrt/tree/main/brand/logo) and [`brand/icons/`](https://github.com/happyvertical/smrt/tree/main/brand/icons):

| Asset | Use |
| --- | --- |
| [`smrt-lockup-light.svg`](https://github.com/happyvertical/smrt/blob/main/brand/logo/smrt-lockup-light.svg) / [`smrt-lockup-dark.svg`](https://github.com/happyvertical/smrt/blob/main/brand/logo/smrt-lockup-dark.svg) | Default flame and outlined `Space Grotesk` wordmark for light or dark grounds |
| [`smrt-mark.svg`](https://github.com/happyvertical/smrt/blob/main/brand/logo/smrt-mark.svg) | Flame mark alone when `smrt` is already nearby |
| [`smrt-mark-small.svg`](https://github.com/happyvertical/smrt/blob/main/brand/logo/smrt-mark-small.svg) | Flame mark at 32 px and below (heavier line and frame) |
| [`smrt-lockup-mono.svg`](https://github.com/happyvertical/smrt/blob/main/brand/logo/smrt-lockup-mono.svg) / [`smrt-lockup-mono-reversed.svg`](https://github.com/happyvertical/smrt/blob/main/brand/logo/smrt-lockup-mono-reversed.svg) | Single-colour black or reversed white lockups |
| [`smrt-og-light.png`](https://github.com/happyvertical/smrt/blob/main/brand/share/smrt-og-light.png) / [`smrt-og-dark.png`](https://github.com/happyvertical/smrt/blob/main/brand/share/smrt-og-dark.png) | 1200×630 social share cards (light is the default) |

Usage guardrails:
- Keep clear space equal to at least one-quarter of the flame's height on every side.
- Minimum height is **24 px** for the lockup and **16 px** for the small flame mark.
- Keep the flame orange (`#e8502a`) and yellow (`#f9bf2b`) with black glasses (`#0d100d`) and ember outline (`#c2410c`) — never recolour, stretch, rotate, or place the light lockup on a dark ground.

## `charcoal-gold` palette

Source tokens live in [`brand/tokens.json`](https://github.com/happyvertical/smrt/blob/main/brand/tokens.json) and [`brand/tokens.css`](https://github.com/happyvertical/smrt/blob/main/brand/tokens.css).

| Token | Light | Dark | Lowest WCAG AA contrast on `bg` / `surface` |
| --- | --- | --- | --- |
| `bg` | `#f5ecdc` | `#171311` | — |
| `surface` | `#fcf6ea` | `#211b18` | — |
| `text` | `#4a3b30` | `#d2c6ba` | 9.1 / 10.2 |
| `heading` | `#241812` | `#fbf3ea` | 14.8 / 15.5 |
| `muted` | `#6f5f52` | `#9c8f83` | 5.2 / 5.4 |
| `accent` | `#8a5300` | `#f2a817` | 5.4 / 8.4 |
| `accent-soft` | `#8a5300` | `#f8cf7a` | 5.4 / 11.5 |
| `btn-text` on `btn-fill` | `#503000` | `#f8cf7a` | 7.7 / 7.6 |

:::note Button contrast rule

The light button border is 2.7:1 against the page background. Always pair buttons with `btn-fill` (`rgba(138, 83, 0, 0.2)`) or a solid fill — never rely on the border alone.

:::

This palette is for smrt's own brand surfaces (`smrt.happyvertical.com` and this documentation site). Applications built with smrt use `@happyvertical/smrt-ui` themes.

## Typography

This documentation site self-hosts the three Design Pack typefaces from `docs/static/fonts/` (copied from `@happyvertical/smrt-ui`):

- **Display & headings**: `Space Grotesk` (300–700)
- **Body & UI**: `Inter` (100–900)
- **Code & technical labels**: `JetBrains Mono` (100–800)

All three fonts are distributed under the SIL Open Font License 1.1 (`packages/smrt-ui/src/themes/fonts/LICENSE.md`).
