import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  cp,
  mkdir,
  open,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const MAGIC = new Map([
  ['7f454c46', 'ELF'],
  ['cffaedfe', 'Mach-O'],
  ['cafebabe', 'Mach-O'],
  ['4d5a9000', 'PE'],
]);

const posixPath = (path) => path.split(sep).join('/');

const PORTABLE_PATH = /^[A-Za-z0-9_@-][A-Za-z0-9_.@-]*(?:\/[A-Za-z0-9_@-][A-Za-z0-9_.@-]*)*$/;
const LOCAL_ROUTE = /^\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]*$/;

function readLaunchOptions(manifest) {
  if (
    manifest?.version !== 1 ||
    !Array.isArray(manifest.args) ||
    manifest.args.length !== 1
  )
    throw new Error('Unsupported sidecar manifest');

  const { workingDirectory = '', healthRoute, ownerClaimRoute, dataDirectory, env = {} } = manifest;
  if (workingDirectory !== '' && workingDirectory !== 'app')
    throw new Error('Unsupported sidecar workingDirectory');

  const [entry] = manifest.args;
  if (typeof entry !== 'string' || !PORTABLE_PATH.test(entry))
    throw new Error('The server entry must be relative to the working directory');
  if (typeof dataDirectory !== 'string' || !PORTABLE_PATH.test(dataDirectory))
    throw new Error('The dataDirectory must be relative to private app data');

  for (const [name, route] of Object.entries({ healthRoute, ownerClaimRoute })) {
    if (
      typeof route !== 'string' ||
      !LOCAL_ROUTE.test(route) ||
      route.split('/').some((segment) => segment === '.' || segment === '..')
    )
      throw new Error(`The app must set a local sidecar.${name}`);
  }

  if (
    env === null || typeof env !== 'object' || Array.isArray(env) ||
    Object.entries(env).some(([key, value]) =>
      !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ||
      typeof value !== 'string' || value.includes('\0'),
    )
  ) throw new Error('The sidecar env must map environment names to strings');

  return { entry, workingDirectory, healthRoute, ownerClaimRoute, dataDirectory, env };
}

async function walk(root, visit, directory = root) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    const name = posixPath(relative(root, path));
    if (/[\r\n]/.test(name)) throw new Error('The bundle contains a line break in a file name');
    if (entry.isSymbolicLink())
      throw new Error(`The bundle contains a symbolic link: ${name}`);
    await visit(path, name, entry);
    if (entry.isDirectory()) await walk(root, visit, path);
  }
}

async function nativeFormat(path) {
  const file = await open(path, 'r');
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(4), 0, 4, 0);
    return bytesRead === 4 ? MAGIC.get(buffer.toString('hex')) : undefined;
  } finally {
    await file.close();
  }
}

/** The package a bundled file belongs to: its last `node_modules` entry. */
const PACKAGE_ROOT = /^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/;

/** True when `package.json` `os` rules Android out, as package managers read it. */
export function excludesAndroid(os) {
  const names = [os ?? []].flat();
  if (names.includes('!android')) return true;
  const allowed = names.filter((name) => !name.startsWith('!'));
  return (
    allowed.length > 0 &&
    !allowed.includes('android') &&
    !(names.length === 1 && names[0] === 'any')
  );
}

async function declaredOs(manifest) {
  const text = await readFile(manifest, 'utf8');
  return JSON.parse(text.replace(/^\uFEFF/, '')).os;
}

/**
 * Turn a staged server bundle into what Android unpacks: the
 * app and the launcher, without anything built for another system.
 *
 * A bundle prepared for Linux may carry native addons
 * (LibSQL, sharp, resvg, canvas). A package that holds native code and declares
 * it does not support Android is left out and listed in `omitted`; the package
 * that loads it finds nothing for this system, as on any system it has no build
 * for. All other native code is refused.
 */
export async function stagePayload({ bundleDir, stageDir, launcher }) {
  const resources = join(bundleDir, 'resources');
  const manifest = JSON.parse(
    await readFile(join(resources, 'sidecar-manifest.json'), 'utf8'),
  );
  const launch = readLaunchOptions(manifest);
  const entry = posixPath(join(launch.workingDirectory, launch.entry));
  if (!entry.startsWith('app/'))
    throw new Error('The server entry must be inside the packaged app');

  await rm(stageDir, { recursive: true, force: true });
  await mkdir(stageDir, { recursive: true });
  await cp(join(resources, 'app'), join(stageDir, 'app'), { recursive: true });
  await cp(join(resources, 'licenses'), join(stageDir, 'licenses'), {
    recursive: true,
  });
  await cp(launcher, join(stageDir, 'launch.mjs'));

  const staged = [];
  const omitted = new Set();
  await walk(stageDir, async (path, name, entry) => {
    if (!entry.isFile()) return;
    const format = await nativeFormat(path);
    if (format) {
      const root = PACKAGE_ROOT.exec(name)?.[0];
      const os = root && (await declaredOs(join(stageDir, root, 'package.json')));
      if (!root || !excludesAndroid(os))
        throw new Error(`The bundle contains ${format} code Android cannot run: ${name}`);
      omitted.add(root);
    }
    staged.push(name);
  });
  for (const root of omitted)
    await rm(join(stageDir, root), { recursive: true, force: true });
  const files = staged
    .filter((name) => ![...omitted].some((root) => name.startsWith(`${root}/`)))
    .sort();

  if (!files.includes(entry)) throw new Error(`The bundle is missing its server entry: ${entry}`);

  let bytes = 0;
  const digest = createHash('sha256');
  for (const name of files) {
    const path = join(stageDir, name);
    bytes += (await stat(path)).size;
    const file = createHash('sha256');
    for await (const chunk of createReadStream(path)) file.update(chunk);
    digest.update(`${file.digest('hex')}  ${name}\n`);
  }
  return {
    files,
    omitted: [...omitted].sort(),
    server: {
      version: 1,
      id: digest.digest('hex').slice(0, 32),
      files: files.length,
      bytes,
      ...launch,
    },
  };
}

export async function writeServerDescription(path, server) {
  await writeFile(path, `${JSON.stringify(server, null, 2)}\n`);
}
