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

async function walk(root, visit, directory = root) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    const name = posixPath(relative(root, path));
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
 * Turn a `smrt desktop bundle` output into what the Android host unpacks: the
 * app and the launcher, without anything built for another system.
 *
 * The bundle is made for Linux, so it carries the Linux builds of native addons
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
  if (manifest.version !== 1 || manifest.args?.length !== 1)
    throw new Error('Unsupported sidecar manifest');
  const { workingDirectory = '' } = manifest;
  if (workingDirectory !== '' && workingDirectory !== 'app')
    throw new Error('Unsupported sidecar workingDirectory');
  if (!manifest.ownerClaimRoute)
    throw new Error('The app must set sidecar.ownerClaimRoute');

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
      entry: manifest.args[0],
      workingDirectory,
      healthRoute: manifest.healthRoute,
      ownerClaimRoute: manifest.ownerClaimRoute,
      dataDirectory: manifest.dataDirectory,
      env: manifest.env ?? {},
    },
  };
}

export async function writeServerDescription(path, server) {
  await writeFile(path, `${JSON.stringify(server, null, 2)}\n`);
}
