/** Local owner QA bookmarks. The runtime owns the single-writer lease and custody. */
import { createHash, randomUUID } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { McpWorkflowToolDefinition } from '@happyvertical/smrt-app-mcp';
import type {
  SmrtRuntimeLocals,
  SmrtSvelteKitRuntime,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import type { RequestEvent } from '@sveltejs/kit';

export const QA_PERMISSION = 'app.qa';
const MAX_MARKERS = 100;
const VIEWS = [
  'home',
  'records',
  'settings',
  'onboarding',
  'workbook',
  'operations',
  'reports',
  'other',
] as const;
const NOTES = [
  'bookmark',
  'layout',
  'clipped-content',
  'overlapping-content',
  'missing-control',
  'navigation',
  'interaction',
  'unresponsive-control',
  'accessibility',
  'performance',
  'unexpected-result',
] as const;
const AREAS = [
  'page',
  'header',
  'sidebar',
  'assistant',
  'dialog',
  'form',
  'table',
  'other',
] as const;
type View = (typeof VIEWS)[number];
type Note = (typeof NOTES)[number];
type Area = (typeof AREAS)[number];
interface QaBuild {
  revision: string | null;
  version: string | null;
  fingerprint: string | null;
}
interface QaBuildInput {
  revision?: unknown;
  version?: unknown;
  fingerprint?: unknown;
}

/** The launcher supplies identity only. Unstructured environment values never enter a report. */
function safeBuild(input: QaBuildInput): QaBuild {
  return {
    revision:
      typeof input.revision === 'string' &&
      /^[0-9a-f]{40}$/.test(input.revision)
        ? input.revision
        : null,
    version:
      typeof input.version === 'string' &&
      /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(input.version)
        ? input.version
        : null,
    fingerprint:
      typeof input.fingerprint === 'string' &&
      /^[0-9a-f]{64}$/.test(input.fingerprint)
        ? input.fingerprint
        : null,
  };
}
interface QaMarker {
  id: string;
  at: string;
  build: QaBuild;
  view: View;
  note: Note;
  area: Area;
}
interface QaReport {
  version: 1;
  enabled: boolean;
  build: QaBuild;
  sessionId: string | null;
  startedAt: string | null;
  markers: QaMarker[];
}
interface Actor {
  id: string;
  tenantId: string;
}
const emptyReport = (build: QaBuild): QaReport => ({
  version: 1,
  enabled: false,
  build,
  sessionId: null,
  startedAt: null,
  markers: [],
});
class QaError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}
const oneOf = <T extends string>(values: readonly T[], value: unknown): T => {
  if (!values.includes(value as T))
    throw new QaError(400, 'invalid_annotation');
  return value as T;
};

function validDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  );
}

/** Only enum annotations are persisted, never arbitrary text, URL, DOM, screenshots,
 * record values, IDs from the application, or browser telemetry. Unknown inputs are refused. */
