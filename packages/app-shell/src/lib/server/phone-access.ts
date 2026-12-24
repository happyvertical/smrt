// Phone access of the app shell (#6447). The service, the routes' answers and
// the MCP tools are shared with the cookbook host: `@happyvertical/smrt-cli/local-services`.
import {
  bindPhoneAccess,
  registerPhoneAccessPermissions,
} from '@happyvertical/smrt-cli/local-services';
import { dataRoot, requireLocalProfile } from './host.ts';
import { createPhoneSessions } from './phone-sessions.ts';

export {
  allowsPhoneAccessMcp,
  createPhoneAccessService,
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
});
