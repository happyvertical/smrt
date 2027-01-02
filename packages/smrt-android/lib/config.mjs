import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseNativeSessionConfig } from './native-session-config.mjs';
import { parseUploadConfig } from './upload-config.mjs';

export const CONFIG_FILE = 'smrt-android.json';

const APPLICATION_ID = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const LOCAL_KEYS = ['adapters', 'location', 'computer', 'pairedApi', 'serverApi', 'media', 'files', 'share', 'auth', 'updates', 'uploads'];
const KEYS = new Set(['version', 'app', 'applicationId', 'icon', 'iconBackground', 'cloud', 'client', 'clientOrigin', ...LOCAL_KEYS]);

export class ConfigError extends Error {}

function check(condition, message) {
  if (!condition) throw new ConfigError(`${CONFIG_FILE}: ${message}`);
}

function mobileRoutes(routes) {
  return Array.isArray(routes) && routes.length > 0 && routes.length <= 64 &&
    new Set(routes).size === routes.length &&
    routes.every((path) => typeof path === 'string' && path.length <= 512 &&
      /^\/api\/mobile(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)+$/.test(path) && path !== '/api/mobile/pair');
}

function parseServerApi(value) {
  const keys = ['product', 'apiVersion', 'requiredCapabilities', 'routes'];
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every((key) => keys.includes(key)), 'invalid serverApi configuration');
  const { product, apiVersion, requiredCapabilities = [], routes } = value;
  // These identifiers also appear in the public HTTPS discovery document.
  const identifier = (name) => typeof name === 'string' && /^[!-~]{1,256}$/.test(name);
  check(identifier(product) && Number.isSafeInteger(apiVersion) && apiVersion > 0,
    'serverApi requires a product and a positive integer apiVersion');
  check(Array.isArray(requiredCapabilities) && requiredCapabilities.length <= 64 &&
    new Set(requiredCapabilities).size === requiredCapabilities.length &&
    requiredCapabilities.every(identifier), 'invalid serverApi.requiredCapabilities');
  check(mobileRoutes(routes) && !routes.includes('/api/mobile/connection'),
    'serverApi.routes must contain 1–64 distinct exact mobile API paths, excluding pair and connection');
  return Object.freeze({
    product, apiVersion,
    requiredCapabilities: Object.freeze([...requiredCapabilities]),
    routes: Object.freeze([...routes]),
  });
}

// Require a canonical HTTPS URL before writing Java properties, BuildConfig
// constants and an App Link. Never turn a normalized lookalike into a callback.
function cloudEndpoint(input, field) {
  const originOnly = field === 'clientOrigin';
  const message = originOnly ? 'clientOrigin must be a canonical HTTPS origin without a path' :
    `cloud.${field} must be a fixed HTTPS URL with an explicit path`;
  check(typeof input === 'string' && input.length <= 2048 && URL.canParse(input), message);
  const url = new URL(input);
  check(
    url.protocol === 'https:' && url.port !== '0' &&
      url.hostname.length <= 253 &&
      url.hostname.split('.').every((label) => HOST_LABEL.test(label)) &&
      /^\/(?:[A-Za-z0-9_.~-]+\/)*[A-Za-z0-9_.~-]*$/.test(url.pathname) &&
      input === (originOnly ? url.origin : url.origin + url.pathname),
    message,
  );
  return url;
}

function parseCloud(cloud) {
  const keys = ['home', 'signIn', 'authorization', 'callback', 'emailSignIn', 'lifetimeSeconds'];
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
  const endpoints = [home, signIn, callback, authorization];
  if (cloud.emailSignIn !== undefined) {
    const email = cloudEndpoint(cloud.emailSignIn, 'emailSignIn');
    check(email.origin === home.origin, 'cloud.emailSignIn must share the cloud origin');
    endpoints.push(email);
  }
  check(
    new Set(endpoints.map((url) => url.href.replace(/\/$/, ''))).size === endpoints.length,
    'cloud endpoints must be distinct',
  );
  const { lifetimeSeconds = 300 } = cloud;
  check(
    Number.isInteger(lifetimeSeconds) && lifetimeSeconds >= 1 && lifetimeSeconds <= 900,
    'cloud.lifetimeSeconds must be an integer between 1 and 900',
  );
  return Object.freeze({ ...cloud, lifetimeSeconds });
}

