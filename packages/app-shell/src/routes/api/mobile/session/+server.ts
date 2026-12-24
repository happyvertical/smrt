/**
 * The mobile contract's session, for a paired phone only (#6447); a 404 for
 * everyone else. The phone listener has already checked the phone and put its
 * session in `Authorization`.
 *
 *   GET     who the phone acts as: { user, activeTenant, tenants }
 *   DELETE  end the session. The phone stays paired until the owner revokes it
 *           in Settings, and gets a new session with its next request.
 */
import { phoneRoute } from '#lib/server/phone-sessions.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
  phoneRoute(event, (mobile) => mobile.session.GET);

export const DELETE: RequestHandler = (event) =>
  phoneRoute(event, (mobile) => mobile.session.DELETE);
