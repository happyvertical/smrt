// The remote catalog is fixed. All app reads still use the tenant's live
// engine and all workbook writes go through the hosted import workflow.
import {
  McpAccessError,
  type McpAppPrincipal,
  type McpAppServer,
} from '@happyvertical/smrt-app-mcp';
import type { AppReportResult } from '../../engine/reports.ts';
import { AppCollection } from '../objects/App.ts';
import type { CloudImportProjection } from './cloud-import.ts';
import { getShellDb, hostFor, shellProfile } from './host.ts';
import { HttpError } from './http.ts';
import { isOwner, type Principal, principalFor, runAs } from './owner.ts';
import {
  REMOTE_MCP_SCOPE,
  type RemoteMcpEligibility,
} from './remote-mcp-contract.ts';
import {
  downloadRemoteWorkbook,
  REMOTE_WORKBOOK_FILE_SCHEMA,
  RemoteWorkbookError,
  remoteInputObject,
  remoteInputString,
  remoteWorkbookOrigins,
  remoteWorkbookUrl,
} from './remote-workbook-input.ts';
import { APP_SLUG } from './version-store.ts';

const MAX_REPORTS = 40;
const MAX_ROWS = 16;
const MAX_COLUMNS = 20;
const MAX_CELL_LENGTH = 120;
const MAX_ROW_BYTES = 16 * 1024;
const MAX_NOTE = 500;
const MAX_REVIEW_ITEMS = 32;
const MAX_REVIEW_LABEL = 160;
const ID_PATTERN = '^[A-Za-z0-9_.:-]{1,128}$';
const identifier = new RegExp(ID_PATTERN);
const unavailable = () =>
  new McpAccessError(403, 'This workspace operation is unavailable.');

type Tool = Awaited<ReturnType<McpAppServer['listTools']>>[number];

function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  options: { write?: boolean; file?: boolean } = {},
): Tool {
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
    outputSchema: { type: 'object' },
    annotations: {
      readOnlyHint: !options.write,
      destructiveHint: false,
      idempotentHint: !options.write,
      openWorldHint: options.file === true,
    },
    ...(options.file ? { _meta: { 'openai/fileParams': ['file'] } } : {}),
  };
}

const idSchema = { type: 'string', pattern: ID_PATTERN };
const TOOLS = [
  tool(
    'get_workspace',
    'Find your workspace, available saved reports, and any current workbook import you can review.',
    {},
  ),
  tool(
    'run_report',
    'Run a saved report from your workspace against the current live records.',
    { reportId: idSchema },
  ),
  tool(
    'start_workbook_import',
    'Start a review for a user-provided Excel workbook. The workspace owner can approve and apply the changes in the browser.',
    { file: REMOTE_WORKBOOK_FILE_SCHEMA },
    { write: true, file: true },
  ),
  tool(
    'get_import_review',
    'Check the status of a workbook import and find its browser review.',
    { importId: idSchema },
  ),
  tool(
    'revise_import',
    'Rename a source column in the import review. Follow the revision instructions in the review.',
    {
      importId: idSchema,
      revision: idSchema,
      note: { type: 'string', minLength: 1, maxLength: MAX_NOTE },
    },
    { write: true },
  ),
];

class RemoteToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function scopedPrincipal(principal?: McpAppPrincipal | null): Principal | null {
  if (
    !principal?.id ||
    !principal.tenantId ||
    principal.kind !== 'human' ||
    principal.tenantBinding !== 'direct' ||
    !principal.identity ||
    principal.scopes?.length !== 1 ||
    principal.scopes[0] !== REMOTE_MCP_SCOPE
  )
    return null;
  return { id: principal.id, tenantId: principal.tenantId };
}

function isIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    identifier.test(value) &&
    value !== '.' &&
    value !== '..'
  );
}

function requiredId(value: unknown): string {
  if (!isIdentifier(value))
    throw new RemoteToolError(
      'invalid_arguments',
      'Provide a valid identifier.',
    );
  return value;
}

