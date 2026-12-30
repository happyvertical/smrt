#!/usr/bin/env node
/**
 * Validation for @happyvertical/smrt-capacitor-session (#5077).
 *
 * Default: structural checks, no JDK or Android SDK needed. `--test` also runs
 * the page watch script (res/raw/smrt_session_watch.js) against fakes in a Node
 * vm (#5160), and compiles CookieFlushPolicy, AppLinkPolicy, SpentLinks (#5361) and ExternalPathPolicy (#5703) and UpdatePolicy (#5908) with javac and runs their plain-Java
 * test; with no JDK that step is skipped locally and fails when CI is set. The Gradle compile
 * against Capacitor happens in the consuming app's `cap sync` + assemble.
 */
import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const JAVA = 'android/src/main/java/com/happyvertical/smrt/capacitor/session';
const WATCH = 'android/src/main/res/raw/smrt_session_watch.js';

const SPEC = [
  { path: 'AGENTS.md' },
  { path: 'CLAUDE.md', mustContain: ['@AGENTS.md'] },
  { path: 'README.md' },
  { path: 'android/build.gradle', mustContain: ["namespace = \"com.happyvertical.smrt.capacitor.session\"", "project(':capacitor-android')"] },
  {
    path: `${JAVA}/SmrtSessionPlugin.java`,
    mustContain: [
      '@CapacitorPlugin(name = "SmrtSession")',
      'CookieManager.getInstance().flush()',
      'handleOnPause',
      'handleOnStop',
      'handleOnDestroy',
      'webView.getUrl()',
      'public void checkCookies(PluginCall call)',
      'R.raw.smrt_session_watch',
      'onPageLoaded',
      // Bridge.Builder replaces the listener list after load(); attach later (#5160).
      'handler.post(this::attachPageListener)',
      // Opt-in VIEW link routing into the WebView (#5361).
      'handleOnNewIntent',
      'AppLinkPolicy.accept',
      'FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY',
      // A link opens once, even when Android rebuilds the activity from it.
      'SpentLinks.seen',
      'markSpent',
      // Opt-in external paths leave the WebView (#5703).
      'public Boolean shouldOverrideLoad(Uri url)',
      'ExternalPathPolicy.opensOutside',
      // Opt-in in-app APK install (#5908).
      'public void installUpdate(PluginCall call)',
      'UpdatePolicy.accept',
      'UpdatePolicy.pageAllowed',
      'UpdatePolicy.resolveUpdateOrigin',
      'UpdateInstaller.ensureMayInstall',
      'UPDATE_IN_FLIGHT',
    ],
  },
  { path: WATCH, mustContain: ['PerformanceObserver', 'checkCookies'] },
  { path: `${JAVA}/CookieFlushPolicy.java`, mustContain: ['shouldFlush'] },
  { path: 'test/CookieFlushPolicyTest.java' },
  { path: `${JAVA}/AppLinkPolicy.java`, mustContain: ['static String accept'] },
  { path: 'test/AppLinkPolicyTest.java' },
  { path: `${JAVA}/SpentLinks.java`, mustContain: ['static boolean seen', 'SHA-256'] },
  { path: 'test/SpentLinksTest.java' },
  { path: `${JAVA}/ExternalPathPolicy.java`, mustContain: ['static boolean opensOutside'] },
  { path: 'test/ExternalPathPolicyTest.java' },
  { path: `${JAVA}/UpdatePolicy.java`, mustContain: ['static String accept', 'normalizeSha256'] },
  { path: 'test/UpdatePolicyTest.java' },
  { path: `${JAVA}/UpdateIdentity.java`, mustContain: ['static String problem'] },
  { path: 'test/UpdateIdentityTest.java' },
  {
    path: `${JAVA}/UpdateInstaller.java`,
    mustContain: ['application/vnd.android.package-archive', 'FLAG_GRANT_READ_URI_PERMISSION', 'canRequestPackageInstalls', 'SHA-256', 'FileProvider.getUriForFile', 'setInstanceFollowRedirects(false)', 'getPackageArchiveInfo', 'UpdateIdentity.problem'],
  },
  { path: `${JAVA}/SmrtSessionFileProvider.java`, mustContain: ['extends FileProvider'] },
  { path: 'android/src/main/res/xml/smrt_session_update_paths.xml', mustContain: ['smrt-updates/'] },
  {
    path: 'android/src/main/AndroidManifest.xml',
    mustContain: [
      'android.permission.REQUEST_INSTALL_PACKAGES',
      '<queries>',
      'application/vnd.android.package-archive',
      'SmrtSessionFileProvider',
      '${applicationId}.smrt.session.fileprovider',
      'smrt_session_update_paths',
    ],
  },
  { path: 'types/index.d.ts', mustContain: ['installUpdate'] },
  {
    path: 'package.json',
    mustContain: ['"@happyvertical/smrt-capacitor-session"', '"android/src/main/"', '"src": "android"', '"@capacitor/core"'],
  },
];

