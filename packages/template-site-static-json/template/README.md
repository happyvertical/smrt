# {{SITE_NAME}}

Local news and community information for {{LOCATION_NAME}}.

## Getting Started

```bash
# Install dependencies
pnpm install

# Initialize data files
pnpm run init-data

# Start development server
pnpm dev
```

## Configuration

Edit `smrt.config.js` to configure:

- **Site identity**: Name, location, navigation
- **Data sources**: Council meeting URLs for Praeco
- **Weather**: Location coordinates for Caelus

## Optional ingestion

The site reads JSON; it does not ship an ingestion implementation. The commands
below are placeholders that explain the missing integration and exit 1. To ingest
weather or council data, implement your own workflow using an explicitly installed
SDK or another data source and write the expected JSON files. Caelus and Praeco
configuration is preserved as a starting point; neither SDK is needed to build
or serve this reader. Their official packages use authenticated GitHub Packages.

```bash
# Placeholder for a publisher-supplied weather workflow
pnpm workflow:caelus

# Placeholder for a publisher-supplied council workflow
pnpm workflow:praeco
```

## Deployment

```bash
# Build static site
pnpm build

# Preview production build
pnpm preview
```

Deploy the `build/` directory to any static host (S3, Netlify, Vercel, etc.).

## Project Structure

```
├── smrt.config.js      # Site configuration
├── data/               # JSON data storage
├── scripts/            # Utility scripts
└── src/
    ├── site.config.ts  # Config helper
    ├── app.css         # Global styles
    ├── routes/         # SvelteKit pages
    └── lib/            # Shared utilities
```

## Interface language and dates

Set `src/lib/i18n/site-locale.js` to `en` (default) or `es`. Regional tags use
the matching base language; unsupported tags fall back to English. The static
build uses this explicit host setting for both SSR and hydration. Article dates
use the site's configured location timezone, with UTC fallback; language never
selects the timezone or temperature units. Sample About/Contact pages and site
navigation are publisher content to customize separately. The homepage shows a
reader-facing empty state until articles exist; ingestion setup stays in the
workflow instructions above.

The generated `pnpm-workspace.yaml` explicitly approves the four dependency
lifecycle scripts needed by pnpm11. Keep it with the copied project. The
optional SDK workflow placeholders still exit1 until you implement ingestion.