async function existingApp(owner: Principal) {
  const apps = await AppCollection.create({ db: await getShellDb() });
  const [app] = await apps.list({
    where: { slug: APP_SLUG, tenantId: owner.tenantId },
    limit: 1,
  });
  if (
    !app?.id ||
    !('tenantId' in app) ||
    app.tenantId !== owner.tenantId ||
    Number(app.currentVersion) < 0
  )
    throw new RemoteToolError(
      'workspace_unavailable',
      'This workspace is unavailable.',
    );
  return { id: app.id, name: app.name.slice(0, 120) };
}

function reportPreview(result: AppReportResult) {
  const columns = result.columns.slice(0, MAX_COLUMNS);
  let truncated = result.truncated || columns.length < result.columns.length;
  const rows: (string | number | boolean | null)[][] = [];
  let rowBytes = 2;
  for (const row of result.rows.slice(0, MAX_ROWS)) {
    const cells = columns.map((column) => {
      const displayColumn = column.labelColumn ?? column.id;
      const value = Object.hasOwn(row, displayColumn)
        ? row[displayColumn]
        : null;
      if (typeof value !== 'string' || value.length <= MAX_CELL_LENGTH)
        return value;
      truncated = true;
      return value.slice(0, MAX_CELL_LENGTH);
    });
    rowBytes += Buffer.byteLength(JSON.stringify(cells)) + 1;
    if (rowBytes > MAX_ROW_BYTES) break;
    rows.push(cells);
  }
  return {
    columns: columns.map(({ id, label, type, labelColumn, money }) => ({
      id,
      label: label.slice(0, 120),
      type: labelColumn ? 'string' : type,
      ...(money
        ? { money: { currency: money.currency, scale: money.scale } }
        : {}),
    })),
    rows,
    rowCount: result.rowCount,
    truncated: truncated || rows.length < result.rows.length,
  };
}

function safeToolFailure(error: unknown, name: string): RemoteToolError {
  if (error instanceof HttpError) {
    if (error.status === 404 && name.includes('import'))
      return new RemoteToolError(
        'import_unavailable',
        'This workbook import is unavailable.',
      );
    if (error.status === 409 && name.includes('import'))
      return new RemoteToolError(
        'import_conflict',
        'The workspace cannot stage this import in its current state. Open the workspace to continue.',
      );
    if (error.status === 413 && name === 'start_workbook_import')
      return new RemoteToolError(
        'workbook_too_large',
        'The workbook exceeds an import limit.',
      );
    if (error.status === 415 && name === 'start_workbook_import')
      return new RemoteToolError(
        'invalid_file',
        'Attach a supported Excel .xlsx workbook.',
      );
    if (error.status === 422 && name === 'start_workbook_import')
      return new RemoteToolError(
        'invalid_workbook_data',
        'The workbook does not meet the hosted import requirements.',
      );
    if (error.status === 422 && name === 'revise_import')
      return new RemoteToolError(
        'invalid_revision',
        'Use a revision instruction supported by the current workbook review.',
      );
  }
  return new RemoteToolError(
    'operation_failed',
    'The workspace operation could not be completed.',
  );
}

