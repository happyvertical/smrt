# Remote workspace tools

The cloud host registers `/mcp/remote` via `configureRemoteMcp`. The
catalog has five fixed operations. Discovery and execution each check
the tenant, live owner role and the host's per-tool eligibility callback.
Report and workbook inputs cannot select a tenant, app or draft.
Workspace calls require the tenant's persistent app to be initialized.

| Tool | Inputs | Result |
| --- | --- | --- |
| `get_workspace` | Empty object | Workspace name and browser URL. Includes up to 40 saved reports when `run_report` is granted. An owner who can call `get_import_review` also gets `currentImport` when a current import exists. |
| `run_report` | `reportId` | Live saved report preview, column metadata and a browser URL. The preview includes up to 16 rows and 20 columns and clips long text. Encoded rows are limited to 16 KiB. `rowCount` is the engine's returned row count. `truncated` indicates a result limit. The browser link opens the saved report. |
| `start_workbook_import` | `file` | Stages a workbook review after file and import admission. |
| `get_import_review` | `importId` | Reads the current import status and review link when available. |
| `revise_import` | `importId`, `revision`, `note` | Revises a current review using the offered revision instructions. |

The public links use the origin in the host's configured OAuth resource. An
import response contains its review status and identifiers, plus counts and
a browser review link when available. The owner applies changes on
`/changes` under their normal browser session.

If a start or revision response was lost, use `get_workspace` to recover
the current import ID and exact revision string. Pass that ID to
`get_import_review` for its current status before requesting a revision.
The active review can include checks on row counts, excluded subtotal rows
and hidden sheets, and a quantity aggregate. `revisionChoices` carries exact
source sheet and heading pairs for a supported column rename. The review
indicates when its proof or choices reach the remote result limit.

## Workbook attachments

The attachment tool declares `file` as its single attachment input using
`_meta["openai/fileParams"]`. The object requires `file_id` and `download_url`
and accepts optional `mime_type` and `file_name`. The service validates the
object and uses only the download URL for transport. It hands the workbook
bytes to the hosted import workflow under the pinned app ID.
[OpenAI tool descriptor metadata](https://developers.openai.com/plugins/reference#_meta-fields-on-tool-descriptor)

Configure `workbookDownloadOrigins` with exact, canonical HTTPS origins
controlled by the approved attachment provider, such as
`https://attachments.example.com`. Set an empty list to disable the attachment
tool. The downloader sends a direct unauthenticated GET with redirects
disabled and enforces the 5 MiB hosted byte ceiling and a 15-second
deadline. The workbook parser validates the XLSX and applies its cell and
decompression limits. The response excludes attachment metadata, the signed
URL and the workbook bytes. Operation errors expose stable messages. HTTP
request-body logging at ingress must be disabled for this route because
the request includes the signed URL. Outbound request tracing must omit
signed query strings.

Local checks from `packages/app-shell` after installing and building
workspace dependencies:

```sh
pnpm exec vitest run src/lib/server/remote-workbook-input.test.ts
pnpm exec vitest run -c vitest.integration.config.ts src/lib/server/remote-mcp-tools.integration.test.ts
```
