/**
 * `<name> auth login | status | logout` — terminal device-code flow against
 * `/api/cli/auth/start` and `/api/cli/auth/token` (shipped by smrt-users).
 *
 * @packageDocumentation
 */

import { spawn, spawnSync } from 'node:child_process';
import {
  type CliConfigContext,
  clearStoredToken,
  getServerUrl,
  getStoredToken,
  loadCliConfig,
  requestJson,
  resolveAgentStatusPath,
  saveAuth,
} from '../config.js';

interface AuthStartResponse {
  deviceCode: string;
  expiresAt: string;
  interval?: number;
  issuer?: string;
  userCode: string;
  verificationUrl: string;
}

interface AuthTokenResponse {
  accessToken?: string;
  expiresIn?: number;
  interval?: number;
  status: 'approved' | 'expired' | 'pending';
  tokenType?: 'Bearer';
}

interface AuthSessionResponse extends Record<string, unknown> {
  authenticated: boolean;
}

export interface AuthCommandsOptions {
  context: CliConfigContext;
  stdout?: NodeJS.WriteStream;
  stderr?: NodeJS.WriteStream;
  /** Skip auto-opening the browser; tests pass true. */
  noOpenDefault?: boolean;
  /** Override the polling sleep (tests pass 0). */
  sleepMs?: (ms: number) => Promise<void>;
  /**
   * Same-server path that introspects an agent credential. Agent tokens are
   * rejected by the session endpoint, so `auth status` falls back to this
   * path (for example `/api/tracker/agent-credentials/self`) when it is set.
   */
  agentStatusPath?: string;
}

export async function runAuthLogin(
  options: AuthCommandsOptions,
  args: string[],
): Promise<void> {
  const stdout = options.stdout ?? process.stdout;
  const sleep =
    options.sleepMs ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const { noOpen, serverUrl } = parseAuthLoginArgs(args, options.noOpenDefault);
  const targetServer = (
    serverUrl ?? (await getServerUrl(options.context))
  ).replace(/\/+$/u, '');

  const start = await requestJson<AuthStartResponse>(
    options.context,
    '/api/cli/auth/start',
    // A bodiless POST has no content type, and the server's CSRF guard rejects
    // it as a cross-site form post (HTTP 403), so send an explicit JSON body.
    {
      body: '{}',
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    },
    { auth: false, serverUrl: targetServer },
  );

  stdout.write(`Open ${start.verificationUrl}\n`);
  stdout.write(`Code: ${start.userCode}\n`);
  if (!noOpen) openVerificationUrl(start.verificationUrl);

  const expiresAt = new Date(start.expiresAt).getTime();
  let interval = start.interval ?? 2;

  const stderr = options.stderr ?? process.stderr;

  while (Date.now() < expiresAt) {
    await sleep(interval * 1000);
    try {
      const token = await requestJson<AuthTokenResponse>(
        options.context,
        '/api/cli/auth/token',
        {
          body: JSON.stringify({ deviceCode: start.deviceCode }),
          method: 'POST',
        },
        { auth: false, serverUrl: targetServer },
      );

      if (token.status === 'approved' && token.accessToken) {
        await saveAuth(
          options.context,
          targetServer,
          token.accessToken,
          start.issuer ?? targetServer,
        );
        stdout.write(`Authenticated to ${targetServer}\n`);
        return;
      }
      if (token.status === 'expired') break;
      interval = token.interval ?? interval;
    } catch (error) {
      if (error instanceof Error) {
        const status = (error as Error & { status?: number }).status;
        // The server signalled the device-code request was terminated.
        if (status === 410 || error.message.includes('HTTP 410')) break;
        // Transient errors (network failure, 5xx, fetch failure): warn
        // and keep polling. A single DNS hiccup mid-way through a 5-min
        // device-code window should not abort the user's login.
        // (#1311 review #2.)
        if (isTransientPollError(error, status)) {
          stderr.write(
            `[smrt-app-cli] auth poll: ${error.message} (retrying in ${interval}s)\n`,
          );
          continue;
        }
      }
      throw error;
    }
  }

  throw new Error('Terminal login request expired.');
}

/**
 * Decide whether an error from the polling endpoint is transient (worth
 * retrying until `expiresAt`) or terminal (re-thrown). The server's own
 * `pending`/`expired` states are JSON responses, not thrown errors — so
 * anything reaching the catch here is either an HTTP-level non-2xx or
 * a fetch-level failure.
 *
 * Prefers the structured `.status` property attached by `requestJson`
 * (since 5xx errors with server-supplied `error` fields don't have the
 * status in the message string), falling back to message-pattern
 * matching for fetch-level failures (`TypeError: fetch failed`,
 * `ECONNRESET`, etc.).
 */
function isTransientPollError(error: Error, status?: number): boolean {
  // 5xx → transient. 4xx other than 410 → terminal (malformed request).
  if (status !== undefined) {
    if (status >= 500 && status < 600) return true;
    if (status >= 400 && status < 500) return false;
  }
  const msg = error.message;
  if (/^HTTP 4(?!10)\d\d/.test(msg)) return false;
  if (/^HTTP 5\d\d/.test(msg)) return true;
  if (/fetch failed/i.test(msg)) return true;
  if (/ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/i.test(msg)) return true;
  return false;
}

