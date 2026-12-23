/**
 * REST handlers for a person's own sign-in sessions (#6027).
 *
 * ```ts
 * const sessions = createAccountSessionHandlers({ db });
 * // routes/api/cli/auth/sessions/+server.ts          → export const GET = sessions.list;
 * // routes/api/cli/auth/sessions/[handle]/+server.ts → export const DELETE = sessions.revoke;
 * ```
 *
 * Those are the paths `smrt-app-cli` `auth sessions` calls. The caller is the
 * `Authorization: Bearer` session when one is sent, else `locals.sessionId`
 * from `createSessionHandler`. `DELETE` is the only write, so a cross-site
 * page cannot send it without a CORS preflight; do not allow one.
 */

import '../__smrt-register__.js';

import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import {
  AccountSessionError,
  AccountSessionService,
  describeAccountSessionError,
} from '../services/AccountSessionService.js';

/** The parts of a SvelteKit `RequestEvent` these handlers use. */
export type AccountSessionRequestEvent = {
  locals?: object;
  params?: Partial<Record<string, string>>;
  request: Request;
};

const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'cache-control': 'private, no-store' },
  });

async function callerSessionId(
  sessions: AccountSessionService,
  event: AccountSessionRequestEvent,
): Promise<string | null> {
  const authorization = event.request.headers.get('authorization');
  // A bearer request is only ever its bearer: no fallback to a cookie.
  if (authorization && /^Bearer\b/i.test(authorization)) {
    const token = /^Bearer\s+(\S+)\s*$/i.exec(authorization)?.[1];
    return token ? sessions.sessionIdForToken(token) : null;
  }
  const local = (event.locals as { sessionId?: unknown } | undefined)
    ?.sessionId;
  return typeof local === 'string' && local ? local : null;
}

export function createAccountSessionHandlers(options: SmrtClassOptions) {
  let service: Promise<AccountSessionService> | undefined;
  const load = () => {
    service ??= AccountSessionService.create(options).catch((error) => {
      service = undefined;
      throw error;
    });
    return service;
  };
  const handle =
    (
      method: string,
      run: (
        service: AccountSessionService,
        event: AccountSessionRequestEvent,
      ) => Promise<unknown>,
    ) =>
    async (event: AccountSessionRequestEvent): Promise<Response> => {
      try {
        // Mounting this on another verb must not turn it into a write.
        if (event.request.method !== method) {
          throw new AccountSessionError('not_found', 'Not found.');
        }
        return reply(await run(await load(), event));
      } catch (error) {
        const failure = describeAccountSessionError(error);
        return reply(
          { error: failure.message, code: failure.code },
          failure.status,
        );
      }
    };
  return {
    list: handle('GET', async (sessions, event) =>
      sessions.list(await callerSessionId(sessions, event)),
    ),
    revoke: handle('DELETE', async (sessions, event) =>
      sessions.revoke(
        await callerSessionId(sessions, event),
        event.params?.handle,
      ),
    ),
  };
}