export function createQaStore(
  root: string,
  actor: Actor,
  metadata: QaBuildInput = {},
) {
  const build = safeBuild(metadata);
  const directory = join(root, 'qa');
  const key = createHash('sha256')
    .update(JSON.stringify([actor.tenantId, actor.id]))
    .digest('hex');
  const file = join(directory, `${key}.json`);
  function read(): QaReport {
    try {
      const stored = JSON.parse(readFileSync(file, 'utf8')) as QaReport;
      if (
        stored.version !== 1 ||
        typeof stored.enabled !== 'boolean' ||
        typeof stored.sessionId !== 'string' ||
        !/^[0-9a-f-]{36}$/.test(stored.sessionId) ||
        typeof stored.startedAt !== 'string' ||
        !validDate(stored.startedAt) ||
        !Array.isArray(stored.markers) ||
        stored.markers.length > MAX_MARKERS
      )
        throw new Error('invalid report');
      return {
        version: 1,
        enabled: stored.enabled,
        build,
        sessionId: stored.sessionId,
        startedAt: stored.startedAt,
        markers: stored.markers.map((marker, index) => {
          if (
            marker.id !== `M${String(index + 1).padStart(3, '0')}` ||
            !validDate(marker.at)
          )
            throw new Error('invalid bookmark');
          return {
            id: marker.id,
            at: marker.at,
            build: safeBuild(marker.build ?? {}),
            view: oneOf(VIEWS, marker.view),
            note: oneOf(NOTES, marker.note),
            area: oneOf(AREAS, marker.area),
          };
        }),
      };
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT')
        return emptyReport(build);
      throw new QaError(503, 'report_unavailable');
    }
  }
  function write(report: QaReport) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(report), {
        mode: 0o600,
        flag: 'wx',
      });
      renameSync(temporary, file);
    } finally {
      rmSync(temporary, { force: true });
    }
    return report;
  }
  function execute(body: Record<string, unknown>) {
    const action = body.action;
    const fields =
      action === 'mark'
        ? ['action', 'sessionId', 'view', 'note', 'area']
        : ['action'];
    if (Object.keys(body).some((key) => !fields.includes(key)))
      throw new QaError(400, 'invalid_annotation');
    if (action === 'delete') {
      rmSync(file, { force: true });
      return emptyReport(build);
    }
    const current = read();
    if (action === 'state' || action === 'export') return current;
    if (action === 'disable')
      return current.enabled ? write({ ...current, enabled: false }) : current;
    if (action === 'enable') {
      if (current.enabled) return current;
      return write({
        ...current,
        enabled: true,
        sessionId: current.sessionId ?? randomUUID(),
        startedAt: current.startedAt ?? new Date().toISOString(),
      });
    }
    if (action === 'reset' && current.enabled)
      return write({
        ...emptyReport(build),
        enabled: true,
        sessionId: randomUUID(),
        startedAt: new Date().toISOString(),
      });
    if (action !== 'mark' && action !== 'reset')
      throw new QaError(400, 'invalid_action');
    if (!current.enabled || current.sessionId !== body.sessionId)
      throw new QaError(409, 'qa_session_inactive');
    if (current.markers.length >= MAX_MARKERS)
      throw new QaError(409, 'report_full');
    const marker: QaMarker = {
      id: `M${String(current.markers.length + 1).padStart(3, '0')}`,
      at: new Date().toISOString(),
      build,
      view: oneOf(VIEWS, body.view),
      note: oneOf(NOTES, body.note),
      area: oneOf(AREAS, body.area),
    };
    return write({ ...current, markers: [...current.markers, marker] });
  }
  return { execute };
}

