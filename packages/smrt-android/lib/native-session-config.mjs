const PATH = /^\/(?:[a-zA-Z0-9_.~-]+\/)*[a-zA-Z0-9_.~-]*$/;
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])?$/;
const SCOPE = /^[\x21\x23-\x5b\x5d-\x7e]+$/;
const invalid = (field) => new TypeError(`Invalid Android native configuration: ${field}`);

function object(input, keys, field) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some((key) => !keys.includes(key))) throw invalid(field);
  return input;
}

function endpoint(input, field, origin = false) {
  if (typeof input !== 'string' || input.length > 2048) throw invalid(field);
  let url;
  try {
    url = new URL(input);
  } catch {
    throw invalid(field);
  }
  if (!HOST.test(url.hostname) || url.protocol !== 'https:' || url.port ||
      url.username || url.password || url.search || url.hash ||
      !PATH.test(url.pathname) || url.pathname.includes('//') ||
      url.pathname.split('/').some((part) => part === '.' || part === '..') ||
      (origin ? input !== url.origin : url.pathname === '/' || input !== url.href)) {
    throw invalid(field);
  }
  return input;
}

export function parseNativeSessionConfig({ auth, updates }) {
  const config = {};
  if (auth !== undefined) {
    object(auth, ['authorizeUrl', 'tokenUrl', 'redirectUrl', 'clientId', 'scope', 'upload'], 'auth');
    const { clientId, scope } = auth;
    const scopes = typeof scope === 'string' ? scope.split(' ') : [];
    if (typeof clientId !== 'string' || !/^[a-zA-Z0-9._~-]{1,256}$/.test(clientId)) {
      throw invalid('auth.clientId');
    }
    if (scopes.length === 0 || scope.length > 1024 ||
        scopes.some((value) => !SCOPE.test(value))) throw invalid('auth.scope');
    config.auth = {
      authorizeUrl: endpoint(auth.authorizeUrl, 'auth.authorizeUrl'),
      tokenUrl: endpoint(auth.tokenUrl, 'auth.tokenUrl'),
      redirectUrl: endpoint(auth.redirectUrl, 'auth.redirectUrl'),
      clientId,
      scope,
    };
    if (auth.upload !== undefined) {
      const upload = object(auth.upload, ['scope', 'origin'], 'auth.upload');
      if (!scopes.includes(upload.scope) || !SCOPE.test(upload.scope)) throw invalid('auth.upload.scope');
      config.auth.upload = { scope: upload.scope, origin: endpoint(upload.origin, 'auth.upload.origin', true) };
    }
  }
  if (updates !== undefined) {
    object(updates, ['manifestUrl', 'apkPathPrefix'], 'updates');
    const { apkPathPrefix } = updates;
    if (typeof apkPathPrefix !== 'string' || apkPathPrefix === '/' ||
        !apkPathPrefix.endsWith('/') || !PATH.test(apkPathPrefix) ||
        apkPathPrefix.split('/').some((part) => part === '.' || part === '..')) {
      throw invalid('updates.apkPathPrefix');
    }
    config.updates = { manifestUrl: endpoint(updates.manifestUrl, 'updates.manifestUrl'), apkPathPrefix };
  }
  return config;
}

export function parseReleaseApkUrl(url) {
  return endpoint(url, 'APK URL');
}
