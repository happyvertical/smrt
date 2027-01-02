const methods = ['createUrl', 'statusUrl', 'signPartsUrl', 'commitUrl', 'abortUrl'];
const statusKinds = ['uploading', 'verifying', 'complete', 'failed'];
const uploadId = '{uploadId}';
const scopeToken = /^[\x21\x23-\x5b\x5d-\x7e]{1,128}$/u;
const object = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function check(valid, message) {
  if (!valid) throw new TypeError(`uploads.${message}`);
}

function endpoint(value, name) {
  check(
    typeof value === 'string' && value.length <= 2048 &&
      /^https:\/\/[!-~]+$/iu.test(value),
    `${name} must be a URL`,
  );
  const template = name !== 'createUrl';
  check(
    template === value.includes(uploadId),
    `${name} has an invalid upload ID placeholder`,
  );
  let url;
  try {
    url = new URL(value.replaceAll(uploadId, 'smrt-probe'));
  } catch {
    check(false, `${name} must be an absolute HTTPS URL`);
  }
  check(
    url.protocol === 'https:' && url.hostname && !url.username &&
      !url.password && !url.hash && !value.includes('\\') &&
      !value.slice(8).split(/[/?#]/u, 1)[0].includes('@'),
    `${name} must be HTTPS without credentials or a fragment`,
  );
  if (template) {
    const other = new URL(value.replaceAll(uploadId, 'smrt-other'));
    check(other.origin === url.origin, `${name} must have a fixed origin`);
  }
  return url.origin;
}

/** Build-time opt-in for one application's native upload service. */
export function parseUploadConfig(value, grant) {
  if (value === undefined) return undefined;
  check(object(value), 'configuration must be an object');
  for (const key of Object.keys(value)) {
    check(
      [...methods, 'scope', 'statuses', 'createFields'].includes(key),
      `configuration has an unknown field ${key}`,
    );
  }
  check(typeof value.scope === 'string' && scopeToken.test(value.scope), 'scope must be one OAuth scope');
  const origin = endpoint(value.createUrl, 'createUrl');
  const protocol = { scope: value.scope, createUrl: value.createUrl };
  for (const name of methods.slice(1)) {
    if (name === 'abortUrl' && value[name] === undefined) continue;
    check(endpoint(value[name], name) === origin, `${name} must share the createUrl origin`);
    protocol[name] = value[name];
  }
  check(grant?.scope === value.scope && grant?.origin === origin, 'scope and origin must match auth.upload');

  if (value.statuses !== undefined) {
    check(object(value.statuses), 'statuses must be an object');
    for (const [kind, words] of Object.entries(value.statuses)) {
      check(
        statusKinds.includes(kind) && Array.isArray(words) && words.length > 0 &&
          words.length <= 20 && words.every((word) =>
            typeof word === 'string' && word.length > 0 && word.length <= 64),
        'statuses must map known categories to nonempty arrays of status words',
      );
    }
    protocol.statuses = value.statuses;
  }
  if (value.createFields !== undefined) {
    check(
      object(value.createFields) &&
        Object.values(value.createFields).every((field) =>
          typeof field === 'string' || typeof field === 'boolean' || Number.isFinite(field)),
      'createFields must contain only strings, numbers, and booleans',
    );
    protocol.createFields = value.createFields;
  }
  check(Buffer.byteLength(JSON.stringify(protocol)) <= 24 * 1024, 'configuration is too large');
  return Object.freeze(protocol);
}
