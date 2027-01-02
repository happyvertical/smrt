import { randomBytes } from 'node:crypto';
import { readFileSync, realpathSync, writeSync } from 'node:fs';
import { get, Server } from 'node:http';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const host = '127.0.0.1';
const portable = /^[A-Za-z0-9_@-][A-Za-z0-9_.@-]*(?:\/[A-Za-z0-9_@-][A-Za-z0-9_.@-]*)*$/u;
const route = /^\/[A-Za-z0-9_~-][A-Za-z0-9_.~-]*(?:\/[A-Za-z0-9_~-][A-Za-z0-9_.~-]*)*$/u;

/** Accept one built SvelteKit app from the immutable native bundle. */
export function readManifest(text) {
  const data = JSON.parse(text);
  const { version, executable, workingDirectory, args, dataDirectory, healthRoute, ownerClaimRoute, env = {} } = data;
  if (
    version !== 1 || typeof executable !== 'string' || !portable.test(executable) ||
    executable.includes('/') || workingDirectory !== 'app' ||
    !Array.isArray(args) || args.length !== 1 || typeof args[0] !== 'string' ||
    !portable.test(args[0]) || typeof dataDirectory !== 'string' || !portable.test(dataDirectory) ||
    [healthRoute, ownerClaimRoute].some((value) =>
      typeof value !== 'string' || value.length > 200 || !route.test(value)) ||
    healthRoute === ownerClaimRoute ||
    Object.keys(data).some((key) => !['version', 'executable', 'workingDirectory', 'args', 'dataDirectory', 'healthRoute', 'ownerClaimRoute', 'env'].includes(key)) ||
    env === null || typeof env !== 'object' || Array.isArray(env) ||
    Object.keys(env).some((key) => key !== 'SMRT_APP_SHELL_NAME' ||
      typeof env[key] !== 'string' || /[\0\r\n]/u.test(env[key]))
  ) throw new Error('Invalid local application manifest');
  return { entry: args[0], dataDirectory, healthRoute, ownerClaimRoute, env };
}

function ownListener(server, port) {
  if (!(server instanceof Server) || !server.listening) return false;
  const address = server.address();
  return address?.address === host && address.port === port;
}

export async function confirmListener(server, port, path) {
  if (!ownListener(server, port)) throw new Error('Unexpected local listener');
  const status = await new Promise((resolve, reject) => {
    const request = get({ host, port, path, agent: false, timeout: 10_000 }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('timeout', () => request.destroy(new Error('Health timeout')));
    request.on('error', reject);
  });
  if (status < 200 || status >= 300 || !ownListener(server, port)) {
    throw new Error('Local server is not ready');
  }
}

async function choosePort() {
  const socket = createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, host, resolve));
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function start(root, bundle) {
  if (process.platform !== 'ios' || realpathSync(root) !== root) throw new Error('Expected iOS storage');
  const app = join(bundle, 'app');
  const manifest = readManifest(readFileSync(join(bundle, 'sidecar-manifest.json'), 'utf8'));
  const entry = join(app, manifest.entry);
  if (realpathSync(app) !== app || realpathSync(entry) !== entry) throw new Error('Unexpected app path');
  process.chdir(app);
  const dataDirectory = join(root, 'data', manifest.dataDirectory);
  const launch = randomBytes(32).toString('hex');
  Object.assign(process.env, manifest.env, {
    HOME: root,
    XDG_STATE_HOME: join(root, 'state'),
    XDG_DATA_HOME: join(root, 'data'),
    SMRT_APP_PRIVATE_ROOT: root,
    SMRT_DATA_DIR: dataDirectory,
    SMRT_RUNTIME_PROFILE: 'local',
    SMRT_DESKTOP_OWNER_LINK_SECRET: launch,
    NODE_ENV: 'production',
    HOST: host,
  });
  const { resolveApplicationId, prepareLocalDatabaseStorage, validateLocalDatabaseStorage } =
    await import(pathToFileURL(join(app, 'node_modules/@happyvertical/smrt-app-runtime/dist/index.js')).href);
  const { name: packageName } = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'));
  const appId = resolveApplicationId({ sourceRoot: app, packageName });
  const options = { appId, sourceRoot: app, dataDirectory };
  await prepareLocalDatabaseStorage(options);
  await validateLocalDatabaseStorage(options);
  const port = await choosePort();
  process.env.PORT = String(port);
  process.env.ORIGIN = `http://${host}:${port}`;
  const { server } = await import(pathToFileURL(entry).href);
  if (!(server instanceof Server)) throw new Error('Missing local server');
  if (!server.listening) {
    await new Promise((resolve, reject) => server.once('error', reject).once('listening', resolve));
  }
  // A port is only a candidate until this exact server object binds it.
  await confirmListener(server, port, manifest.healthRoute);
  return { port, ownerClaimRoute: manifest.ownerClaimRoute, launch };
}

if (import.meta.main) {
  const [root, bundle, channel] = process.argv.slice(2);
  // Never forward app logs or errors to a simulator console. The only response
  // is a single bounded message in an anonymous pipe owned by this process.
  process.stdout.write = process.stderr.write = () => true;
  let sent = false;
  const report = (value) => {
    if (sent) return;
    sent = true;
    writeSync(Number(channel), JSON.stringify(value));
  };
  const failed = () => report({});
  process.on('uncaughtException', failed);
  process.on('unhandledRejection', failed);
  start(root, bundle).then(report, failed);
}
