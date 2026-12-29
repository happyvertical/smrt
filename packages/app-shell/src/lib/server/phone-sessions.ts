// The sessions paired phones act with (#6447), over the shell database. The
// sessions themselves are in `@happyvertical/smrt-cli/local-services`.
import {
  createPhoneRoute,
  createPhoneSessions as createSessions,
  isPhoneRequest,
  isPhoneSessionCookie,
  type PhoneSessions,
  presentPhoneSession,
  refusePhoneSession,
} from '@happyvertical/smrt-cli/local-services';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { Handle } from '@sveltejs/kit/hooks';
import { getShellDb, isLocalInstallationOwner } from './host.ts';

export type { PhoneSessions } from '@happyvertical/smrt-cli/local-services';

/** Sessions of the paired phones of the shell database. */
export const createPhoneSessions = (
  database: () => Promise<DatabaseInterface> = getShellDb,
): PhoneSessions => createSessions(database, isLocalInstallationOwner);

export { isPhoneRequest };

/** Runs right after the runtime's session step, before any route. */
export const refusePhoneSessionCookie: Handle = async ({ event, resolve }) =>
  (await isPhoneSessionCookie(event)) ? refusePhoneSession() : resolve(event);

/** The runtime's own steps, with a paired phone signed in as its session. */
export const withPhoneSession =
  (handle: Handle, cookieName: () => string): Handle =>
  async ({ event, resolve }) => {
    const signedIn = await presentPhoneSession(event, cookieName());
    return handle({
      event,
      resolve: (next, options) => {
        signedIn();
        return resolve(next, options);
      },
    });
  };

/** One route of the mobile contract, for a paired phone only. */
export const phoneRoute = createPhoneRoute(() => getShellDb());
