// The sessions paired phones act with (#6447), over the shell database. Shared
// with the cookbook host: `@happyvertical/smrt-cli/local-services`.
import {
  createPhoneRoute,
  createPhoneSessions as createSessions,
  isPhoneSessionCookie,
  type PhoneSessions,
  refusePhoneSession,
} from '@happyvertical/smrt-cli/local-services';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { Handle } from '@sveltejs/kit/hooks';
import { getShellDb } from './host.ts';

export type { PhoneSessions } from '@happyvertical/smrt-cli/local-services';

/** Sessions of the paired phones of the shell database. */
export const createPhoneSessions = (
  database: () => Promise<DatabaseInterface> = getShellDb,
): PhoneSessions => createSessions(database);

/** Runs right after the runtime's session step, before any route. */
export const refusePhoneSessionCookie: Handle = ({ event, resolve }) =>
  isPhoneSessionCookie(event.locals) ? refusePhoneSession() : resolve(event);

/** One route of the mobile contract, for a paired phone only. */
export const phoneRoute = createPhoneRoute(getShellDb);
