# Brand usage sheet (proposal)

This documents the identity the live site already uses
(`happyvertical/s-m-r-t.dev`: `static/favicon.svg`, `static/og-image.png`,
`src/lib/styles/variables.css`), so the brand kit matches what visitors see.
The wordmark is the whole mark: Gabarito ExtraBold (800), lowercase "smrt",
set tight. The icon is a white "s" on a pine tile with 14/64 rounded corners.

## Logo set

Artwork lives in [logos/](logos/). The wordmark is outlined from the Gabarito
800 glyphs, so it renders identically without the font installed.

| Files | Use on |
| --- | --- |
| `smrt-logo-full-light` (icon + wordmark) | white or light backgrounds |
| `smrt-logo-full-dark` | dark backgrounds (`#101817`) |
| `smrt-logo-full-mono` | single-color print, stamps, fax |
| `smrt-wordmark-light` / `-dark` / `-mono` | headers, footers, where the icon is already shown |
| `smrt-icon-light` / `-dark` / `-mono` | square avatars, favicons, app icons |

The older flame-and-glasses illustration (`smrt-logo.png` at the repository
root) is not used by the live site and is not part of this set.

- **Clear space:** at least the height of the "s" tile on all sides.
- **Minimum size:** icon 24 px; full lockup 96 px wide; wordmark 64 px wide.
- **Parent lockup:** "by HappyVertical" in Inter 600 below or beside the full
  lockup at 30 percent of the wordmark height.
- **Never:** recolor outside the palette, stretch or rotate, add effects or
  outlines, set the wordmark in another font, or place the pine tile on a
  green or brass background.

## Colors

| Role | Value | RGB |
| --- | --- | --- |
| Pine (fill, accent) | `#1d6a3c` | 29, 106, 60 |
| Brass (decoration; text on dark) | `#d4a017` | 212, 160, 23 |
| Brass ink (text on light) | `#7a5900` | 122, 89, 0 |
| Paper | `#fafaf7` | 250, 250, 247 |
| Ink | `#17201f` | 23, 32, 31 |
| Code panel (light / dark scheme) | `#101817` / `#080d0c` | 16, 24, 23 / 8, 13, 12 |

Approved text and background pairings, with the measured WCAG contrast:

| Text | Background | Ratio | Passes |
| --- | --- | --- | --- |
| `#17201f` | `#fafaf7` | 15.9 | AA |
| `#ffffff` | `#1d6a3c` | 6.6 | AA |
| `#d4a017` | `#101817` | 7.6 | AA |
| `#7a5900` | `#fafaf7` | 6.2 | AA |
| `#1d6a3c` | `#fafaf7` | 6.3 | AA |
| `#d4a017` | `#fafaf7` | 2.3 | fails |

Brass `#d4a017` on paper fails for text; use it only for decoration (rules,
underlines) on light surfaces, and use brass ink `#7a5900` for brass-colored
text there.

## Fonts

All three are SIL Open Font License 1.1 families, free for web, print and video
use. The site self-hosts them from the `@fontsource` packages.

| Role | Family | Weights | Package |
| --- | --- | --- | --- |
| Headlines and wordmark | Gabarito | 700, 800 | `@fontsource/gabarito` |
| Body | Inter | 400, 600 | `@fontsource/inter` |
| Code | JetBrains Mono | 400 (500, 700 on the demo page) | `@fontsource/jetbrains-mono` |

## Visual direction

Calm and editorial: paper background, ink text, pine as the single fill color,
a brass underline or rule as the one accent (as on the Open Graph card, where
brass underlines the phrases that matter). Dark code panels in both schemes.
Real code and real output over illustration.

Anti-examples: stock "AI brain" imagery, neon gradients, robot mascots,
unverified benchmark charts, screenshots with lorem ipsum or test data, and the
retired flame illustration.