export function createCookbookQa(runtime: SmrtSvelteKitRuntime) {
  async function localOwner(event: RequestEvent): Promise<Actor | null> {
    const locals = event.locals as SmrtRuntimeLocals;
    if (
      !locals.user?.id ||
      !locals.tenantId ||
      !locals.sessionId ||
      !locals.permissions?.includes(QA_PERMISSION) ||
      event.request.headers.has('authorization')
    )
      return null;
    if ((await runtime.resolvedRuntime()).profile !== 'local') return null;
    const local = await runtime.localRuntime();
    const token = event.cookies.get(runtime.sessionCookie.name);
    const restored = token ? await local.restoreSession(token) : null;
    if (
      !restored ||
      restored.sessionId !== locals.sessionId ||
      restored.user.id !== locals.user.id ||
      restored.tenantId !== locals.tenantId ||
      restored.parent ||
      restored.permissionCeiling !== null ||
      !['local-bootstrap', 'password', 'passkey'].includes(
        restored.authMethod ?? '',
      )
    )
      return null;
    if (
      !(await local.mcpTokens?.isOwnerSession?.({
        userId: locals.user.id,
        tenantId: locals.tenantId,
      }))
    )
      return null;
    return { id: locals.user.id, tenantId: locals.tenantId };
  }
  function isLoopback(event: RequestEvent) {
    try {
      return (
        ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(
          event.getClientAddress(),
        ) &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(event.url.hostname) &&
        event.request.headers.get('host') === event.url.host
      );
    } catch {
      return false;
    }
  }
  async function store(actor: Actor) {
    return createQaStore((await runtime.localRuntime()).paths.root, actor, {
      revision: process.env.SMRT_QA_REVISION,
      version: process.env.SMRT_QA_VERSION,
      fingerprint: process.env.SMRT_QA_BUILD_FINGERPRINT,
    });
  }
  async function available(event: RequestEvent): Promise<boolean> {
    try {
      return isLoopback(event) && !!(await localOwner(event));
    } catch {
      return false;
    }
  }
  async function handle(event: RequestEvent) {
    const headers = { 'cache-control': 'no-store' };
    try {
      if (!isLoopback(event)) throw new QaError(403, 'not_allowed');
      const actor = await localOwner(event);
      if (!actor) throw new QaError(403, 'not_allowed');
      let body: Record<string, unknown> = { action: 'state' };
      if (event.request.method === 'POST') {
        if (event.request.headers.get('origin') !== event.url.origin)
          throw new QaError(403, 'invalid_origin');
        if (
          event.request.headers.get('content-type')?.split(';')[0] !==
          'application/json'
        )
          throw new QaError(415, 'invalid_request');
        const reader = event.request.body?.getReader();
        if (!reader) throw new QaError(400, 'invalid_request');
        let raw = '';
        const decoder = new TextDecoder();
        let bytes = 0;
        try {
          for (;;) {
            const part = await reader.read();
            if (part.done) break;
            bytes += part.value.byteLength;
            if (bytes > 2048) {
              await reader.cancel();
              throw new QaError(413, 'body_too_large');
            }
            raw += decoder.decode(part.value, { stream: true });
          }
          body = JSON.parse(raw + decoder.decode());
        } catch (cause) {
          if (cause instanceof QaError) throw cause;
          throw new QaError(400, 'invalid_request');
        } finally {
          reader.releaseLock();
        }
        if (!body || typeof body !== 'object' || Array.isArray(body))
          throw new QaError(400, 'invalid_request');
      } else if (event.request.method !== 'GET')
        throw new QaError(405, 'invalid_request');
      const result = (await store(actor)).execute(body);
      return Response.json(result, {
        headers:
          body.action === 'export'
            ? {
                ...headers,
                'content-disposition': 'attachment; filename="qa-report.json"',
              }
            : headers,
      });
    } catch (cause) {
      const failure =
        cause instanceof QaError
          ? cause
          : new QaError(503, 'report_unavailable');
      return Response.json(
        { code: failure.code },
        { status: failure.status, headers },
      );
    }
  }
  /** Regular app plugin and assistant grants never include QA. A separately issued
   * app.qa token may inspect/export while capture is enabled; consent and deletion
   * are only available to an unrestricted authenticated first-party owner session. */
  async function tools(
    event: RequestEvent,
    actor: Actor,
    scope: ReadonlySet<string>,
    bearer: boolean,
  ): Promise<McpWorkflowToolDefinition[]> {
    if (!scope.has(QA_PERMISSION) || !isLoopback(event)) return [];
    const origin = event.request.headers.get('origin');
    if (origin !== null && origin !== event.url.origin) return [];
    const local = await runtime.localRuntime();
    if (
      !(await local.mcpTokens?.isOwnerSession?.({
        userId: actor.id,
        tenantId: actor.tenantId,
      }))
    )
      return [];
    const ownerSession = !bearer && !!(await localOwner(event));
    if (
      !ownerSession &&
      (!bearer || !(await store(actor)).execute({ action: 'state' }).enabled)
    )
      return [];
    const actions = ownerSession
      ? ['state', 'export', 'enable', 'disable', 'delete', 'reset', 'mark']
      : ['state', 'export'];
    return actions.map((action) => ({
      name: `qa_${action}`,
      description: `Local QA report: ${action}. Report includes only timestamped bookmark and controlled annotations.`,
      inputSchema:
        action === 'mark'
          ? {
              type: 'object',
              properties: {
                sessionId: { type: 'string' },
                view: { type: 'string', enum: [...VIEWS] },
                note: { type: 'string', enum: [...NOTES] },
                area: { type: 'string', enum: [...AREAS] },
              },
              required: ['sessionId', 'view', 'note', 'area'],
              additionalProperties: false,
            }
          : { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: { type: 'object', additionalProperties: true },
      effect: action === 'state' || action === 'export' ? 'read' : 'write',
      idempotent: action !== 'mark' && action !== 'reset',
      openWorld: false,
      requiredScopes: [QA_PERMISSION],
      requiresConfirm: [
        'enable',
        'disable',
        'delete',
        'reset',
        'export',
      ].includes(action),
      execute: async ({ arguments: args, principal }) => {
        if (
          principal?.id !== actor.id ||
          principal.tenantId !== actor.tenantId ||
          !principal.scopes?.includes(QA_PERMISSION)
        )
          throw new QaError(403, 'not_allowed');
        if (ownerSession && !(await localOwner(event)))
          throw new QaError(403, 'not_allowed');
        if (ownerSession && action !== 'state' && origin !== event.url.origin)
          throw new QaError(403, 'invalid_origin');
        const report = await store(actor);
        if (!ownerSession && !report.execute({ action: 'state' }).enabled)
          throw new QaError(403, 'not_allowed');
        const { confirm: _confirm, ...input } = args;
        const result = report.execute({ ...input, action });
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result,
        };
      },
    }));
  }
  return { available, handle, tools };
}
