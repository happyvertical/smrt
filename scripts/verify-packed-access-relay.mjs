#!/usr/bin/env node
/**
 * Runs a packed `@happyvertical/smrt-access-relay` under plain Node, the way
 * an operator and a desktop app use it (#6481): the tarball is unpacked into a
 * consumer folder with no bundler, a relay is started from the `.` entry, and
 * a desktop and a phone from the `./client` entry exchange bytes through it.
 *
 * The package's own tests run from source, where `ws` resolves to its Node
 * entry. The published files once had `ws`'s browser stub inlined instead, so
 * neither entry could run; only a run of the packed files shows that.
 *
 * Usage:
 *   node scripts/verify-packed-access-relay.mjs --package-dir <dir> --tarball <tgz>
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_NAME = '@happyvertical/smrt-access-relay';

/** Text only `ws`'s browser stub contains. */
const WS_BROWSER_STUB = 'ws does not work in the browser';

/** Only needed by the consumer script, to make a certificate for localhost. */
const CONSUMER_ONLY_DEPENDENCIES = ['@peculiar/x509', 'reflect-metadata'];

/** Entries that use `ws` and so must import it. */
const WS_ENTRIES = ['dist/index.js', 'dist/client.js'];

const CONSUMER_SCRIPT = String.raw`
import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import { createServer } from 'node:tls';
import * as x509 from '@peculiar/x509';
import { relayEndpoint } from '@happyvertical/smrt-connection-ticket';
import {
  createAccessRelay,
  startAccessRelay,
} from '@happyvertical/smrt-access-relay';
import {
  accessRelayKey,
  dialRelay,
  openDesktopControl,
  openDesktopStream,
} from '@happyvertical/smrt-access-relay/client';

const deadline = setTimeout(() => {
  console.error('the packed relay did not carry a message within 30 s');
  process.exit(1);
}, 30_000);

// The call from the issue: it threw before the relay listened to anything.
createAccessRelay({
  url: 'wss://relay.example.test/',
  entitlement: async () => ({ granted: false }),
}).close();

x509.cryptoProvider.set(globalThis.crypto);
const algorithm = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
const keys = await crypto.subtle.generateKey(algorithm, true, [
  'sign',
  'verify',
]);
const certificate = await x509.X509CertificateGenerator.createSelfSigned({
  serialNumber: '01',
  name: 'CN=localhost',
  notBefore: new Date(Date.now() - 60_000),
  notAfter: new Date(Date.now() + 3_600_000),
  keys,
  signingAlgorithm: algorithm,
  extensions: [
    new x509.BasicConstraintsExtension(true, undefined, true),
    new x509.SubjectAlternativeNameExtension([
      { type: 'dns', value: 'localhost' },
    ]),
  ],
});
const pkcs8 = Buffer.from(
  await crypto.subtle.exportKey('pkcs8', keys.privateKey),
).toString('base64');
const ca = certificate.toString('pem');

// The relay speaks plain HTTP behind something that ends TLS for its name.
let relayPort = 0;
const sockets = new Set();
const front = createServer(
  {
    cert: ca,
    key: '-----BEGIN PRIVATE KEY-----\n' + pkcs8 + '\n-----END PRIVATE KEY-----\n',
  },
  (client) => {
    const upstream = connect(relayPort, '127.0.0.1');
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on('error', () => {});
      socket.once('close', () => {
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream);
    upstream.pipe(client);
  },
);
front.on('tlsClientError', () => {});
await new Promise((done, failed) => {
  front.once('error', failed);
  front.listen(0, 'localhost', done);
});
const relayUrl = 'wss://localhost:' + front.address().port + '/';

const running = await startAccessRelay({
  url: relayUrl,
  port: 0,
  host: '127.0.0.1',
  entitlement: () => ({ granted: true, accountId: 'packed-check' }),
});
relayPort = running.port;

const key = await accessRelayKey(new Uint8Array(randomBytes(32)));
const control = await new Promise((ready, refused) => {
  const opened = openDesktopControl({
    relayUrl,
    key,
    ca,
    onReady: () => ready(opened),
    onPong: () => {},
    onClose: (code) =>
      refused(new Error('the relay closed the desktop connection: ' + code)),
    onOpen: (stream) => {
      void openDesktopStream({
        relayUrl,
        desktopId: key.desktopId,
        stream,
        ca,
      }).then((duplex) => {
        duplex.on('error', () => {});
        duplex.pipe(duplex);
      });
    },
  });
});

const phone = await dialRelay(
  relayEndpoint({ relayUrl, desktopId: key.desktopId }),
  { ca },
);
phone.on('error', () => {});
const sent = Buffer.from('through the packed relay');
const echoed = await new Promise((done) => {
  const chunks = [];
  let length = 0;
  phone.on('data', (chunk) => {
    chunks.push(chunk);
    length += chunk.length;
    if (length >= sent.length) done(Buffer.concat(chunks));
  });
  phone.write(sent);
});
if (!echoed.equals(sent)) {
  console.error('the phone read something other than what it sent');
  process.exit(1);
}

phone.destroy();
control.terminate();
await running.close();
for (const socket of sockets) socket.destroy();
await new Promise((done) => front.close(done));
clearTimeout(deadline);
console.log('relay started; desktop and phone exchanged bytes through it');
`;

