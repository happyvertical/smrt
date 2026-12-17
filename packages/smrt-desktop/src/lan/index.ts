/**
 * `@happyvertical/smrt-desktop/lan`: serve allowlisted routes of a desktop
 * app to clients on the local network over TLS, with a key that connection
 * tickets pin (smrt#6326). Node only; opt in from the sidecar entry.
 */
export { createLanCertificate, LAN_CERTIFICATE_NAME } from './certificate.js';
export { lanEndpoints } from './endpoints.js';
export {
  LAN_IDENTITY_FILENAME,
  type LanIdentity,
  LanIdentityError,
  type LoadLanIdentityOptions,
  loadLanIdentity,
} from './identity.js';
export {
  DEFAULT_LAN_PATHS,
  type LanRequestHandler,
  type LanServer,
  type StartLanServerOptions,
  servedPath,
  startLanServer,
} from './server.js';