const problems = [];
for (const { path, mustContain = [] } of SPEC) {
  const file = join(PKG, path);
  if (!existsSync(file)) {
    problems.push(`missing ${path}`);
    continue;
  }
  const text = readFileSync(file, 'utf8');
  for (const s of mustContain) if (!text.includes(s)) problems.push(`${path} must contain ${JSON.stringify(s)}`);
}
const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'));
if (pkg.private) problems.push('package.json must not be private: Hearth consumes it from npm');
if (problems.length) {
  console.error(`validate-plugin: ${problems.length} problem(s)\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('validate-plugin: structure ok');

/** Run the page watch script in a fresh context with a fake shell; returns what it did. */
function runWatch({ plugin = true, observer = true, times = 1 } = {}) {
  const calls = { check: 0 };
  const observers = [];
  const window = {};
  if (plugin) {
    window.Capacitor = {
      Plugins: {
        SmrtSession: {
          checkCookies() {
            calls.check += 1;
            return Promise.resolve();
          },
        },
      },
    };
  }
  if (observer) {
    window.PerformanceObserver = class {
      constructor(cb) {
        this.cb = cb;
        observers.push(this);
      }
      observe(opts) {
        this.opts = opts;
      }
    };
  }
  const script = readFileSync(join(PKG, WATCH), 'utf8');
  for (let i = 0; i < times; i++) runInNewContext(script, { window, Promise });
  const emit = (...kinds) => {
    for (const o of observers) o.cb({ getEntries: () => kinds.map((initiatorType) => ({ initiatorType })) });
  };
  return { calls, observers, emit };
}

function testWatchScript() {
  const fail = (what) => {
    throw new Error(`watch script: ${what}`);
  };
  const shell = runWatch({ times: 2 });
  if (shell.observers.length !== 1) fail('installs exactly one observer per document, even when injected twice');
  if (shell.observers[0].opts?.type !== 'resource') fail('observes resource timing entries');
  shell.emit('img', 'script', 'link', 'css');
  if (shell.calls.check !== 0) fail('static subresources do not nudge the plugin');
  shell.emit('fetch');
  if (shell.calls.check !== 1) fail('a completed fetch (fetch-set sign-in cookie) nudges the plugin');
  shell.emit('xmlhttprequest', 'fetch', 'beacon');
  if (shell.calls.check !== 2) fail('one nudge per observer batch');
  shell.emit('beacon');
  if (shell.calls.check !== 3) fail('a beacon nudges the plugin');
  if (runWatch({ plugin: false }).observers.length !== 0) fail('outside the Capacitor shell it installs nothing');
  if (runWatch({ observer: false }).calls.check !== 0) fail('without PerformanceObserver it is a no-op');
  console.log('validate-plugin: watch script ok');
}

if (process.argv.includes('--test')) {
  testWatchScript();
  const out = join(PKG, 'test/out');
  mkdirSync(out, { recursive: true });
  let hasJdk = true;
  try {
    execFileSync('javac', ['-version'], { stdio: 'ignore' });
  } catch {
    hasJdk = false;
  }
  if (!hasJdk && !process.env.CI) {
    console.warn('validate-plugin: no JDK on PATH; policy test skipped (fails under CI)');
  } else {
    try {
      execFileSync(
        'javac',
        [
          '-encoding',
          'UTF-8',
          '-d',
          out,
          join(PKG, JAVA, 'CookieFlushPolicy.java'),
          join(PKG, JAVA, 'AppLinkPolicy.java'),
          join(PKG, JAVA, 'SpentLinks.java'),
          join(PKG, JAVA, 'ExternalPathPolicy.java'),
          join(PKG, JAVA, 'UpdatePolicy.java'),
          join(PKG, JAVA, 'UpdateIdentity.java'),
          join(PKG, 'test/CookieFlushPolicyTest.java'),
          join(PKG, 'test/AppLinkPolicyTest.java'),
          join(PKG, 'test/SpentLinksTest.java'),
          join(PKG, 'test/ExternalPathPolicyTest.java'),
          join(PKG, 'test/UpdatePolicyTest.java'),
          join(PKG, 'test/UpdateIdentityTest.java'),
        ],
        { stdio: 'inherit' },
      );
      for (const test of ['CookieFlushPolicyTest', 'AppLinkPolicyTest', 'SpentLinksTest', 'ExternalPathPolicyTest', 'UpdatePolicyTest', 'UpdateIdentityTest'])
        execFileSync('java', ['-cp', out, `com.happyvertical.smrt.capacitor.session.${test}`], { stdio: 'inherit' });
    } catch (error) {
      console.error(`validate-plugin: policy test failed: ${error.message}`);
      process.exit(1);
    }
  }
}