function listFiles(dir, prefix = '') {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...listFiles(join(dir, entry.name), relativePath));
    } else {
      files.push(relativePath);
    }
  }
  return files;
}

/**
 * Problems in the packed files that can be read without running them: the
 * browser stub of `ws` inlined anywhere, or an entry that no longer imports
 * `ws`. `files` maps a path inside the package to its text.
 */
export function packedRelayProblems(files) {
  const problems = [];
  for (const [path, text] of files) {
    if (text.includes(WS_BROWSER_STUB)) {
      problems.push(`${path} contains the browser stub of ws`);
    }
  }
  const importsWs = (text) =>
    /\bfrom\s*["']ws["']|\bimport\s*["']ws["']/.test(text);
  for (const entry of WS_ENTRIES) {
    if (!files.has(entry)) problems.push(`${entry} is missing`);
  }
  // The import may sit in a chunk the two entries share.
  const scripts = [...files].filter(
    ([path]) => path.startsWith('dist/') && path.endsWith('.js'),
  );
  if (!scripts.some(([, text]) => importsWs(text))) {
    problems.push('no packed script imports ws from the installed package');
  }
  return problems;
}

function option(args, flagName) {
  const index = args.indexOf(flagName);
  const value = index === -1 ? undefined : args[index + 1];
  if (!value || value.startsWith('-')) {
    throw new Error(`Missing ${flagName}`);
  }
  return value;
}

function output(result) {
  return [result.stdout, result.stderr]
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.trim())
    .join('\n');
}

/** Unpack the tarball as an installed dependency and run it. Throws on failure. */
export function verifyPackedAccessRelay({ packageDir, tarballPath }) {
  const sourceManifest = JSON.parse(
    readFileSync(join(packageDir, 'package.json'), 'utf8'),
  );
  if (sourceManifest.name !== PACKAGE_NAME) {
    throw new Error(`Expected ${PACKAGE_NAME}, received ${sourceManifest.name}`);
  }
  if (!existsSync(tarballPath)) {
    throw new Error(`Tarball not found: ${tarballPath}`);
  }

  const consumerDir = mkdtempSync(join(tmpdir(), 'smrt-access-relay-packed-'));
  try {
    const installedDir = join(
      consumerDir,
      'node_modules',
      ...PACKAGE_NAME.split('/'),
    );
    mkdirSync(installedDir, { recursive: true });
    const extracted = spawnSync(
      'tar',
      ['-xzf', tarballPath, '--strip-components=1', '-C', installedDir],
      { encoding: 'utf8' },
    );
    if (extracted.error || extracted.status !== 0) {
      throw new Error(
        `Failed to extract ${PACKAGE_NAME}: ${extracted.error?.message ?? output(extracted)}`,
      );
    }

    const packedFiles = new Map(
      listFiles(installedDir)
        .filter((path) => /\.(?:js|mjs|cjs|map)$/.test(path))
        .map((path) => [path, readFileSync(join(installedDir, path), 'utf8')]),
    );
    const problems = packedRelayProblems(packedFiles);
    if (problems.length > 0) {
      throw new Error(
        `Packed ${PACKAGE_NAME} cannot run under Node:\n${problems
          .map((problem) => `- ${problem}`)
          .join('\n')}`,
      );
    }

    // What an install would bring: the packed manifest's own dependencies,
    // taken from this workspace. Nothing else of the package is linked, so a
    // dependency the packed files need but do not declare fails the run.
    const packedManifest = JSON.parse(
      readFileSync(join(installedDir, 'package.json'), 'utf8'),
    );
    const dependencyNames = new Set([
      ...Object.keys(packedManifest.dependencies ?? {}),
      ...CONSUMER_ONLY_DEPENDENCIES,
    ]);
    for (const dependencyName of dependencyNames) {
      const source = join(
        packageDir,
        'node_modules',
        ...dependencyName.split('/'),
      );
      if (!existsSync(source)) {
        throw new Error(`Workspace dependency unavailable: ${dependencyName}`);
      }
      const target = join(
        consumerDir,
        'node_modules',
        ...dependencyName.split('/'),
      );
      mkdirSync(resolve(target, '..'), { recursive: true });
      symlinkSync(realpathSync(source), target, 'dir');
    }

    writeFileSync(
      join(consumerDir, 'package.json'),
      `${JSON.stringify({ name: 'smrt-access-relay-packed-check', private: true, type: 'module' }, null, 2)}\n`,
    );
    writeFileSync(join(consumerDir, 'consumer.mjs'), CONSUMER_SCRIPT);

    const run = spawnSync(process.execPath, ['consumer.mjs'], {
      cwd: consumerDir,
      encoding: 'utf8',
      timeout: 60_000,
      // Plain Node: no loader, no conditions and no options from the caller.
      env: { ...process.env, NODE_OPTIONS: '' },
    });
    if (run.error || run.status !== 0) {
      throw new Error(
        `Packed ${PACKAGE_NAME} failed under Node:\n${run.error?.message ?? output(run)}`,
      );
    }
    return run.stdout.trim();
  } finally {
    rmSync(consumerDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const message = verifyPackedAccessRelay({
      packageDir: resolve(option(args, '--package-dir')),
      tarballPath: resolve(option(args, '--tarball')),
    });
    console.log(`✅ ${PACKAGE_NAME}: ${message}`);
  } catch (error) {
    console.error(`❌ ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
