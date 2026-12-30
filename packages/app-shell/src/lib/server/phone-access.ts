// Phone access of the app shell (#6447). The service, the routes' answers and
// the MCP tools are in `@happyvertical/smrt-cli/local-services`.
import {
  bindPhoneAccess,
  createPhoneAccessService as createService,
  localPlace,
  type PhoneAccessService,
  type PhoneAccessServiceOptions,
  registerPhoneAccessPermissions,
} from '@happyvertical/smrt-cli/local-services';
import {
  dataRoot,
  isLocalInstallationOwner,
  requireLocalProfile,
} from './host.ts';
import { createPhoneSessions, isPhoneRequest } from './phone-sessions.ts';

export {
  allowsPhoneAccessMcp,
  DEFAULT_PHONE_PORT,
  GET_PHONE_ACCESS_TOOL,
  isPhoneAccessTool,
  PHONE_ACCESS_FILENAME,
  PHONE_ACCESS_PERMISSION,
  type PhoneAccessChanges,
  type PhoneAccessProblem,
  PhoneAccessRefusal,
  type PhoneAccessRefusalCode,
  type PhoneAccessService,
  type PhoneAccessServiceOptions,
  type PhoneAccessState,
  parsePhoneAccessChanges,
  phoneAccessMcpTools,
  RETRY_PHONE_ACCESS_TOOL,
  REVOKE_PHONE_TOOL,
  relayFromEnv,
  relayGrantedTo,
  SET_PHONE_ACCESS_TOOL,
} from '@happyvertical/smrt-cli/local-services';

registerPhoneAccessPermissions();

/** Phone access of this shell: who owns the installation is asked of it. */
export const createPhoneAccessService = (
  options: PhoneAccessServiceOptions,
): PhoneAccessService =>
  createService({ isOwner: isLocalInstallationOwner, ...options });

/**
 * What a paired phone may open besides `/api/mobile/`; anything else is a 404
 * before the app runs. Left out: setup, settings, AI accounts, access, backup,
 * phone access, import and templates, and what starts this computer's model.
 */
export const PHONE_PAGES: readonly string[] = [
  '/_app/immutable/',
  '/_app/version.json',
  '/_app/env.js',
  '/favicon.svg',
  '/',
  '/m/',
  '/attention',
  '/approvals',
  '/changes',
  '/history',
  '/reports',
  '/reports/',
  '/actions',
  '/actions/',
  '/help',
  '/help/',
  '/api/events',
  '/api/shell/describe',
  '/api/shell/records/',
  '/api/shell/reports/',
  '/api/shell/package-operations',
  '/api/shell/package-operations/',
  '/api/shell/attention',
  '/api/shell/limit-notices',
  '/api/shell/approvals',
  '/api/shell/approvals/',
  '/api/shell/changes',
  '/api/shell/changes/',
  '/api/shell/history',
  '/api/shell/undo',
  '/api/shell/undo-to',
  '/api/shell/sales',
  '/api/shell/sales/',
  '/api/shell/invoice-drafts/',
  '/api/shell/help/context',
  '/api/assistant/status',
  '/api/assistant/turn',
  '/api/assistant/threads',
  '/api/assistant/threads/',
];

/** What a page on a phone may link to; null on this computer. */
export const phonePagesFor = async (event: {
  platform?: unknown;
}): Promise<readonly string[] | null> =>
  (await isPhoneRequest(event)) ? PHONE_PAGES : null;

export const {
  open: phoneAccess,
  serve: servePhones,
  stop: stopPhoneAccess,
  set: setPhoneAccess,
  respond: phoneAccessResponse,
  runTool: runPhoneAccessTool,
} = bindPhoneAccess({
  /** Local profile only: a 404 in the hosted app. */
  admit: () => requireLocalProfile('phone access'),
  dataRoot,
  sessions: () => createPhoneSessions(),
  isOwner: isLocalInstallationOwner,
  pages: async () => PHONE_PAGES,
  // Loaded here: the runtime registers every object, and the tool catalog,
  // which may come first, reaches this module.
  place: async () => localPlace((await import('./smrt.ts')).runtime),
});