export async function runAuthStatus(
  options: AuthCommandsOptions,
): Promise<void> {
  const stdout = options.stdout ?? process.stdout;
  const config = await loadCliConfig(options.context);
  const serverUrl = await getServerUrl(options.context, config);
  const token = await getStoredToken(options.context, config);
  if (!token) {
    stdout.write(
      `${JSON.stringify({ authenticated: false, serverUrl }, null, 2)}\n`,
    );
    return;
  }

  try {
    const session = await requestJson<AuthSessionResponse>(
      options.context,
      '/api/cli/auth/session',
      { method: 'GET' },
    );
    stdout.write(`${JSON.stringify({ ...session, serverUrl }, null, 2)}\n`);
  } catch (error) {
    if (options.agentStatusPath) {
      const agent = await requestAgentStatus(options, options.agentStatusPath);
      if (agent) {
        stdout.write(
          `${JSON.stringify({ authenticated: true, kind: 'agent-credential', ...agent, serverUrl }, null, 2)}\n`,
        );
        return;
      }
    }
    stdout.write(
      `${JSON.stringify(
        {
          authenticated: false,
          serverUrl,
          error: error instanceof Error ? error.message : String(error),
        },
        null,
        2,
      )}\n`,
    );
  }
}

async function requestAgentStatus(
  options: AuthCommandsOptions,
  path: string,
): Promise<Record<string, unknown> | undefined> {
  try {
    const body = await requestJson<Record<string, unknown>>(
      options.context,
      resolveAgentStatusPath(path),
      { method: 'GET' },
    );
    return body && typeof body === 'object' && !Array.isArray(body)
      ? body
      : undefined;
  } catch {
    // Not an agent credential (or the path is absent): report the original
    // session error instead.
    return undefined;
  }
}

export async function runAuthLogout(
  options: AuthCommandsOptions,
): Promise<void> {
  const stdout = options.stdout ?? process.stdout;
  try {
    await requestJson(options.context, '/api/cli/auth/session', {
      method: 'DELETE',
    });
  } catch {
    // Best effort — local logout still proceeds.
  }
  await clearStoredToken(options.context);
  stdout.write(`${JSON.stringify({ authenticated: false }, null, 2)}\n`);
}

/**
 * `auth sessions [list]` and `auth sessions revoke <handle>`: the signed-in
 * person's own sessions, from `/api/cli/auth/sessions` (smrt-users
 * `createAccountSessionHandlers`).
 */
export async function runAuthSessions(
  options: AuthCommandsOptions,
  args: string[],
): Promise<void> {
  const stdout = options.stdout ?? process.stdout;
  const [verb = 'list', handle, ...extra] = args;
  const path = '/api/cli/auth/sessions';
  let result: Record<string, unknown>;
  if (verb === 'list' && handle === undefined) {
    result = await requestJson(
      options.context,
      path,
      { method: 'GET' },
      { requireAuth: true },
    );
  } else if (
    verb === 'revoke' &&
    extra.length === 0 &&
    // Only a handle goes into a URL, never a session id or token.
    /^sh_[0-9a-f]{32}$/.test(handle ?? '')
  ) {
    result = await requestJson(
      options.context,
      `${path}/${handle}`,
      { method: 'DELETE' },
      { requireAuth: true },
    );
    if (result.current === true) await clearStoredToken(options.context);
  } else {
    throw new Error('Usage: auth sessions [list] | revoke <handle>');
  }
  stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

/* ── argv ─────────────────────────────────────────────────────────────── */

function parseAuthLoginArgs(
  args: string[],
  noOpenDefault = false,
): { noOpen: boolean; serverUrl?: string } {
  const result: { noOpen: boolean; serverUrl?: string } = {
    noOpen: noOpenDefault,
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--no-open') {
      result.noOpen = true;
    } else if (arg === '--server') {
      result.serverUrl = args[i + 1];
      i += 1;
    } else if (arg?.startsWith('--server=')) {
      result.serverUrl = arg.slice('--server='.length);
    } else {
      throw new Error(`Unknown auth login option: ${arg}`);
    }
  }
  return result;
}

function commandExists(cmd: string): boolean {
  if (process.platform === 'win32') return true;
  return (
    spawnSync('sh', ['-lc', `command -v ${cmd}`], { stdio: 'ignore' })
      .status === 0
  );
}

function openVerificationUrl(url: string): void {
  const candidates: Array<{ args: string[]; command: string }> =
    process.platform === 'darwin'
      ? [{ args: [url], command: 'open' }]
      : process.platform === 'win32'
        ? // `explorer.exe <url>` interprets `?` as a wildcard and silently
          // drops everything after it — every device-code URL has query
          // params (`?userCode=...`), so the browser never opened on
          // Windows. `cmd.exe /c start "" "<url>"` is the conventional
          // shell-out: the empty `""` is the window title (required
          // because `start` would otherwise consume the URL as the
          // title), and the quoted URL preserves `?`. (#1311 review #5.)
          [{ args: ['/c', 'start', '', url], command: 'cmd.exe' }]
        : [
            { args: [url], command: 'xdg-open' },
            { args: ['open', url], command: 'gio' },
          ];
  const opener = candidates.find((c) => commandExists(c.command));
  if (!opener) return;
  const child = spawn(opener.command, opener.args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.on('error', () => undefined);
  child.unref();
}