// Android App Links match host and path independently of the HTTPS port.
// Keep both receivers unambiguous even if a provider normalizes trailing slashes.
function checkClientEndpoints({ cloud, clientOrigin }, { auth, updates }) {
  const reserved = 'appassets.androidplatform.net';
  for (const endpoint of [
    clientOrigin, cloud?.home, cloud?.authorization, auth?.authorizeUrl, auth?.redirectUrl,
    auth?.tokenUrl, auth?.upload?.origin, updates?.manifestUrl,
  ]) {
    if (endpoint) check(new URL(endpoint).hostname !== reserved, 'packaged client origin is reserved');
  }
  if (!cloud || !auth) return;
  const route = (endpoint) => {
    const { hostname, pathname } = new URL(endpoint);
    return hostname + pathname.replace(/\/$/, '');
  };
  const returns = [cloud.callback, cloud.emailSignIn].filter(Boolean).map(route);
  check(
    ![cloud.home, cloud.signIn, cloud.authorization, cloud.callback, cloud.emailSignIn].filter(Boolean).some(
      (url) => route(url) === route(auth.redirectUrl),
    ) && ![auth.authorizeUrl, auth.tokenUrl].some((url) => returns.includes(route(url))),
    'cloud and native callback routes must be distinct',
  );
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
  if (value.client !== undefined) {
    check(
      typeof value.client === 'string' && value.client.trim() !== '' &&
        !/^[a-z][a-z0-9+.-]*:/i.test(value.client) && !value.client.includes('\0'),
      'client must be a local path to the built static site',
    );
    product.clientDir = resolve(directory, value.client);
  }
  if (value.clientOrigin !== undefined) {
    check(product.clientDir && value.cloud === undefined, 'clientOrigin requires a client without cloud');
    product.clientOrigin = cloudEndpoint(value.clientOrigin, 'clientOrigin').origin;
  }
  if (value.cloud !== undefined) {
    product.cloud = parseCloud(value.cloud);
    if (!product.clientDir) {
      check(
        !LOCAL_KEYS.some((key) => Object.hasOwn(value, key)),
        'cloud cannot be combined with local capabilities without a packaged client',
      );
      return Object.freeze(product);
    }
  }
  for (const capability of ['location', 'computer', 'media', 'files', 'share'])
    check(
      value[capability] === undefined || typeof value[capability] === 'boolean',
      `${capability} must be true or false`,
    );
  if (value.pairedApi !== undefined) {
    const routes = value.pairedApi?.routes;
    check(product.clientDir, 'pairedApi requires a packaged client');
    check(
      mobileRoutes(routes) && Object.keys(value.pairedApi).length === 1,
      'pairedApi.routes must contain 1–64 distinct exact /api/mobile/ paths, excluding /api/mobile/pair',
    );
    product.pairedApi = Object.freeze({ routes: Object.freeze([...routes]) });
  }
  if (value.serverApi !== undefined) {
    check(product.clientDir, 'serverApi requires a packaged client');
    product.serverApi = parseServerApi(value.serverApi);
  }
  if (value.adapters !== undefined) {
    check(
      Array.isArray(value.adapters) &&
        value.adapters.every((name) => ['barcode', 'speech', 'nano'].includes(name)) &&
        new Set(value.adapters).size === value.adapters.length,
      'adapters must be a list of distinct names from barcode, speech and nano',
    );
  }
  const session = parseNativeSessionConfig(value);
  if (product.clientDir) checkClientEndpoints(product, session);
  const uploads = parseUploadConfig(value.uploads, session.auth?.upload);
  check(!uploads || value.media === true || value.files === true, 'uploads require media or files');
  return Object.freeze({
    ...product,
    ...(value.adapters ? { adapters: Object.freeze([...value.adapters]) } : {}),
    location: value.location === true,
    media: value.media === true,
    files: value.files === true,
    share: value.share === true,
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
