# @happyvertical/smrt-template-site-static-json

A standalone SvelteKit static frontend for community news. The generated reader
uses JSON files in `data/`, shared smrt UI components, and site settings from
`smrt.config.js`. It serves Home, About, and Contact pages; it does not require a
running smrt server or an ingestion SDK.

## Prerequisites

- Node.js `>=26.0.0`
- pnpm `>=11.13.1` (`pnpm@11.25.0` pinned in the generated project)
- The smrt CLI (`@happyvertical/smrt-cli`)

The scaffolder injects dependencies from `template.config.js`: Svelte 5,
SvelteKit 3, Vite 8, TypeScript 6, the static adapter, and the required smrt
packages. Keep the generated `pnpm-workspace.yaml`; it explicitly approves the
supported lifecycle scripts for esbuild, onnxruntime-node, protobufjs and
tesseract.js.

## Usage

> **Bootstrap note:** `smrt gnode create` is deprecated along with the unimplemented `@happyvertical/smrt-gnode` federation stubs. For standard smrt SvelteKit applications, initialize an existing SvelteKit app with `smrt init` or scaffold from a starter blueprint with `smrt cookbook apply`. To generate this static JSON reader template directly, use `smrt app:create`:

```bash
smrt app:create my-town-site --template site-static-json \
  --location "My Town, AB" \
  --lat 53.5 --lon -113.5

cd my-town-site
pnpm install
pnpm run init-data
pnpm dev
```

The generated site can read its initialized JSON without an API key. Copy
`.env.example` to `.env` when configuring optional environment settings or a
publisher-supplied ingestion integration.

## Configuration

Edit `smrt.config.js` for site identity, location/timezone, navigation, categories,
and theme. The shipped navigation points at Home, About, and Contact; implement
any additional routes before linking them. About/Contact prose and navigation
labels are publisher content to customize.

Set `src/lib/i18n/site-locale.js` to `en` or `es`. Regional Spanish tags resolve
to Spanish; unsupported or malformed tags fall back to English. The explicit
host locale is shared by prerendering and hydration, with a separate provider
context per layout. There is no browser-language inference or public language
selector. Article dates use the configured location timezone, with UTC fallback;
language does not select timezone or weather units. Article data and upstream
weather descriptions remain publisher data. See [LOCALIZATION.md](./LOCALIZATION.md)
for the catalog contract and validation history.

## Available Scripts

| Script | Description |
| --- | --- |
| `pnpm dev` | Start the development server |
| `pnpm check` | Synchronize SvelteKit and check Svelte components |
| `pnpm typecheck` | Run TypeScript and Svelte checks |
| `pnpm build` | Prerender the static site to `build/` |
| `pnpm preview` | Preview the built site |
| `pnpm run init-data` | Initialize JSON data files |
| `pnpm run validate:json` | Validate JSON data files |
| `pnpm run validate:slugs` | Validate content slugs |
| `pnpm run workflow:caelus` | Explain the missing ingestion integration and exit 1 |
| `pnpm run workflow:praeco` | Explain the missing ingestion integration and exit 1 |

## Template package tests

From the smrt workspace root after `pnpm build`, run
`pnpm --filter @happyvertical/smrt-template-site-static-json test` to check the
scaffold's catalogs, document language hook, and dependency and install policy.
The package declares workspace development dependencies for sibling manifests
read by the version check so a change to a sibling schedules this suite in
affected CI. Generated sites take their dependencies from `template.config.js`.

## Optional ingestion

The reader does not import or invoke Caelus or Praeco. Their `modules.caelus` and
`modules.praeco` records are configuration starting points for a publisher-supplied
integration. Both workflow commands are explicit placeholders, not working
scrapers or weather loaders.

To implement ingestion, explicitly install the SDK through its supported
authenticated GitHub Packages distribution, add a local script that imports it,
and point the workflow command at that script. The SDKs are library-only; an
`npx` command requires an actual upstream CLI. Alternatively, use another data
source that writes the expected JSON files. `GEMINI_API_KEY` is relevant only if
your integration uses the configured Gemini provider; it is not needed to build
or serve the reader. `PUBLIC_GTM_ID` and `CUSTOM_DOMAIN` are optional deployment
settings listed in `.env.example`.

## Template Structure

```text
template/
├── .env.example
├── package.json              # Scripts, toolchain policy, dependency injection
├── pnpm-workspace.yaml       # Explicit lifecycle approvals
├── smrt.config.js            # Identity, navigation, optional integration settings
├── vite.config.ts            # SvelteKit 3 plugin and static adapter
├── tsconfig.json
├── data/                     # JSON reader data
├── scripts/                  # Initialization and validation
└── src/
    ├── app.css
    ├── app.html
    ├── hooks.server.ts       # Explicit document language
    ├── site.config.ts        # initSiteConfig()/getSite()
    ├── lib/
    │   ├── components/       # Local weather presentation
    │   ├── i18n/             # Host locale, provider and pure catalogs
    │   └── utils/            # Markdown rendering
    └── routes/               # Home, About, Contact and layout loaders
```

During `smrt app:create` (`smrt gnode create` is deprecated), placeholders such as
`{{SITE_NAME}}`, `{{LOCATION_NAME}}`, `{{LATITUDE}}`, `{{LONGITUDE}}`, and
`{{TIMEZONE}}` are replaced from CLI context. See `template.config.js` for the full
mapping. The starter uses its `#lib/*` import map and SvelteKit 3 hook types.

## Build and Deployment

```bash
pnpm check
pnpm build
pnpm preview
```

Deploy `build/` to a static host. The supported integration validation uses the
real CLI generator, normally built workspace package tarballs, normal dependency
installation, component checks, a static build, and SSR/browser locale checks.
Home/About/Contact routes pass with those matching workspace artifacts. This does
not establish availability of matching published package releases; release
coordination must synchronize the template dependencies with releases that
contain the required UI catalog and formatting exports.

## Related

- [smrt Framework](https://github.com/happyvertical/smrt)
- [SvelteKit](https://kit.svelte.dev/)
