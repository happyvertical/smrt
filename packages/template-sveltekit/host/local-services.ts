import { chmod, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { McpWorkflowToolDefinition } from '@happyvertical/smrt-app-mcp';
import { isApprovalOwner } from '@happyvertical/smrt-app-runtime';
import {
  OWNER_LINK_SECRET_ENV,
  type SmrtRuntimeLocals,
  type SmrtSvelteKitRuntime,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import {
  APPLICATION_DATABASE,
  admitAppWrite,
  BACKUP_PERMISSION,
  type BackupPlace,
  type BackupRefusal,
  backupMcpTools,
  bindBackups,
  bindPhoneAccess,
  type CandidateRules,
  copyTree,
  createPhoneRoute,
  createPhoneSessions,
  isCookbookData,
  isPhoneRequest,
  isPhoneSessionCookie,
  LocalServiceRefusal,
  localOwner,
  localPlace,
  PHONE_ACCESS_PERMISSION,
  parseBackupChanges,
  parseConnect,
  parsePhoneAccessChanges,
  parseRestoreChoice,
  phoneAccessMcpTools,
  presentPhoneSession,
  type RestoreChoice,
  RestoreRefused,
  refusePhoneSession,
  registerBackupPermissions,
  registerPhoneAccessPermissions,
  serviceJson,
  settlePendingRestore,
  vaultWriterAtStart,
} from '@happyvertical/smrt-cli/local-services';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { RequestEvent } from '@sveltejs/kit';
import { PHONE_HANDLER_SLOT } from './phone-handler-slot.js';

/**
 * Backup and phone access of the cookbook host. The services, their schedule
 * and their tools are the app shell's (`smrt-cli/local-services`); this is what
 * only this host knows: how its running data is copied, which backups it can
 * open, who its owner is and how it starts again.
 */

type Handler = Parameters<ReturnType<typeof bindPhoneAccess>['serve']>[0];
interface HandlerSlot {
  handler?: Handler;
  serve?: (handler: Handler) => void;
}

/** Models and engines downloaded again when needed: gigabytes, not records. */
const DOWNLOADS = ['model-bank-v1', 'llama-runtime'];
const DATABASE_FILES = ['', '-wal', '-shm', '-journal'].map(
  (suffix) => `${APPLICATION_DATABASE}${suffix}`,
);
const MAX_BODY_BYTES = 64 * 1024;
const COPY_TRIES = 20;

/** This host opens its own backups only; anything else is refused untouched. */
export const cookbookCandidates: CandidateRules = {
  verify(_candidate, database) {
    if (!isCookbookData(database)) throw new RestoreRefused('other_kind');
  },
};

/**
 * Copy the running app's data to the new directory `destination`. The database
 * is written by the connection that owns it, as one committed state, and never
 * read as a file. Stored files follow it: a record added meanwhile is not in
 * the copy, and at worst its file is there without it.
 */
export async function copyRunningCookbook(
  database: DatabaseInterface,
  root: string,
  destination: string,
): Promise<void> {
  await mkdir(destination, { mode: 0o700 });
  try {
    const path = join(destination, APPLICATION_DATABASE);
    for (let left = COPY_TRIES; ; left -= 1) {
      try {
        await database.query(`VACUUM INTO '${path.replaceAll("'", "''")}'`);
        break;
      } catch (error) {
        // SQLite refuses while a change is being saved on this connection.
        if (left === 0 || !/transaction/i.test(String(error))) throw error;
        await rm(path, { force: true });
        await new Promise((next) => setTimeout(next, 250));
      }
    }
    await chmod(path, 0o600);
    await copyTree(
      root,
      destination,
      new Set([...DATABASE_FILES, ...DOWNLOADS]),
    );
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}

/** Requests that change nothing in the app's records. */
const NOT_A_RECORD_WRITE =
  /^\/(?:mcp$|api\/(?:shell|_runtime|mobile|dictation)(?:\/|$))/;

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const invalid = () => new LocalServiceRefusal(400, 'send a JSON object');
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES)
    throw invalid();
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw invalid();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid();
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw invalid();
  return value as Record<string, unknown>;
}

const restoreDetails = (choice: RestoreChoice) =>
  [
    { label: 'From', value: choice.folder ?? 'Vault' },
    ...(choice.snapshot ? [{ label: 'Backup', value: choice.snapshot }] : []),
    { label: 'Now', value: 'Everything in the app is replaced' },
  ] satisfies { label: string; value: string }[];

/**
 * What a paired phone may open besides `/api/mobile/`; anything else is a 404
 * before the app runs. Left out: first setup, settings, AI accounts, backup,
 * phone access, workbook and document intake, dictation and changes to the
 * catalog (`/operations/setup/`). A path here needs `ownerOf`-style checks only
 * if it must stay on this computer: a phone acts as the owner.
 */
export function cookbookPhonePages(
  recipes: readonly string[],
): readonly string[] {
  return [
    '/_app/immutable/',
    '/_app/version.json',
    '/_app/env.js',
    '/favicon.svg',
    '/',
    '/s/',
    '/m/',
    '/attention',
    '/approvals',
    '/waiting',
    '/operations',
    '/operations/review',
    '/reports',
    '/reports/',
    '/historical-sales',
    '/historical-sales/',
    '/help',
    '/help/',
    '/api/cookbook/preferences',
    '/api/assistant/',
    // Never a prefix of `/operations/setup/` or `/api/recipes/setup`.
    ...recipes
      .filter((id) => !['setup', 'review', 'approval'].includes(id))
      .flatMap((id) => [
        `/operations/${encodeURIComponent(id)}/`,
        `/api/recipes/${encodeURIComponent(id)}/`,
      ]),
  ];
}

export type CookbookLocalServices = ReturnType<
  typeof createCookbookLocalServices
>;

/** Construct before `runtime.init`: it registers the owner's permissions. */
export function createCookbookLocalServices(options: {
  runtime: SmrtSvelteKitRuntime;
  /** Where the runtime was told its data is, if it was told. */
  dataDirectory?: string;
  /** The app's recipes, once it is ready. */
  recipes(): Promise<readonly string[]>;
}) {
  const { runtime } = options;
  registerBackupPermissions();
  registerPhoneAccessPermissions();
  const warn = (line: string) => void process.stderr.write(`${line}\n`);
  const place = (): BackupPlace => localPlace(runtime);
  // Backups are made by the CLI's own commands, which know `SMRT_DATA_DIR`
  // only. Never back up or replace a directory the app does not use.
  const available =
    (options.dataDirectory ?? process.env.SMRT_DATA_DIR) ===
    process.env.SMRT_DATA_DIR;
  const database = () => runtime.database();
  const isOwner = async (tenantId: string, id: string) =>
    isApprovalOwner(await database(), { tenantId, id });
  const local = async () => {
    if (!available || (await runtime.resolvedRuntime()).profile !== 'local')
      throw Object.assign(new Error('Not available here'), {
        code: 'not_found',
      });
  };

  const backups = bindBackups({
    admit: local,
    copy: async (root, destination) =>
      copyRunningCookbook(await database(), root, destination),
    rules: cookbookCandidates,
    tenantId: async () =>
      (await localOwner(await database()))?.tenantId ?? null,
    // The desktop wrapper starts the app again whenever it ends; the server's
    // own listener answers the signal, drains and exits.
    restart: () =>
      process.env[OWNER_LINK_SECRET_ENV] && process.listenerCount('SIGTERM') > 0
        ? () => void process.emit('SIGTERM', 'SIGTERM')
        : undefined,
  });
  const pages = async () => cookbookPhonePages(await options.recipes());
  const phones = bindPhoneAccess({
    admit: local,
    dataRoot: async () => (await runtime.localRuntime()).paths.root,
    sessions: () => createPhoneSessions(database),
    pages,
    place,
  });
  const phoneRoute = createPhoneRoute(database);

  /** The owner's own browser session on this computer's app, or a refusal. */
  async function ownerOf(event: RequestEvent) {
    const { headers, method } = event.request;
    const locals = event.locals as SmrtRuntimeLocals;
    const from = headers.get('origin');
    const site = headers.get('sec-fetch-site');
    if (!locals.user?.id || !locals.tenantId)
      throw new LocalServiceRefusal(401, 'sign in first');
    if (
      // A token (an MCP client, a phone) and a session made for another part.
      headers.has('authorization') ||
      locals.sessionParent ||
      locals.principalKind !== 'human' ||
      (site && site !== 'same-origin' && site !== 'none') ||
      // A browser leaves Origin out of its own GET, never out of a change.
      (from !== event.url.origin && (from !== null || method !== 'GET')) ||
      !(await isOwner(locals.tenantId, locals.user.id))
    )
      throw new LocalServiceRefusal(403, 'only the owner can do this');
    return { tenantId: locals.tenantId };
  }

  type Answer = (
    tenantId: string,
    event: RequestEvent,
  ) => Promise<Response> | Response;
  const route =
    (answer: Answer) =>
    async (event: RequestEvent): Promise<Response> => {
      try {
        const { tenantId } = await ownerOf(event);
        return await answer(tenantId, event);
      } catch (error) {
        if (error instanceof LocalServiceRefusal)
          return serviceJson(
            {
              error: error.message,
              ...('code' in error ? { code: error.code } : {}),
            },
            error.status,
          );
        if ((error as { code?: unknown } | null)?.code === 'not_found')
          return serviceJson({ error: 'not found' }, 404);
        throw error;
      }
    };

  const slots = globalThis as Record<symbol, HandlerSlot | undefined>;
  const slot = slots[Symbol.for(PHONE_HANDLER_SLOT)] ?? {};
  slots[Symbol.for(PHONE_HANDLER_SLOT)] = slot;
  let serving = false;
  let stopped = false;
  const serve = () => {
    if (!serving || stopped || !slot.handler) return;
    // Never rejects. Listens only if the owner left phone access on.
    void phones.serve(slot.handler);
  };
  const onHandler = () => serve();
  slot.serve = onHandler;

  return {
    /** The runtime's `vaultWriter`; asked once, at start. */
    vaultWriter: async () =>
      available ? vaultWriterAtStart(place()) : undefined,

    /** Before the runtime opens anything. Never rejects. */
    async settle() {
      if (available)
        await settlePendingRestore(place(), {
          rules: cookbookCandidates,
          warn,
        });
    },

    /** Once the app is ready: the schedule, and phones if they are on. */
    start() {
      serving = true;
      void backups.start(runtime);
      serve();
    },

    async stop() {
      stopped = true;
      if (slot.serve === onHandler) delete slot.serve;
      await Promise.all([phones.stop(), backups.stop()]);
    },

    /**
     * Right after the session step, before any route: a phone's session used
     * as a cookie is refused, and so is a change while the vault says that
     * this computer must restore first.
     */
    async refuse(event: RequestEvent): Promise<Response | undefined> {
      if (await isPhoneSessionCookie(event)) return refusePhoneSession();
      if (
        ['GET', 'HEAD', 'OPTIONS'].includes(event.request.method) ||
        NOT_A_RECORD_WRITE.test(event.url.pathname)
      )
        return undefined;
      return admitAppWrite(runtime).then(
        () => undefined,
        (error: { code?: unknown; publicMessage?: string }) => {
          if (error?.code !== 'must_restore_first') throw error;
          return serviceJson(
            { error: error.publicMessage, code: error.code },
            409,
          );
        },
      );
    },
    admitWrite: () => admitAppWrite(runtime),
    isPhone: isPhoneRequest,
    /** Around the session step only; see `presentPhoneSession`. */
    presentPhone: (event: RequestEvent) =>
      presentPhoneSession(event, runtime.sessionCookie.name),
    /** What a page on a phone may link to; null on this computer. */
    phonePages: async (event: Pick<RequestEvent, 'platform'>) =>
      (await isPhoneRequest(event)) ? pages() : null,

    // biome-ignore-start lint/style/useNamingConvention: SvelteKit HTTP method names.
    backup: {
      state: {
        GET: route((tenantId) => backups.respond((b) => b.state(tenantId))),
        PUT: route(async (tenantId, { request }) => {
          const body = await readBody(request);
          return backups.respond((b) =>
            b.update(tenantId, parseBackupChanges(body)),
          );
        }),
      },
      /** The recovery code: a page only, never a tool, never logged. */
      code: {
        POST: route((tenantId) =>
          backups.respond((b) => b.createCode(tenantId)),
        ),
        PUT: route(async (tenantId, { request }) => {
          const { code } = await readBody(request);
          return backups.respond((b) => b.confirmCode(tenantId, code));
        }),
      },
      /** The one-time code is a credential: a page only, never a tool. */
      account: {
        POST: route(async (tenantId, { request }) => {
          const body = await readBody(request);
          return backups.respond((b) =>
            b.connect(tenantId, parseConnect(body)),
          );
        }),
        DELETE: route((tenantId) =>
          backups.respond((b) => b.disconnect(tenantId)),
        ),
      },
      run: {
        POST: route((tenantId) => backups.respond((b) => b.run(tenantId))),
      },
      find: {
        POST: route(async (_tenantId, { request }) => {
          const { folder } = await readBody(request);
          if (typeof folder !== 'string')
            throw new LocalServiceRefusal(400, 'send { folder }');
          return backups.respond((b) => b.look(folder));
        }),
      },
      restore: {
        POST: route(async (tenantId, { request }) => {
          const body = await readBody(request);
          return backups.respond((b) =>
            b.prepareRestore(tenantId, parseRestoreChoice(body)),
          );
        }),
        DELETE: route((tenantId) =>
          backups.respond((b) => b.cancelRestore(tenantId)),
        ),
      },
    },

    phones: {
      state: {
        GET: route((tenantId) => phones.respond((p) => p.state(tenantId))),
        PUT: route(async (tenantId, { request }) => {
          const body = await readBody(request);
          return phones.respond((p) =>
            p.update(tenantId, parsePhoneAccessChanges(body)),
          );
        }),
      },
      retry: {
        POST: route((tenantId) => phones.respond((p) => p.retry(tenantId))),
      },
      /** A credential: a page only, never a tool, never logged. */
      ticket: {
        POST: route(() => phones.respond((p) => p.createTicket())),
      },
      phone: {
        DELETE: route((tenantId, { params }) =>
          phones.respond((p) => p.revoke(tenantId, String(params.id))),
        ),
      },
      /** For a paired phone only; a 404 for everyone else. */
      session: {
        GET: (event: RequestEvent) =>
          phoneRoute(event, (mobile) => mobile.session.GET),
        DELETE: (event: RequestEvent) =>
          phoneRoute(event, (mobile) => mobile.session.DELETE),
      },
    },
    // biome-ignore-end lint/style/useNamingConvention: SvelteKit HTTP method names.

    /**
     * The tools for a caller that already proved to be the owner, each behind
     * its own scope. A restore is only ever asked for: `hold` waits for the
     * owner, and `restore` runs what they approved.
     */
    tools(
      owner: { id: string; tenantId: string },
      scope: ReadonlySet<string>,
      hold: (args: Record<string, unknown>) => Promise<unknown>,
    ): McpWorkflowToolDefinition[] {
      const offered = [
        ...(scope.has(BACKUP_PERMISSION) ? backupMcpTools : []),
        ...(scope.has(PHONE_ACCESS_PERMISSION) ? phoneAccessMcpTools : []),
      ];
      return offered.map((tool) => {
        const { annotations } = tool;
        const hints = annotations as {
          readOnlyHint?: boolean;
          destructiveHint?: boolean;
          idempotentHint?: boolean;
          openWorldHint?: boolean;
        };
        return {
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema as never,
          outputSchema: { type: 'object', additionalProperties: true },
          effect: hints.destructiveHint
            ? 'destructive'
            : hints.readOnlyHint
              ? 'read'
              : 'write',
          idempotent:
            hints.readOnlyHint === true || hints.idempotentHint === true,
          openWorld: hints.openWorldHint === true,
          mapError: (error) =>
            error instanceof LocalServiceRefusal
              ? {
                  code: String(
                    (error as Partial<BackupRefusal>).code ?? 'invalid',
                  ),
                  message: error.message,
                }
              : undefined,
          execute: async ({ arguments: input, principal: caller }) => {
            if (
              !caller ||
              caller.id !== owner.id ||
              caller.tenantId !== owner.tenantId ||
              !(await isOwner(caller.tenantId, caller.id))
            )
              throw new Error('Principal changed');
            const args = (input ?? {}) as Record<string, unknown>;
            if (phoneAccessMcpTools.some(({ name }) => name === tool.name))
              return result(await phones.runTool(tool.name, args, owner));
            let held: unknown;
            const answer = await backups.runTool(
              tool.name,
              args,
              owner,
              async (choice) => {
                held = await hold({ ...choice });
                return undefined;
              },
            );
            return (held ?? result(answer)) as ReturnType<typeof result>;
          },
        } satisfies McpWorkflowToolDefinition;
      });
    },

    /** What an approved restore does; its slug is the permission it needs. */
    restoreTool: BACKUP_PERMISSION,
    async restore(tenantId: string, args: Record<string, unknown>) {
      if ('code' in args) throw new Error('A tool never takes the code');
      return (await backups.open()).prepareRestore(
        tenantId,
        parseRestoreChoice(args),
      );
    },
    describeRestore: (args: Record<string, unknown>) => ({
      summary: 'Replace everything with a backup',
      details: restoreDetails(parseRestoreChoice(args)),
    }),
  };
}

const result = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  structuredContent: value as Record<string, unknown>,
});
