# smrt-svelte/import-export

Module semantics for `src/components/import-export/` (`./import-export`).
Package orientation and cross-module invariants live in
[../AGENTS.md](../AGENTS.md); read that first.

## Shape

`ImportExport.svelte` is a thin shell over a pure layer. The pure files import
no Svelte or DOM API and are unit-tested in Node; keep logic there, not in the
component.

| File | Owns |
|------|------|
| `csv.ts` | RFC 4180 parse/format, delimiter detection, BOM, formula neutralization |
| `validate.ts` | `coerceCell`, `validateMapping`, `validateRows` (the dry run) |
| `mapping.ts` | `autoMapColumns`, `setColumnTarget` |
| `fields.ts` | `fieldsFromCollectionDefinition`: manifest + resolved field policy to `ImportExportField[]` |
| `collection-adapter.ts` | `createCollectionImportExport`: generated CRUD fetchers to `createRecord` / `loadRows` |
| `runner.ts` | `runImport`: bounded-concurrency create, per-row failures, abort |
| `export.ts` / `report.ts` | `buildExportFile`, `buildErrorReport` |
| `download.ts` | the only DOM touch: Blob download (overridable via `ondownload`) |

## Invariants

- **Field policy is a hard boundary.** A supplied resolved policy is an
  allowlist: a field it omits is neither importable nor exportable (manifest
  defaults apply only with no policy). `hidden` fields are neither importable
  nor exportable; `locked` fields are not importable but keep their resolved
  default; tenant fields (`tenantId`) are never imported (the server sets
  them). `id` is export-only. Do not add a path that writes a non-importable
  field: only importable and `locked` fields take a default; hidden and tenant
  defaults never enter the payload.
- **Nothing is written during validation.** `validateRows` returns no records
  while `mappingIssues` is non-empty (an unmapped required field would be
  written without its value). `records` only ever holds fully valid rows;
  there is no partial-row import.
- **Strict typing.** Integers must be JavaScript-safe integers (money is
  integer minor units, never decimals); datetimes are strict ISO 8601 with a
  missing offset meaning UTC; `3/5/2026` is rejected, not guessed. Booleans
  accept `true/false/yes/no/y/n/1/0/on/off`. Enum matching is
  case-insensitive and writes the canonical option.
- **Defaults fill empties.** An empty or unmapped cell takes the field's
  resolved default; a required field with a default is satisfied.
- **Exports are spreadsheet-safe.** Text cells starting with `= + - @`, tab or
  CR are prefixed with `'`; numeric and boolean columns are exempt so negative
  numbers survive. Import strips that prefix back off text cells. The error
  report is neutralized too, because it echoes user data.
- **Export never truncates silently.** `loadRows` pages with `limit`/`offset`
  and throws `ExportLimitError` past `maxRows` (default 50,000).
- **Row failures are per row.** `runImport` continues past a rejected row and
  reports it by file line; abort stops starting new rows and counts in-flight
  ones.
- **Messages are i18n keys.** Issue text lives under `ui.importExport.issue.*`
  in `src/i18n/strings.import-export.ts` (registered in `i18n/server.ts`);
  `describeIssue` falls back to English defaults for the pure layer.

## Not here

Native `.xlsx` read/write (save as CSV first), server-side dry-run endpoints,
upsert-by-key, and recipe/nav wiring (offering the panel on list screens waits
on the recipe surface contract, #3708).

## Server CSV entry (#4080)

Plain Node ingestion workers import the existing pure CSV API from
`@happyvertical/smrt-svelte/import-export/csv`. This subpath exposes `parseTable`,
`parseDelimited`, `formatDelimited`, delimiter/BOM helpers, formula helpers,
`CsvParseError`, and their option/result types without loading Svelte or DOM code.
The `./import-export` barrel remains the component-facing entry.

```ts
import { parseTable } from '@happyvertical/smrt-svelte/import-export/csv';

const table = parseTable(csvText, { delimiter: ',', maxRecords: 10_001 });
```

The parser does not authorize, map, or persist business records. Hosts enforce
input size and domain validation and retain source evidence independently.

### Export validation

| Behavior | Evidence |
| --- | --- |
| Existing parsing, escaping, bounds and spreadsheet helpers | Focused `src/components/import-export/__tests__/csv.test.ts` |
| Node consumers can resolve public entry without a Svelte loader | Build and pack package, extract into an isolated `node_modules/@happyvertical/smrt-svelte`, and import `./import-export/csv` in plain Node; assert BOM/quoted-newline parse and row-limit error |
| TypeScript consumers resolve declarations | Packed `exports` target and generated `csv.d.ts` exist; normal package export/type verifier |
| Component entry remains compatible | Existing component export untouched; no parser or component behavior changed |

No schema, authorization, transaction, or tenant mutation is introduced by
this additive export; those behavioral test dimensions are not applicable.

## Cookbook-driven exports

Pass `definition` instead of pre-derived `fields` to `ImportExport` under
`CookbookApp`. It derives columns with the same resolved cookbook policy as the
record screens. The original supplied definition and resolved policy supply
canonical CSV labels and auto-matching names; label-style headers therefore stay
stable across locale changes and cookbook vocabulary renames. The component
separately projects field and collection captions for display, including localized
owning hints and deliberate cookbook vocabulary. Explicit host policy labels remain
literal, even when their text matches a stock English caption. Existing cookbook
vocabulary rewriting of definition labels (for example, Customer notes to Guest
notes) remains a display operation and does not rename file columns. Hidden or policy-omitted
fields are not offered and cannot reach CSV/TSV, even when rows contain their
values. `policy` is an optional explicit override. The legacy `fields` input is
still supported for standalone hosts. Read-only fields remain exportable but
are not importable; `locked` retains its existing import-default semantics.


## Request failure presentation

The supported `createDefinitionFetchers` → `createCollectionImportExport` →
`ImportExport` composition recognizes `SmrtWebRequestError` by its runtime type.
Export alerts and downloaded import error reports show the exact upstream
`publicMessage` when present; otherwise they use an owning translated generic
request failure, with the validated request reference when supplied by Web.
Internal diagnostic messages and server exception bodies are not presentation.
Ordinary host callback errors remain literal, including text that resembles a
Web diagnostic. Import's live result shows its translated row-failure summary;
per-row details are available in the error report. Existing `detailKey` and
`detailVariables` carry the code-owned report caption without translating CSV
headers, field names, row values, or arbitrary user/domain error text.
