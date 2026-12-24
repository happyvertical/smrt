/**
 * `@happyvertical/smrt-desktop/remote`: reach the LAN listener from outside
 * the local network through a relay that cannot read what it carries
 * (smrt#6446). Node only; off until the app turns it on.
 */
export { RELAYED_CLIENT_ADDRESS } from '../lan/gate.js';
export {
  type RelayRegistrationKey,
  relayRegistrationKey,
  remoteDesktopId,
} from './key.js';
export {
  createRemoteAccess,
  type RemoteAccess,
  type RemoteAccessOptions,
  type RemoteAccessStatus,
  type RemoteRefusal,
} from './remote-access.js';