export function createRemoteMcpServer(
  isEligible: RemoteMcpEligibility,
  publicOrigin: string,
  workbookDownloadOrigins: readonly string[] = [],
): McpAppServer {
  const origins = remoteWorkbookOrigins(workbookDownloadOrigins);
  const origin = URL.parse(publicOrigin);
  if (origin?.protocol !== 'https:' || origin.origin !== publicOrigin)
    throw new Error('Supply the exact public HTTPS workspace origin.');
  const workspaceUrl = new URL('/', origin).href;
  const reportUrl = (reportId: string) =>
    new URL(`/reports/${encodeURIComponent(reportId)}`, publicOrigin).href;

  async function hasGrant(
    owner: Principal,
    toolName: string,
  ): Promise<boolean> {
    try {
      return (
        (await isEligible({
          tenantId: owner.tenantId,
          userId: owner.id,
          toolName,
        })) === true
      );
    } catch {
      return false;
    }
  }

  async function verified(principal: McpAppPrincipal | null | undefined) {
    const owner = scopedPrincipal(principal);
    return owner && (await shellProfile()) === 'cloud' && (await isOwner(owner))
      ? owner
      : null;
  }

  return {
    serverInfo: { name: 'SMRT Workspace', version: '1.0.0' },
    async getToolsListCacheHint() {
      return { ttlMs: 0, cacheScope: 'private' };
    },
    async listTools({ principal }) {
      const owner = await verified(principal).catch(() => null);
      if (!owner) return [];
      const visible = await Promise.all(
        TOOLS.map(
          async (entry) =>
            (entry.name !== 'start_workbook_import' || origins.size > 0) &&
            (await hasGrant(owner, entry.name)),
        ),
      );
      return structuredClone(TOOLS.filter((_, index) => visible[index]));
    },
    async callTool({ name, arguments: args = {}, principal, signal }) {
      const owner = await verified(principal).catch(() => null);
      const entry = TOOLS.find((item) => item.name === name);
      if (
        !owner ||
        !entry ||
        (name === 'start_workbook_import' && origins.size === 0) ||
        !(await hasGrant(owner, name))
      )
        throw unavailable();

      try {
        const required = entry.inputSchema.required as string[];
        if (
          !remoteInputObject(args, required) ||
          required.some((key) => !Object.hasOwn(args, key))
        )
          throw new RemoteToolError(
            'invalid_arguments',
            'Provide only the named tool inputs.',
          );

        let attachment: URL | undefined;
        let reportId: string | undefined;
        let importId: string | undefined;
        if (name === 'start_workbook_import')
          attachment = remoteWorkbookUrl(args.file, origins);
        else if (name === 'run_report') reportId = requiredId(args.reportId);
        else if (name !== 'get_workspace') importId = requiredId(args.importId);
        const revision =
          name === 'revise_import' ? requiredId(args.revision) : undefined;
        const note = args.note;
        if (revision && !remoteInputString(note, MAX_NOTE))
          throw new RemoteToolError(
            'invalid_arguments',
            'Provide a short revision note.',
          );

        const result = await runAs(owner, async () => {
          const app = await existingApp(owner);
          if (name === 'get_workspace') {
            const reports = (await hasGrant(owner, 'run_report'))
              ? Object.entries(
                  (await hostFor('live')).def.reports ?? {},
                ).filter(([id]) => isIdentifier(id))
              : [];
            const currentImport = (await hasGrant(owner, 'get_import_review'))
              ? await findCurrentImport(owner, app.id)
              : null;
            return {
              workspace: { name: app.name, url: workspaceUrl },
              reports: reports.slice(0, MAX_REPORTS).map(([id, report]) => ({
                reportId: id,
                title: (report.label ?? report.spec.title ?? id).slice(0, 120),
                url: reportUrl(id),
              })),
              reportsTruncated: reports.length > MAX_REPORTS,
              ...(currentImport ? { currentImport } : {}),
            };
          }

          if (reportId) {
            const host = await hostFor('live');
            if (!Object.hasOwn(host.def.reports ?? {}, reportId))
              throw new RemoteToolError(
                'report_unavailable',
                'This report is unavailable.',
              );
            const report = await host.runReport(
              principalFor(owner, host.def),
              reportId,
              {
                maxRows: MAX_ROWS,
              },
            );
            return {
              reportId,
              title: report.title.slice(0, 120),
              url: reportUrl(reportId),
              ...reportPreview(report),
            };
          }

          const workflow = await import('./cloud-import.ts');
          const pin = { appId: app.id };
          if (attachment) {
            await workflow.assertCloudImportTarget(owner, pin);
            const bytes = await downloadRemoteWorkbook(
              attachment,
              workflow.CLOUD_IMPORT_MAX_BYTES,
              signal,
            );
            if (
              signal?.aborted ||
              !(await isOwner(owner)) ||
              !(await hasGrant(owner, name))
            )
              throw unavailable();
            return importProjection(
              await workflow.startCloudImport(owner, bytes, pin),
            );
          }
          if (importId && revision && typeof note === 'string')
            return importProjection(
              await workflow.reviseCloudImport(
                owner,
                importId,
                revision,
                note,
                pin,
              ),
            );
          if (importId && name === 'get_import_review')
            return importProjection(
              await workflow.reviewCloudImport(owner, importId, pin),
            );
          throw new RemoteToolError(
            'invalid_arguments',
            'Provide the required tool inputs.',
          );
        });

        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result,
        };
      } catch (error) {
        if (error instanceof McpAccessError) throw unavailable();
        const workbookMessage = {
          invalid_file: 'Attach a supported Excel .xlsx workbook.',
          download_failed:
            'The workbook could not be downloaded. Attach it again and retry.',
          workbook_too_large: 'The workbook exceeds the import size limit.',
        };
        const failure =
          error instanceof RemoteWorkbookError
            ? new RemoteToolError(error.code, workbookMessage[error.code])
            : error instanceof RemoteToolError
              ? error
              : safeToolFailure(error, name);
        return {
          content: [{ type: 'text', text: failure.message }],
          structuredContent: { code: failure.code, message: failure.message },
          isError: true,
        };
      }
    },
  };

  async function findCurrentImport(owner: Principal, appId: string) {
    try {
      const { currentCloudImport } = await import('./cloud-import.ts');
      const current = await currentCloudImport(owner, { appId });
      return current ? importProjection(current) : null;
    } catch {
      // Read-first workspaces are available independently of hosted imports.
      return null;
    }
  }

  function importProjection(result: CloudImportProjection) {
    const { importId, revision, status, counts, reviewPath, review } = result;
    return {
      importId,
      revision,
      status,
      ...(counts
        ? { counts: { tables: counts.tables, rows: counts.rows } }
        : {}),
      ...(reviewPath === '/changes'
        ? {
            reviewUrl: new URL('/changes', publicOrigin).href,
            revisionInstructions: result.revisionInstructions,
          }
        : {}),
      ...(review ? { review: reviewProof(review) } : {}),
    };
  }
}

