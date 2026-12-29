/**
 * `@happyvertical/smrt-desktop/lan`: serve allowlisted routes of a desktop
 * app to clients on the local network over TLS, with a key that connection
 * tickets pin (smrt#6326), and pair the phones allowed to use them (smrt#4670).
 * Node only; opt in from the sidecar entry, normally with `createPhoneAccess`.
 */
export { createLanCertificate, LAN_CERTIFICATE_NAME } from './certificate.js';
export {
  LAN_DEVICES_FILENAME,
  LanDevicesError,
  type PairedBy,
  type PairedDevice,
} from './devices.js';
export {
  isTailnetAddress,
  lanEndpoints,
  parseTailnetHost,
  tailnetEndpoints,
} from './endpoints.js';
export {
  LAN_PAIRING_PATH,
  type LanPairingResponse,
  pairedDeviceOf,
  RELAYED_CLIENT_ADDRESS,
} from './gate.js';
export {
  LAN_IDENTITY_FILENAME,
  type LanIdentity,
  LanIdentityError,
  type LoadLanIdentityOptions,
  loadLanIdentity,
} from './identity.js';
export { PHONE_NOT_PAIRED, PHONE_PAIRING_HEADER } from './page-response.js';
export {
  LAN_PAIRING_SCOPE,
  type PairingErrorCode,
  type PairingTicket,
} from './pairing.js';
export {
  type CreatePairingTicketOptions,
  createPhoneAccess,
  type PhoneAccess,
  PhoneAccessError,
  type PhoneAccessErrorCode,
  type PhoneAccessListener,
  type PhoneAccessOptions,
  type PhoneAccessRelay,
  type PhoneAccessRelayStatus,
  type PhoneAccessSettings,
  type PhoneAccessStatus,
} from './phone-access.js';
export {
  DEFAULT_LAN_PATHS,
  type LanRequestHandler,
  type LanServer,
  type StartLanServerOptions,
  servedPath,
  startLanServer,
} from './server.js';
