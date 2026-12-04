# Static scaffold localization (#5883)

This bounded template exports `./i18n/catalog` as pure JavaScript data. It contains
six English and six Spanish messages with exact key and named-placeholder parity.
The pure `./i18n/catalogs` export contains two owners, the scaffold and smrt-ui,
which the locale provider installs on every render. The publishing package
declares the required smrt-ui dependency. Generated projects continue to receive
their smrt-ui dependency from `template.config.js` through the scaffolder.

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
  use the catalog/shared formatter. The Celsius and Fahrenheit branches display
  their exact neutral symbols as passive suffixes. `forecast.location`, `summary`, and `iconUrl`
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
| Catalog imported before any component | 6 en + 6 es in the scaffold leaf with exact keys and placeholders, and exactly scaffold and smrt-ui in the public aggregate | isolated snapshots, malformed/unknown locale falls back to en | `node --test tests/catalog.test.js` |
| SSR/hydration in host language | rendered head title, heading, named weather groups and empty copy in en/es | unknown host locale uses English, no hydration errors | `node tests/runtime.mjs` |
| Host locale changes after mount | head title, heading, named weather groups, empty copy and date update | supplied weather summary and article data stay intact | same browser fixture |
| Stock document and layout load | root language and direction, publisher article/navigation tokens, and genuine zero weather | publisher fragments retain literal tokens and escaping, missing or invalid reading stays absent | stock-layout SSR and `tests/catalog.test.js` |
| Explicit zone and numeric display | Edmonton date crosses UTC day; rounded temperature | wire `datetime` unchanged; language does not change timezone/unit | same SSR/browser fixture |
| Weather unit catalog lookup after mount | en→es→en retains °C/°F and rounded readings | missing/non-numeric forecast remains absent; Fahrenheit branch stays Fahrenheit | same SSR/browser fixture |
| Long localized copy in mobile RTL | expanded heading/empty text wraps | no horizontal overflow at 360px | same browser fixture |

Run costly commands through `hv-heavy --local --`; use Node 26. `RUNTIME_ROOT`
may point at an installed checkout for the browser fixture's Vite/Svelte/Playwright
and built smrt-ui artifacts. Fixture-only buttons are test controls, not shipped
site features. Full repository validation and independent review belong to the
integration train. Browser screenshots: `/tmp/static-template-es.png` and
`/tmp/static-template-rtl.png` during the recorded run.

## Validation outcome

`node --test tests/catalog.test.js tests/ingestion-dependencies.test.js`: 6 passed. Browser fixture: SSR en/es/unknown
locale, hydration without warnings/errors, post-mount en→es and es→en switch,
Spanish aria, original weather summary/article/date wire preservation, explicit
Edmonton date boundary and mobile expansion/RTL passed. Screenshots were inspected.

The exact generated public dependency install now passes under Node26/pnpm11
(#5885): unused optional ingestion SDK requirements were removed after proving
there are no imports or invocations, and the generated pnpm policy approves only
esbuild, onnxruntime-node, protobufjs and tesseract.js, matching the repository.
The two workflow stubs still exit1 with identical messages; JSON data/module
configuration is preserved. `tests/ingestion-dependencies.test.js` verifies the
no-import boundary, optional workflow behavior and exact build approvals.

The real CLI generator (`tests/generate-scaffold.mjs`) verifies copied locale/UI/
pnpm-policy source equality and dependency injection. A fresh public-only check
and build correctly fail because published smrt-ui0.74.5 lacks the catalog/format
subpath exports. A separate consumer injects a normally built and packed exact
workspace smrt-ui artifact through a test-only override (no published declaration
is changed): install and generated svelte-check pass with zero errors and three
existing capture warnings. Prerender then exposes an independent missing-route
contract, #5886: `/politics`, `/weather`, `/rss.xml` are linked in host config but
not shipped. No navigation removal or prerender suppression is used. #5887 fixes
the single nonexistent favicon link as a tracked repair, not an extra drive-by.
Public standalone build is not claimed green: an actual API-bearing UI release
and #5886 route implementation remain required. `scripts/sync-template-versions.mjs`
already rewrites smrt-* pins in template.config.js during release synchronization;
no guessed version bump is added here.

The forecast adapter keeps the first period and its upstream conditions. A
missing, blank, nonnumeric or nonfinite temperature stays absent. Finite numbers
and numeric strings retain the standard rounding, including genuine zero.
Daily extrema use the available readings. A missing forecast still omits the
weather group.

The document shell uses the explicit locale resolver in the opening root tag.
The server leaves publisher HTML and later chunks intact. The provider updates
the document language after mount.
English/Spanish are LTR; RTL expansion is a fixture stress case rather than a
claim of shipping an RTL language catalog. Final narrow units: six tests passed.

Unit-label closure: exact `static_site.weather.celsius`/`fahrenheit` catalog
entries keep °C and °F in both languages. The added catalog regression fails on
the previous four-message catalog and passes on the six-message catalog. Seven
narrow Node tests and the SSR/mounted Chromium fixture pass, including en→es→en
with both temperature branches, absent/non-numeric readings, and unchanged
physical units. Full logs: `/tmp/static-template-units-base.log`,
`/tmp/static-template-units-tests.log`, `/tmp/static-template-units-runtime.log`.


## SvelteKit 3 starter contract

The generated reader uses the package's existing `#lib/*` import map; server
layout imports must use that supported map. Hook types come from
`@sveltejs/kit/hooks`. Neither a `$lib` compatibility alias nor a relaxed
`checkJs` setting is required. The native catalog inventory generator emits its
parameter type as JSDoc so the generated JavaScript remains compatible with the
starter's strict TypeScript checks. `node --test scripts/catalog-graph.test.mjs`
compiles the actual native inventory output with `allowJs`, `checkJs`, and
`strict`; the regression fails on the former untyped helper.

Validate a public CLI-generated consumer with normal workspace tarball overrides,
`pnpm check`, and `pnpm build` under Node 26 / pnpm 11 / SvelteKit 3. This checks
both the supported imports and hook type in the generated application. The
independent #5886 missing-route boundary remains applicable after compilation;
keep the host navigation and prerender settings intact when recording it.
