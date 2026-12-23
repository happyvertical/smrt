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

/**
 * The only native addon a SMRT app bundle carries: LibSQL's Linux prebuilt. On
 * Android the app uses Node's built-in SQLite, so it is dropped.
 */
const LINUX_ADDON = /(^|\/)node_modules\/@libsql\/linux-[^/]+$/;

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
    if ((await visit(path, name, entry)) === false) continue;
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

/**
 * Turn a `smrt desktop bundle` output into what the Android host unpacks: the
 * app and the launcher, without anything built for another system.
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

  const files = [];
  await walk(stageDir, async (path, name, entry) => {
    if (LINUX_ADDON.test(name)) {
      await rm(path, { recursive: true });
      return false;
    }
    if (!entry.isFile()) return true;
    const format = await nativeFormat(path);
    if (format)
      throw new Error(`The bundle contains ${format} code Android cannot run: ${name}`);
    files.push(name);
    return true;
  });
  files.sort();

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
