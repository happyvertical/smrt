/**
 * Self-service "my sessions" (#6027): list and revoke your OWN browser and
 * terminal sessions.
 *
 * The only identity input is the caller's session row id, taken by the host
 * from its own session state, so there is no way to name another person. Other
 * sessions are addressed by a one-way handle, never by row id.
 */

import { createHash } from 'node:crypto';
import { createLogger } from '@happyvertical/logger';
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import { SessionCollection } from '../collections/SessionCollection.js';
import type { Session } from '../models/Session.js';
import { type SessionContext, SessionService } from './SessionService.js';

const logger = createLogger({ level: 'info' });

/**
 * Slugs a session WITH a permission ceiling must list to use these operations.
 * A session without a ceiling needs no grant: the data is the person's own.
 */
export const ACCOUNT_SESSION_PERMISSIONS = Object.freeze({
  list: 'account.sessions.read',
  revoke: 'account.sessions.revoke',
});

export type AccountSessionKind =
  | 'browser'
  | 'terminal'
  | 'mobile'
  | 'pin'
  | 'other';

/** One session as its owner may see it. Carries no credential. */
export interface AccountSessionSummary {
  /** Non-secret reference for revocation; cannot sign in. */
  handle: string;
  kind: AccountSessionKind;
  /** How it was signed in (`password`, `oidc`, `terminal`, …), if recorded. */
  signInMethod: string | null;
  /** Device description. Reported by the client at sign-in: untrusted text. */
  label: string;
  /**
   * The client's own text alone, or null when it reported none. `label` then
   * is an English fallback: localize from `kind` and this instead.
   */
  device?: string | null;
  /** The session making this request. */
  current: boolean;
  /** Carries a permission ceiling. */
  scoped: boolean;
  createdAt: string | null;
  lastUsedAt: string | null;
  /** Null when `neverExpires`. */
  expiresAt: string | null;
  neverExpires: boolean;
}

export type AccountSessionErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'invalid'
  | 'internal';

const STATUS: Record<AccountSessionErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  invalid: 400,
  internal: 500,
};

/** A failure safe to show a caller. */
export class AccountSessionError extends Error {
  readonly status: number;
  constructor(
    readonly code: AccountSessionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AccountSessionError';
    this.status = STATUS[code];
  }
}

/** Project a failure to a safe one; unexpected detail is never reflected. */
export function describeAccountSessionError(
  error: unknown,
): AccountSessionError {
  if (error instanceof AccountSessionError) return error;
  // The raw error can carry database credentials; do not log it.
  logger.error('Account session operation failed');
  return new AccountSessionError('internal', 'The operation failed.');
}

const HANDLE_PATTERN = /^sh_[0-9a-f]{32}$/;

/**
 * The public handle of a session id. One way: ids are random UUIDs, so the
 * digest neither reveals nor can be searched for the credential.
 */
export function accountSessionHandle(sessionId: string): string {
  const digest = createHash('sha256')
    .update(`smrt-users:session-handle:v1:${sessionId}`)
    .digest('hex');
  return `sh_${digest.slice(0, 32)}`;
}

const KINDS: Record<string, AccountSessionKind> = {
  oidc: 'browser',
  'magic-link': 'browser',
  password: 'browser',
  passkey: 'browser',
  terminal: 'terminal',
  mobile: 'mobile',
  pin: 'pin',
};

const KIND_LABELS: Record<AccountSessionKind, string> = {
  browser: 'Browser',
  terminal: 'Command line',
  mobile: 'Mobile app',
  pin: 'PIN sign-in',
  other: 'Session',
};

function reportedDevice(session: Session): string {
  return String(session.userAgent ?? '')
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .trim()
    .slice(0, 200);
}

function describeDevice(agent: string, kind: AccountSessionKind): string {
  if (!agent) return KIND_LABELS[kind];
  // A terminal session records the browser that approved it.
  return kind === 'terminal' ? `Command line, approved from ${agent}` : agent;
}