function reviewProof(review: NonNullable<CloudImportProjection['review']>) {
  const { tables, quantity, revisionChoices, checkState, excludedSheets } =
    review;
  const choices = revisionChoices
    .filter(
      ({ sheet, heading }) =>
        sheet.length <= MAX_REVIEW_LABEL && heading.length <= MAX_REVIEW_LABEL,
    )
    .slice(0, MAX_REVIEW_ITEMS)
    .map(({ sheet, heading }) => ({ sheet, heading }));
  return {
    checkState,
    excludedSheets: excludedSheets
      .slice(0, MAX_REVIEW_ITEMS)
      .map((sheet) => sheet.slice(0, MAX_REVIEW_LABEL)),
    tables: tables.slice(0, MAX_REVIEW_ITEMS).map((table) => ({
      sheet: table.sheet.slice(0, MAX_REVIEW_LABEL),
      label: table.label.slice(0, MAX_REVIEW_LABEL),
      sourceRows: table.sourceRows,
      loadedRows: table.loadedRows,
      excludedSubtotalRows: table.excludedSubtotalRows.slice(
        0,
        MAX_REVIEW_ITEMS,
      ),
    })),
    ...(quantity
      ? {
          quantity: {
            sheet: quantity.sheet.slice(0, MAX_REVIEW_LABEL),
            heading: quantity.heading.slice(0, MAX_REVIEW_LABEL),
            total: quantity.total,
          },
        }
      : {}),
    revisionChoices: choices,
    truncated:
      review.truncated ||
      excludedSheets.length > MAX_REVIEW_ITEMS ||
      choices.length < revisionChoices.length ||
      tables.length > MAX_REVIEW_ITEMS ||
      tables.some(
        (table) => table.excludedSubtotalRows.length > MAX_REVIEW_ITEMS,
      ),
  };
}
