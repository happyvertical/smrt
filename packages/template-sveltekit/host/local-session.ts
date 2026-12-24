import {
  OWNER_LINK_SECRET_ENV,
  type SmrtSvelteKitRuntime,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import {
  MAX_SESSION_COOKIE_MAX_AGE,
  SessionCollection,
} from '@happyvertical/smrt-users';
import type { RequestEvent, RequestHandler } from '@sveltejs/kit';

/**
 * The desktop app's owner session lasts as long as a cookie can, from the
 * latest launch. The person is already signed in to the computer, so the app
 * never asks again or times out while it is open. Elsewhere the runtime's own
 * lifetime applies (`undefined`).
 */
export const localSessionSeconds = (
  env: NodeJS.ProcessEnv = process.env,
): number | undefined =>
  env[OWNER_LINK_SECRET_ENV] ? MAX_SESSION_COOKIE_MAX_AGE : undefined;

/**
 * The owner link, which the desktop app opens at every launch. It leaves a
 * session the owner still has alone, so that session is renewed here.
 */
export function renewingOwnerLink(input: {
  link: RequestHandler;
  runtime: Pick<SmrtSvelteKitRuntime, 'database' | 'sessionCookie'>;
  isOwner(tenantId?: string | null, userId?: string | null): Promise<boolean>;
  seconds?: () => number | undefined;
}): RequestHandler {
  return async (event) => {
    const response = await input.link(event);
    const seconds = (input.seconds ?? localSessionSeconds)();
    const { sessionId, tenantId, user } =
      event.locals as unknown as SessionLocals;
    // Only the link's own secret check answers with its redirect.
    if (!seconds || response.status !== 302 || !sessionId || !user?.id)
      return response;
    try {
      if (!(await input.isOwner(tenantId, user.id))) return response;
      const db = await input.runtime.database();
      const renewed = await withSystemContext(async () =>
        (await SessionCollection.create({ db })).touch(
          sessionId,
          true,
          seconds,
        ),
      );
      if (renewed) setSessionCookie(event, input.runtime, sessionId, seconds);
    } catch {
      // The session is still good for the time it had.
    }
    return response;
  };
}

interface SessionLocals {
  sessionId?: string | null;
  tenantId?: string | null;
  user?: { id?: string } | null;
}

function setSessionCookie(
  event: RequestEvent,
  runtime: Pick<SmrtSvelteKitRuntime, 'sessionCookie'>,
  sessionId: string,
  maxAge: number,
) {
  const { name, path, domain, secure, sameSite } = runtime.sessionCookie;
  event.cookies.set(name, sessionId, {
    path,
    ...(domain ? { domain } : {}),
    httpOnly: true,
    secure: secure ?? event.url.protocol === 'https:',
    sameSite,
    maxAge,
  });
}
