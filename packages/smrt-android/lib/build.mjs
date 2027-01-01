import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import {
  copyFile,
  cp,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { readConfig, versionCode } from './config.mjs';
import { nativeManifest } from './native-manifest.mjs';
import { DEFAULT_NODE_VERSION, NODE_PINS } from './node-pins.mjs';
import { stagePayload, writeServerDescription } from './payload.mjs';

const PACKAGE = join(dirname(fileURLToPath(import.meta.url)), '..');
const ABI = 'arm64-v8a';
const MIN_SDK = 29;
/** Google Play requires native code to work with 16 KB memory pages. */
const PAGE_SIZE = 16_384;
const run = promisify(execFile);

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/** The pinned Node archive, from the cache or downloaded and checked. */
export async function nodeArchive({
  version = DEFAULT_NODE_VERSION,
  cacheDir = join(homedir(), '.cache', 'smrt-android'),
  pins = NODE_PINS,
  fetchArchive = fetch,
} = {}) {
  const pin = pins[version];
  if (!pin) throw new Error(`No pinned Android build of Node ${version}`);
  const path = join(cacheDir, `node-${version}-${pin.sha256.slice(0, 16)}.zip`);
  if (existsSync(path) && (await sha256(path)) === pin.sha256) return path;
  await mkdir(cacheDir, { recursive: true });
  const partial = `${path}.${process.pid}.partial`;
  try {
    const response = await fetchArchive(pin.url);
    if (!response.ok) throw new Error(`Node download failed: HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
    if ((await sha256(partial)) !== pin.sha256)
      throw new Error(`The Node ${version} download does not match its pinned SHA-256`);
    await rename(partial, path);
  } finally {
    await rm(partial, { force: true });
  }
  return path;
}

export async function findNdk(env = process.env) {
  const candidates = [env.ANDROID_NDK_HOME, env.ANDROID_NDK_ROOT];
  const sdk = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
  if (sdk && existsSync(join(sdk, 'ndk'))) {
    const versions = (await readdir(join(sdk, 'ndk'))).sort((a, b) =>
      b.localeCompare(a, 'en', { numeric: true }),
    );
    candidates.push(...versions.map((version) => join(sdk, 'ndk', version)));
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    const prebuilt = join(candidate, 'toolchains', 'llvm', 'prebuilt');
    if (!existsSync(prebuilt)) continue;
    const [host] = await readdir(prebuilt);
    if (host) return join(prebuilt, host);
  }
  throw new Error('No Android NDK found. Set ANDROID_NDK_HOME.');
}

/** Refuse a library whose segments do not suit 16 KB pages. */
export function assertPageAligned(name, readelfOutput) {
  const loads = readelfOutput
    .split('\n')
    .filter((line) => line.trim().startsWith('LOAD'));
  if (
    loads.length === 0 ||
    loads.some((line) => Number(line.trim().split(/\s+/).at(-1)) < PAGE_SIZE)
  )
    throw new Error(`${name} does not support 16 KB memory pages`);
}

const xml = (text) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/(['"\\@?])/g, '\\$1');

async function buildNative({ nodeZip, jniDir, workDir }) {
  const toolchain = await findNdk();
  const bin = join(toolchain, 'bin');
  await mkdir(jniDir, { recursive: true });
  await run('unzip', ['-oq', nodeZip, `bin/${ABI}/libnode.so`, '-d', workDir]);
  await rename(join(workDir, 'bin', ABI, 'libnode.so'), join(jniDir, 'libnode.so'));
  await copyFile(
    join(toolchain, 'sysroot/usr/lib/aarch64-linux-android/libc++_shared.so'),
    join(jniDir, 'libc++_shared.so'),
  );
  await run(join(bin, `aarch64-linux-android${MIN_SDK}-clang++`), [
    '-shared',
    '-fPIC',
    '-O2',
    '-Wall',
    '-Werror',
    `-Wl,-z,max-page-size=${PAGE_SIZE}`,
    join(PACKAGE, 'project/app/src/main/cpp/host.cpp'),
    `-L${jniDir}`,
    '-lnode',
    '-llog',
    '-o',
    join(jniDir, 'libsmrthost.so'),
  ]);
  for (const name of await readdir(jniDir)) {
    const { stdout } = await run(join(bin, 'llvm-readelf'), [
      '-lW',
      join(jniDir, name),
    ]);
    assertPageAligned(name, stdout);
  }
}

async function zip(directory, files, archive) {
  const child = spawn('zip', ['-q', '-X', '-6', archive, '-@'], {
    cwd: directory,
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  const exit = new Promise((done, fail) => {
    child.on('error', fail);
    child.on('exit', done);
  });
  await Promise.all([
    pipeline(Readable.from([`${files.join('\n')}\n`]), child.stdin),
    exit.then((code) => {
      if (code !== 0) throw new Error(`zip failed (exit ${code})`);
    }),
  ]);
}

/** "Connect to my computer": small, and apart from the packaged server. */
export async function stageComputer(
  directory,
  bundle = join(PACKAGE, 'dist', 'computer'),
) {
  await mkdir(directory, { recursive: true });
  await copyFile(
    join(PACKAGE, 'lib', 'launch.mjs'),
    join(directory, 'launch.mjs'),
  );
  // The published tool carries the same proxy as iOS, already bundled.
  for (const file of ['computer.mjs', 'computer.mjs.licenses.txt'])
    await copyFile(join(bundle, file), join(directory, file));
}

/**
 * Run a Gradle task. `gradlew` goes through `sh` because a published package
 * keeps the executable bit only for its `bin` entries.
 */
export async function gradle(projectDir, task) {
  const child = spawn(
    'sh',
    [join(projectDir, 'gradlew'), '--console=plain', '--quiet', task, '--no-watch-fs'],
    { cwd: projectDir, stdio: 'inherit' },
  );
  const code = await new Promise((done, fail) => {
    child.on('error', fail);
    child.on('exit', done);
  });
  if (code !== 0) throw new Error(`Gradle ${task} failed (exit ${code})`);
}

async function writeProduct(project, config, version, name, settings) {
  if (typeof name !== 'string' || !name.trim()) throw new Error('The app has no displayName');
  const main = join(project, 'app/src/main');
  await rm(join(main, 'res/drawable/icon_image.xml'), { force: true });
  await mkdir(join(main, 'res/drawable-nodpi'), { recursive: true });
  await copyFile(config.icon, join(main, 'res/drawable-nodpi/icon_image.png'));
  await writeFile(
    join(main, 'res/values/product.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name" translatable="false">${xml(name)}</string>
    <color name="icon_background">${config.iconBackground}</color>
</resources>
`,
  );
  await writeFile(
    join(project, 'product.properties'),
    `applicationId=${config.applicationId}\nversionName=${version}\nversionCode=${versionCode(version)}\n${settings}\n`,
  );
}

// AGP aligns the APK when packaging it. Check the actual artifact before
// handing it to the separate signing step, including 16 KB native pages.
export async function checkReleaseApk(apk, applicationId, version, env = process.env) {
  const sdk = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
  function tool(name) {
    const path = sdk && join(sdk, 'build-tools', '36.0.0', name);
    return env[name.toUpperCase()] || (path && existsSync(path) ? path : name);
  }
  await run(tool('zipalign'), ['-c', '-P', '16', '4', apk]);
  const { stdout } = await run(tool('aapt2'), ['dump', 'badging', apk]);
  const identity = /^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m.exec(stdout);
  if (!identity || identity[1] !== applicationId || identity[2] !== String(versionCode(version)) ||
      identity[3] !== version || /^application-debuggable\b/m.test(stdout))
    throw new Error('Release APK has unexpected package, version or debug flags');
}

async function assemble(project, config, version, outDir, log, release) {
  const variant = release ? 'Release' : 'Debug';
  log(release ? 'building the unsigned release APK' : 'building the app');
  // AGP registers the shared JVM suite for debug only. Run all configured
  // unit tests, then assemble and inspect the requested artifact.
  await gradle(project, ':app:test');
  await gradle(project, `:app:assemble${variant}`);
  const source = join(project, 'app/build/outputs/apk',
    release ? 'release/app-release-unsigned.apk' : 'debug/app-debug.apk');
  if (release) await checkReleaseApk(source, config.applicationId, version);
  const file = release ? `${config.applicationId}-${version}-unsigned.apk` :
    `${config.applicationId}.dev-${version}.apk`;
  const apk = join(resolve(outDir), file);
  await copyFile(source, apk);
  return { apk, bytes: (await stat(apk)).size };
}

// The CLI replaces inputs outside Gradle. A previous invocation can leave
// mergeReleaseAssets with the old server and a new versionCode. Reset the
// staged module and its project state together. Keep the shared Gradle cache.
async function resetStagedProject(project) {
  for (const entry of ['app', '.gradle', '.kotlin', 'build'])
    await rm(join(project, entry), { recursive: true, force: true });
}

// Keep hosted pages out of the local and paired hosts altogether. Share the
// pinned wrapper and branding, without staging a server, NDK or native bridge.
export async function stageCloud(project, config) {
  const app = JSON.parse(await readFile(join(config.appDir, 'package.json'), 'utf8'));
  const { home, signIn, authorization, callback, lifetimeSeconds } = config.cloud;
  const { hostname, pathname } = new URL(callback);
  const template = join(PACKAGE, 'project');
  await mkdir(project, { recursive: true });
  await resetStagedProject(project);
  for (const file of [
    'gradle', 'gradle.properties', 'gradlew', 'gradlew.bat',
    'settings.gradle.kts', 'build.gradle.kts',
    'app/src/main/res/xml/data_extraction.xml',
    'app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml',
    'app/src/main/res/values/styles.xml',
    'app/src/main/res/values-night/styles.xml',
  ]) {
    await cp(join(template, file), join(project, file), { recursive: true });
  }
  for (const file of ['app/build.gradle.kts', 'app/src'])
    await cp(join(PACKAGE, 'cloud', file), join(project, file), { recursive: true });
  await writeProduct(project, config, app.version, app.displayName ?? app.name, [
    `cloudHost=${hostname}`,
    `cloudPath=${pathname}`,
    `CLOUD_HOME=${home}`,
    `CLOUD_SIGN_IN=${signIn}`,
    `CLOUD_AUTHORIZATION=${authorization}`,
    `CLOUD_CALLBACK=${callback}`,
    `CLOUD_LIFETIME_SECONDS=${lifetimeSeconds}`,
  ].join('\n'));
  return app.version;
}

/**
 * Build a debug or unsigned release APK for a hosted site or bundled app.
 */
export async function buildAndroid({
  configDir,
  outDir,
  bundleDir,
  nodeVersion,
  release = false,
  log = () => {},
}) {
  const config = await readConfig(configDir);
  const work = resolve(outDir, 'work');
  if (config.cloud) {
    if (bundleDir !== undefined || nodeVersion !== undefined)
      throw new Error('cloud builds do not accept --bundle or --node');
    const project = join(work, 'cloud');
    log('staging the hosted app');
    const version = await stageCloud(project, config);
    return assemble(project, config, version, outDir, log, release);
  }
  const project = join(work, 'project');
  await mkdir(work, { recursive: true });
  if (!bundleDir) throw new Error('--bundle must name the staged server bundle');
  await resetStagedProject(project);
  const bundle = resolve(bundleDir);
  const read = async (path) => JSON.parse(await readFile(path, 'utf8'));
  const { version } = await read(join(config.appDir, 'package.json'));

  log('staging the server');
  const stage = join(work, 'server');
  const { files, omitted, server } = await stagePayload({
    bundleDir: bundle,
    stageDir: stage,
    launcher: join(PACKAGE, 'lib', 'launch.mjs'),
  });

  for (const name of omitted) log(`left out, not made for Android: ${name}`);

  const generated = new Set(['.gradle', '.kotlin', 'build', 'local.properties', 'product.properties']);
  await cp(join(PACKAGE, 'project'), project, {
    recursive: true,
    filter: (path) => !generated.has(basename(path)),
  });
  const main = join(project, 'app/src/main');
  const uploadsManifest = config.uploads ?
    await readFile(join(project, 'app/src/uploads/AndroidManifest.xml'), 'utf8') : null;
  // Both variants of the staged project must carry identical capability policy.
  const manifest = nativeManifest(config, uploadsManifest);
  for (const variant of ['debug', 'release']) {
    const directory = join(project, 'app/src', variant);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'AndroidManifest.xml'), manifest);
  }
  const assets = join(main, 'assets');
  await mkdir(assets, { recursive: true });
  if (config.auth || config.updates) {
    await writeFile(join(assets, 'smrt-native-session.json'),
      JSON.stringify({ auth: config.auth, updates: config.updates }));
  }
  if (config.uploads) {
    await writeFile(join(assets, 'uploads.json'), JSON.stringify(config.uploads));
  }
  await zip(stage, files, join(assets, 'server.zip'));
  await writeServerDescription(join(assets, 'server.json'), server);
  if (config.computer) await stageComputer(join(assets, 'computer'));

  log('building the native host');
  await buildNative({
    nodeZip: await nodeArchive({ version: nodeVersion }),
    jniDir: join(main, 'jniLibs', ABI),
    workDir: work,
  });

  const name = server.env.SMRT_APP_SHELL_NAME;
  await writeProduct(project, config, version, name, `computer=${config.computer}`);
  return { ...(await assemble(project, config, version, outDir, log, release)), server };
}