const iso = (value: unknown): string | null => {
  const date = value instanceof Date ? value : new Date(String(value ?? ''));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

export class AccountSessionService {
  private sessions!: SessionCollection;
  private sessionService!: SessionService;

  private constructor(private readonly options: SmrtClassOptions) {}

  static async create(
    options: SmrtClassOptions,
  ): Promise<AccountSessionService> {
    const service = new AccountSessionService(options);
    service.sessions = await SessionCollection.create(service.options);
    // No auto-extend: managing sessions renews nothing beyond normal use.
    service.sessionService = await SessionService.create({
      ...service.options,
      autoExtend: false,
    });
    return service;
  }

  /** The row id of the live session a presented bearer belongs to, or null. */
  async sessionIdForToken(token: string): Promise<string | null> {
    return this.sessionService.findLiveSessionIdByToken(token);
  }

  /**
   * The caller, from their own live session. Layered/PIN sessions are refused;
   * a ceilinged session needs the operation's slug in its ceiling.
   */
  private async authorize(
    callerSessionId: string | null | undefined,
    operation: keyof typeof ACCOUNT_SESSION_PERMISSIONS,
    expectedUserId?: string,
  ): Promise<SessionContext & { userId: string }> {
    const context =
      typeof callerSessionId === 'string' && callerSessionId
        ? await this.sessionService.loadSessionContextById(callerSessionId)
        : null;
    const userId = context?.user.id;
    if (
      !context ||
      !userId ||
      (expectedUserId !== undefined && expectedUserId !== userId)
    ) {
      throw new AccountSessionError('unauthenticated', 'Sign in to continue.');
    }
    const ceiling = context.permissionCeiling;
    if (
      context.parent ||
      context.authMethod === 'pin' ||
      (ceiling && !ceiling.includes(ACCOUNT_SESSION_PERMISSIONS[operation]))
    ) {
      throw new AccountSessionError(
        'forbidden',
        'This session may not manage sign-in sessions.',
      );
    }
    return { ...context, userId };
  }

  /** The caller's live sessions, most recently used first. */
  async list(
    callerSessionId: string | null | undefined,
    options: { expectedUserId?: string } = {},
  ): Promise<{ sessions: AccountSessionSummary[] }> {
    const caller = await this.authorize(
      callerSessionId,
      'list',
      options.expectedUserId,
    );
    const rows: Session[] = [];
    for (const id of await this.sessions.findActiveIdsByUser(caller.userId)) {
      const row = await this.sessions.findValidSession(id);
      if (!row || row.userId !== caller.userId) continue;
      if (row.isLayered()) {
        const parent = await this.sessions.findValidSession(
          row.parentSessionId as string,
        );
        if (!parent || parent.isLayered()) continue;
      }
      rows.push(row);
    }
    rows.sort(
      (a, b) =>
        new Date(b.lastAccessedAt).getTime() -
        new Date(a.lastAccessedAt).getTime(),
    );
    return {
      sessions: rows.map((row) => {
        const kind = row.isLayered()
          ? 'pin'
          : (KINDS[row.authMethod ?? ''] ?? 'other');
        const agent = reportedDevice(row);
        const never = row.isNeverExpiring();
        const cap = row.getAbsoluteExpiry();
        const expiry = new Date(row.expiresAt);
        return {
          handle: accountSessionHandle(row.id as string),
          kind,
          signInMethod: row.authMethod ?? null,
          label: describeDevice(agent, kind),
          device: agent || null,
          current: row.id === caller.sessionId,
          scoped: row.getPermissionCeiling() !== null,
          createdAt: iso(row.getAuthenticatedAt()),
          lastUsedAt: iso(row.lastAccessedAt),
          expiresAt: never ? null : iso(cap && cap < expiry ? cap : expiry),
          neverExpires: never,
        };
      }),
    };
  }

  /**
   * Revoke one of the caller's sessions (and anything layered on it). It stops
   * working on its next request. Another person's handle, an unknown one and
   * an already revoked one are all the same `not_found`.
   */
  async revoke(
    callerSessionId: string | null | undefined,
    handle: unknown,
    options: { expectedUserId?: string } = {},
  ): Promise<{ revoked: true; handle: string; current: boolean }> {
    const caller = await this.authorize(
      callerSessionId,
      'revoke',
      options.expectedUserId,
    );
    if (typeof handle === 'string' && HANDLE_PATTERN.test(handle)) {
      // Matched only against the caller's own ids.
      for (const id of await this.sessions.findActiveIdsByUser(caller.userId)) {
        if (accountSessionHandle(id) !== handle) continue;
        if (!(await this.sessionService.destroySession(id))) break;
        return { revoked: true, handle, current: id === caller.sessionId };
      }
    }
    throw new AccountSessionError('not_found', 'Session not found.');
  }
}

/** Structurally a `HostOperationToolDefinition` of `smrt-app-mcp`. */
export interface AccountSessionHostTool {
  name: string;
  description: string;
  effect: 'read' | 'destructive';
  idempotent: boolean;
  openWorld: boolean;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  handler(call: {
    arguments: Record<string, unknown>;
    principal: { id?: string } | null;
  }): Promise<Record<string, unknown>>;
  mapError(error: unknown): { code: string; message: string };
}

export interface AccountSessionMcpOptions {
  /** The service, or a factory for it. */
  service: () => AccountSessionService | Promise<AccountSessionService>;
  /**
   * The session behind the server-authenticated MCP principal, from server
   * state only; null refuses. A principal without a session (an OAuth grant,
   * an API key) cannot use these tools. `principal.id`, when set, must be that
   * session's user.
   */
  sessionId: (principal: { id?: string }) => string | null | undefined;
}

/** MCP tools; pass each through `toMcpWorkflowTool`. */
export function createAccountSessionMcpTools(
  options: AccountSessionMcpOptions,
): AccountSessionHostTool[] {
  const mapError = (error: unknown) => {
    const { code, message } = describeAccountSessionError(error);
    return { code, message };
  };
  const tool = (
    name: string,
    description: string,
    effect: AccountSessionHostTool['effect'],
    properties: Record<string, unknown>,
    run: (
      service: AccountSessionService,
      sessionId: string | null,
      input: Record<string, unknown>,
      expected: { expectedUserId?: string },
    ) => Promise<Record<string, unknown>>,
  ): AccountSessionHostTool => ({
    name,
    description,
    effect,
    idempotent: effect === 'read',
    openWorld: false,
    inputSchema: {
      type: 'object',
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
    outputSchema: { type: 'object', additionalProperties: true },
    mapError,
    async handler({ arguments: args, principal }) {
      try {
        // `confirm` belongs to the MCP server's confirmation gate.
        const { confirm: _confirm, ...input } = args ?? {};
        if (Object.keys(input).some((key) => !Object.hasOwn(properties, key))) {
          throw new AccountSessionError('invalid', 'Unknown argument.');
        }
        const sessionId = principal ? options.sessionId(principal) : null;
        return await run(
          await options.service(),
          sessionId ?? null,
          input,
          principal?.id ? { expectedUserId: principal.id } : {},
        );
      } catch (error) {
        throw describeAccountSessionError(error);
      }
    },
  });
  return [
    tool(
      'account_sessions_list',
      'List your own sign-in sessions (browser, command line, devices). Labels are untrusted device text.',
      'read',
      {},
      async (service, sessionId, _input, expected) => ({
        ...(await service.list(sessionId, expected)),
      }),
    ),
    tool(
      'account_sessions_revoke',
      'Sign out one of your own sessions by its handle. Revoking the current one signs this client out.',
      'destructive',
      { handle: { type: 'string' } },
      async (service, sessionId, input, expected) => ({
        ...(await service.revoke(sessionId, input.handle, expected)),
      }),
    ),
  ];
}
