import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseNativeSessionConfig } from './native-session-config.mjs';
import { parseUploadConfig } from './upload-config.mjs';

export const CONFIG_FILE = 'smrt-android.json';

const APPLICATION_ID = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const LOCAL_KEYS = ['location', 'computer', 'media', 'files', 'auth', 'updates', 'uploads'];
const KEYS = new Set(['version', 'app', 'applicationId', 'icon', 'iconBackground', 'cloud', ...LOCAL_KEYS]);

export class ConfigError extends Error {}

function check(condition, message) {
  if (!condition) throw new ConfigError(`${CONFIG_FILE}: ${message}`);
}

// Require a canonical HTTPS URL before writing Java properties, BuildConfig
// constants and an App Link. Never turn a normalized lookalike into a callback.
function cloudEndpoint(input, field) {
  const message = `cloud.${field} must be a fixed HTTPS URL with an explicit path`;
  check(typeof input === 'string' && input.length <= 2048 && URL.canParse(input), message);
  const url = new URL(input);
  check(
    url.protocol === 'https:' && url.port !== '0' &&
      url.hostname.length <= 253 &&
      url.hostname.split('.').every((label) => HOST_LABEL.test(label)) &&
      /^\/(?:[A-Za-z0-9_.~-]+\/)*[A-Za-z0-9_.~-]*$/.test(url.pathname) &&
      input === url.origin + url.pathname,
    message,
  );
  return url;
}

function parseCloud(value) {
  check(
    !LOCAL_KEYS.some((key) => Object.hasOwn(value, key)),
    'cloud cannot be combined with local capabilities or computer mode',
  );
  const cloud = value.cloud;
  const keys = ['home', 'signIn', 'authorization', 'callback', 'lifetimeSeconds'];
  check(
    cloud && typeof cloud === 'object' && !Array.isArray(cloud) &&
      Object.keys(cloud).every((key) => keys.includes(key)),
    'invalid cloud configuration',
  );
  const home = cloudEndpoint(cloud.home, 'home');
  const signIn = cloudEndpoint(cloud.signIn, 'signIn');
  const callback = cloudEndpoint(cloud.callback, 'callback');
  const authorization = cloudEndpoint(cloud.authorization, 'authorization');
  check(
    home.origin === signIn.origin && home.origin === callback.origin,
    'cloud home, signIn and callback must share an origin',
  );
  check(
    new Set([home, signIn, callback, authorization].map((url) => url.href.replace(/\/$/, ''))).size === 4,
    'cloud endpoints must be distinct',
  );
  const { lifetimeSeconds = 300 } = cloud;
  check(
    Number.isInteger(lifetimeSeconds) && lifetimeSeconds >= 1 && lifetimeSeconds <= 900,
    'cloud.lifetimeSeconds must be an integer between 1 and 900',
  );
  return Object.freeze({ ...cloud, lifetimeSeconds });
}

/** Validate the parsed file; paths resolve against `directory`. */
export function parseConfig(value, directory) {
  check(
    value !== null && typeof value === 'object' && !Array.isArray(value),
    'must be an object',
  );
  for (const key of Object.keys(value))
    check(KEYS.has(key), `unknown key ${JSON.stringify(key)}`);
  check(value.version === 1, 'version must be 1');
  check(
    typeof value.app === 'string' && value.app !== '',
    'app must be the path of the app to package',
  );
  check(
    typeof value.applicationId === 'string' &&
      APPLICATION_ID.test(value.applicationId),
    'applicationId must be a lower-case reverse-DNS name',
  );
  check(
    typeof value.icon === 'string' && value.icon.endsWith('.png'),
    'icon must be the path of a .png file',
  );
  check(
    typeof value.iconBackground === 'string' &&
      COLOR.test(value.iconBackground),
    'iconBackground must be a #rrggbb colour',
  );
  const product = {
    applicationId: value.applicationId,
    appDir: resolve(directory, value.app),
    icon: resolve(directory, value.icon),
    iconBackground: value.iconBackground,
  };
  if (value.cloud !== undefined)
    return Object.freeze({ ...product, cloud: parseCloud(value) });
  for (const capability of ['location', 'computer', 'media', 'files'])
    check(
      value[capability] === undefined || typeof value[capability] === 'boolean',
      `${capability} must be true or false`,
    );
  const session = parseNativeSessionConfig(value);
  const uploads = parseUploadConfig(value.uploads, session.auth?.upload);
  check(!uploads || value.media === true || value.files === true, 'uploads require media or files');
  return Object.freeze({
    ...product,
    location: value.location === true,
    media: value.media === true,
    files: value.files === true,
    computer: value.computer === true,
    ...session,
    ...(uploads ? { uploads } : {}),
  });
}

export async function readConfig(directory) {
  const path = resolve(directory, CONFIG_FILE);
  let value;
  try {
    value = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    throw new ConfigError(`${CONFIG_FILE}: cannot be read (${error.message})`);
  }
  return parseConfig(value, dirname(path));
}

/** Android's increasing integer version, derived from `major.minor.patch`. */
export function versionCode(version) {
  const match = VERSION.exec(version);
  if (!match) throw new ConfigError(`version ${version} is not x.y.z`);
  const [major, minor, patch] = match.slice(1).map(Number);
  if (major > 2000 || minor > 999 || patch > 999)
    throw new ConfigError(`version ${version} does not fit an Android version code`);
  return Math.max(1, major * 1_000_000 + minor * 1000 + patch);
}
