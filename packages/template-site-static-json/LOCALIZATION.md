# Static scaffold localization (#5883)

This bounded template exports `./i18n/catalog` as pure JavaScript data. It contains
four English and four Spanish messages with exact key and named-placeholder parity.
No Svelte component is imported by inventory. Generated projects already declare
`@happyvertical/smrt-ui` through `template.config.js`; no extra dependency is needed.
The release coordinator must synchronize that dependency with the actual release
containing the i18n catalog and formatting exports before publishing the scaffold.

## Host settings

Set `template/src/lib/i18n/site-locale.js` (`src/lib/i18n/site-locale.js` after
scaffolding) to the site's interface language. English is the deliberate fallback
for unknown/malformed language tags; regional Spanish uses Spanish. Locale is
serialized with layout data for identical prerender/SSR and hydration. Each
`SiteLocaleProvider` owns a separate Svelte i18n context and updates its snapshot
when its locale prop changes. There is no browser-language inference or public
language selector. The wrapper supplies the active `lang`; shipped en/es are LTR.
Dates use `siteConfig.location.timezone`, or explicit UTC when absent. Timezone
and weather units never derive from language. The original date strings remain
in `<time datetime>`; only their display is formatted. Numeric weather values are
formatted without changing upstream location, summary, icons, or payload units.

## Five-file semantic closure

- `WeatherHeader.svelte`: owned accessible label and displayed numeric temperature
  use the catalog/shared formatter. `forecast.location`, `summary`, and `iconUrl`
  originate with the host's Caelus workflow; no record translation is performed.
- `routes/+layout.svelte`: creates a per-layout locale provider. Primary/footer
  `link.label` and `href` come directly from `smrt.config.js` navigation; site
  location and GTM identity are host configuration and remain untouched.
- `routes/+page.svelte`: owns the localized page title, Latest News heading,
  reader-facing empty state and formatted article date. Article title/description,
  category/slug and description metadata originate in `data/contents.json` through
  `+page.server.ts` and remain unchanged. The old public ingest instruction is
  removed: `pnpm workflow:praeco` remains documented in the template README.
- `routes/about/+page.svelte`: sample editorial page covering the host's community
  mission, council/weather coverage, AI journalism methodology and contact links.
  Its About title/metadata and headings structure this authored article; they are
  part of the sample published page, preserved for the publisher to customize.
- `routes/contact/+page.svelte`: sample editorial page offering news tips, official
  government resources and an independence/AI disclaimer. Headings, title/metadata,
  contact link and placeholder email belong to that publisher-authored page and
  remain intact; there are no interactive form controls to localize.

Source provenance was audited against integration's five-file scope packet
`/tmp/smrt-5813-train/static-template-scope.json` (baseline e10eac2448be1fcff65a172e243ff39ca8c7ba20).
No blanket exclusion or lint waiver is introduced.

## Behavior-to-test matrix

All rows run as a reader in static Svelte SSR and Chromium, with no persistence,
mutation executor, database dialect, auth or API/MCP action (N/A: display only).

| Invariant / trigger | Positive | Negative / boundary | Level / command |
| --- | --- | --- | --- |
| Catalog imported before any component | 4 en + 4 es, same keys/placeholders | isolated snapshots, malformed/unknown locale falls back to en | `node --test tests/catalog.test.js` |
| SSR/hydration in host language | en/es title, heading and aria label | unknown host locale uses English; no hydration errors | `node tests/runtime.mjs` |
| Host locale changes after mount | heading, accessible weather label, date update | no stale English aria; original upstream weather/article data preserved | same browser fixture |
| Explicit zone and numeric display | Edmonton date crosses UTC day; rounded temperature | wire `datetime` unchanged; language does not change timezone/unit | same SSR/browser fixture |
| Long localized copy in mobile RTL | expanded heading/empty text wraps | no horizontal overflow at 360px | same browser fixture |

Run costly commands through `hv-heavy --local --`; use Node 26. `RUNTIME_ROOT`
may point at an installed checkout for the browser fixture's Vite/Svelte/Playwright
and built smrt-ui artifacts. Fixture-only buttons are test controls, not shipped
site features. Full repository validation and independent review belong to the
integration train. Browser screenshots: `/tmp/static-template-es.png` and
`/tmp/static-template-rtl.png` during the recorded run.

## Validation outcome

`node --test tests/catalog.test.js`: 2 passed. Browser fixture: SSR en/es/unknown
locale, hydration without warnings/errors, post-mount en→es and es→en switch,
Spanish aria, original weather summary/article/date wire preservation, explicit
Edmonton date boundary and mobile expansion/RTL passed. Screenshots were inspected.

Fresh generated scaffold `pnpm install` is blocked by #5885: official npmjs
returns 404 for the declared `@happyvertical/caelus`. Its official repository
publishes to authenticated GitHub Packages; compatible Caelus versions exist
there, but smrt-ui is absent there and smrt-core 0.74.5 is absent there, so a
blanket scope registry switch would break the other declared dependencies. The
unscoped npm `caelus` is an unrelated astrology SDK and cannot substitute. No
dependency/version/toolchain replacement or gate waiver was applied. Standalone
install/check/build must be rerun after the publication/distribution contract is
resolved; they are not claimed green. A separate workspace-linked diagnostic
using available installed artifacts found the existing ForecastDay[]/WeatherHeader
prop mismatch; its owning layout adapter is tracked as a separate drive-by.
