#!/usr/bin/env node
// Launch smoke for the generic desktop app (smrt#4835).
//
// Runs an already built, UNSIGNED wrapper binary against a bundle made by
// `smrt desktop bundle` (see build-desktop-app.mjs) and checks, from an EMPTY
// data directory, that:
//   1. the wrapper starts the sidecar and logs the ready origin;
//   2. the sidecar's health route answers 200 (the app created its schema on
//      first start) and the data directory was created and is not empty;
//   3. the owner link route answers 403 with an empty body to a loopback
//      request that lacks the per-launch secret (the secret is known only to
//      the wrapper window and the sidecar, so this script cannot redirect),
//      answers 403 to a wrong secret and to a foreign Host, and the /setup and
//      home pages load without an owner form or a terminal command (the
//      window itself is signed in by the owner link, which this script cannot
//      follow without the secret);
//   4. the wrapper log shows the window origin and route and contains no
//      secret-looking 64-hex string, no `launch=` query and no token;
//   5. the wrapper quits on request and no process of the sidecar is left.
//   6. a bundle built with `workerBundle` (its sidecar manifest sets
//      SMRT_APP_SHELL_WORKER=auto) boots the app shell's worker bundle:
//      `workerMode.mode` = `bundle`. A host that reports `workerMode` in its
//      health body (the app shell) is judged on that body; a product whose
//      default host is not the shell (Tricia's Native profile serves the
//      cookbook) never reports it, so the packaged shell is started on its own
//      under the packaged runtime and judged the same way. A fallback to the
//      source worker, or a shell that cannot be started, fails (smrt#6349).
//
//   node launch-smoke.mjs --wrapper <exe> --bundle <bundle dir> \
//     --triple <rust triple> [--timeout-ms 120000] [--keep] [--identifier <id>]
//     [--probe-shell]   (also start the packaged shell, even when the host
//                        reports workerMode itself)
//     [--installed]     (run --wrapper where it is, with the sidecar and
//                        resources an installer put next to it; copy nothing)
//
// Linux needs a display: run it under `xvfb-run -a`. The wrapper is the
// debug/no-bundle binary; the bundle's resources and sidecar are placed next
// to a copy of it in a `target/debug` layout, which is where a non-installed
// Tauri build looks for them (see STAGE_RUN_DIR).

import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  boundedTail,
  installIsolatedHome,
  REMOVE,
  redactSecrets,
} from './smoke-support.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const wrapperDir = resolve(here, '..');

// ---------------------------------------------------------------------------
// Pure parts (unit tested in launch-smoke.test.mjs)
// ---------------------------------------------------------------------------

/**
 * Tauri's `app_local_data_dir` for an identifier: the machine-local root the
 * wrapper keeps the sidecar data directory and its log under.
 */
export function appLocalDataDir({ platform, env, home, identifier }) {
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', identifier);
  }
  if (platform === 'win32') {
    const base = env.LOCALAPPDATA;
    if (!base) throw new Error('LOCALAPPDATA is not set');
    return join(base, identifier);
  }
  const base = env.XDG_DATA_HOME || join(home, '.local', 'share');
  return join(base, identifier);
}

/** Standard OS log location, matching Tauri's app_log_dir. */
export function appLogDir({ platform, env, home, identifier }) {
  if (platform === 'darwin') return join(home, 'Library', 'Logs', identifier);
  return join(appLocalDataDir({ platform, env, home, identifier }), 'logs');
}

/**
 * The identifier the wrapper under test was built with: `tauri.conf.json`'s
 * unless `--identifier` says otherwise. A debug wrapper built with another
 * identifier (the `identifier` key of the `TAURI_CONFIG` environment variable
 * at build time) gets its own data directory and its own single-instance socket
 * (`/tmp/<identifier>_si.sock`), so it can run next to another debug wrapper;
 * a second launch with the same identifier forwards to the first and exits.
 */
export function wrapperIdentifier(configIdentifier, override) {
  if (override === undefined) return configIdentifier;
  if (!/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(override)) {
    throw new Error('--identifier must be a reverse-domain identifier');
  }
  return override;
}

/** The origin from the wrapper log's `sidecar ready origin=...` line. */
export function parseReadyOrigin(logText) {
  const match = /sidecar ready origin=(http:\/\/127\.0\.0\.1:\d{1,5})(?:\s|$)/.exec(
    logText,
  );
  return match ? match[1] : null;
}

/** The `window origin=... route=...` line the wrapper logs when it opens. */
export function parseWindowLine(logText) {
  const match =
    /window origin=(http:\/\/127\.0\.0\.1:\d{1,5}) route=(\/[A-Za-z0-9._~\/-]*)/.exec(
      logText,
    );
  return match ? { origin: match[1], route: match[2] } : null;
}

/**
 * True when `text` holds a 64-character hex run: the shape of the per-launch
 * owner-link secret (32 random bytes, lowercase hex).
 */
export function containsLaunchSecretShape(text) {
  return /(?<![0-9A-Fa-f])[0-9A-Fa-f]{64}(?![0-9A-Fa-f])/.test(String(text));
}

/**
 * The one-time token in a `/setup?token=...` Location, or null when the value
 * is not exactly that shape (a different path, extra parameters, an absolute
 * URL to another host).
 */
export function tokenFromSetupLocation(location) {
  if (typeof location !== 'string') return null;
  const match = /^\/setup\?token=([A-Za-z0-9_%.~-]{16,})$/.exec(location);
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * Whether a signed-out `/` answered the one redirect a cookbook-template app
 * gives before an owner exists: a same-origin redirect to exactly `/setup`
 * (smrt#5764). Anything else, including an absolute URL, another path, or a
 * `/setup?token=` Location (which would leak the one-time token to a visitor
 * with no session), is not it.
 */
export function isSetupRedirect(response) {
  return (
    [302, 303, 307].includes(response?.status) &&
    response.headers?.location === '/setup'
  );
}

/** Replace every occurrence of each secret, so a message is safe to print. */
export function redact(text, secrets) {
  let out = String(text);
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join('[redacted]');
  }
  return redactSecrets(out, process.env, { strict: true });
}

/**
 * Processes whose executable path or command line mentions `dir`, from
 * `ps -axo pid=,args=` output (POSIX) or a JSON list of
 * `{ ProcessId, ExecutablePath, CommandLine }` (Windows).
 */
export function processesUnder(listing, dir, format) {
  if (format === 'json') {
    const parsed = JSON.parse(listing || '[]');
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows
      .filter((row) =>
        `${row.ExecutablePath ?? ''} ${row.CommandLine ?? ''}`.includes(dir),
      )
      .map((row) => Number(row.ProcessId));
  }
  const found = [];
  for (const line of listing.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (match && match[2].includes(dir)) found.push(Number(match[1]));
  }
  return found;
}

/**
 * Tauri resolves the resource directory of a non-installed build to the
 * executable's directory only when that directory is `target/<profile>` and
 * holds a `.cargo-lock` (tauri-utils `resource_dir`; Windows always does). The
 * stage reproduces exactly that layout.
 */
export const STAGE_RUN_DIR = ['target', 'debug'];
export const CARGO_LOCK = '.cargo-lock';

/** Inspect rendered markup, not SvelteKit's serialized locale/page data. */
export function desktopPageEvidence(html) {
  const text = [];
  const desktopText = [];
  const stack = [];
  const forms = [];
  let ownerControls = false;
  let desktopBranch = false;
  const voidTags = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
    'meta', 'param', 'source', 'track', 'wbr',
  ]);
  const blockTags = new Set(['main', 'div', 'p', 'section', 'article', 'header', 'footer', 'nav', 'aside', 'h1', 'h2', 'h3', 'li', 'dt', 'dd', 'tr', 'td', 'br', 'hr', 'details', 'summary']);
  const decode = (value) => value.replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|Tab|NewLine);/gi,
    (entity, name) => {
      if (name[0] !== '#') {
        return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', tab: '\t', newline: '\n' }[name.toLowerCase()];
      }
      const code = name[1].toLowerCase() === 'x'
        ? Number.parseInt(name.slice(2), 16)
        : Number.parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
    },
  );
  // Tags keep quoted `>` intact. Raw script/style contents end only at their
  // HTML closing tag; apparent tags/comments inside them never become controls.
  const tokens = /<!--[\s\S]*?(?:-->|$)|<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+|</g;
  let match;
  while ((match = tokens.exec(html))) {
    const token = match[0];
    const tag = /^<(\/)?([a-z][\w:-]*)\b([\s\S]*?)>$/i.exec(token);
    if (token.startsWith('<!--')) continue;
    if (!tag) {
      const value = decode(token);
      text.push(value);
      if (stack.at(-1)?.desktop && !stack.at(-1)?.guidanceHidden && !stack.at(-1)?.closedDetails) desktopText.push(value);
      continue;
    }
    const name = tag[2].toLowerCase();
    if (blockTags.has(name)) {
      text.push(' ');
    }
    if (tag[1]) {
      const index = stack.findLastIndex((entry) => entry.name === name);
      if (index !== -1) {
        if (blockTags.has(name) && stack[index].desktop && !stack[index].guidanceHidden) desktopText.push(' ');
        if (stack[index].form) stack[index].form.closed = true;
        stack.length = index;
      }
      continue;
    }
    if (name === 'script' || name === 'style') {
      const closing = new RegExp(`</${name}(?=[\\s/>])[^>]*>`, 'gi');
      closing.lastIndex = tokens.lastIndex;
      const end = closing.exec(html);
      tokens.lastIndex = end ? closing.lastIndex : html.length;
      continue;
    }
    const attributes = new Map();
    for (const match of tag[3].matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      const key = match[1].toLowerCase();
      // HTML keeps the first occurrence of a duplicate attribute.
      if (!attributes.has(key)) attributes.set(key, decode(match[2] ?? match[3] ?? match[4] ?? ''));
    }
    const markedDesktop = attributes.get('data-owner-setup') === 'desktop';
    desktopBranch ||= markedDesktop;
    const desktop = markedDesktop && ['main', 'p'].includes(name);
    // Required guidance must be rendered. Keep the separate fail-closed
    // owner-control and terminal-command checks intact, even in inert markup.
    const parent = stack.at(-1);
    const firstSummary = name === 'summary' && parent?.name === 'details' && !parent.summarySeen;
    if (name === 'summary' && parent?.name === 'details') parent.summarySeen = true;
    // A closed details renders only its first direct summary child. Its body
    // still participates in the separate fail-closed control/command checks.
    const guidanceHidden = Boolean(parent?.guidanceHidden || name === 'template' || attributes.has('hidden') || (parent?.closedDetails && !firstSummary));
    if (blockTags.has(name) && !guidanceHidden && stack.at(-1)?.desktop) desktopText.push(' ');
    const parentForm = stack.findLast((entry) => entry.form)?.form;
    let form;
    if (name === 'form') {
      form = { attributes, controls: [], nested: Boolean(parentForm), closed: false };
      if (parentForm) parentForm.nested = true;
      forms.push(form);
    }
    // Sensitive owner controls are forbidden everywhere, including a form
    // claiming to be the language switcher or a control associated by id.
    ownerControls ||= (
      ['input', 'textarea', 'select', 'button', 'fieldset', 'object', 'output'].includes(name) &&
      (/^(?:email|token|password|tenantName)$/i.test(attributes.get('name') ?? '') ||
        /^(?:email|password)$/i.test(attributes.get('type') ?? ''))
    );
    if (['input', 'textarea', 'select', 'button', 'fieldset', 'object', 'output'].includes(name)) {
      const overridden = ['form', 'formaction', 'formmethod', 'formenctype', 'formtarget', 'formnovalidate'].some((key) => attributes.has(key));
      ownerControls ||= overridden;
      parentForm?.controls.push({ name, attributes, overridden });
    }
    if (!voidTags.has(name)) stack.push({ name, desktop: desktop || stack.at(-1)?.desktop, guidanceHidden, closedDetails: name === 'details' && !attributes.has('open'), summarySeen: false, form });
  }
  // The stock generic scaffold renders one native language form on setup.
  // This exact shape is benign; arbitrary forms or extra controls are not.
  ownerControls ||= forms.length > 1 || forms.some((form) => {
    const { attributes, controls } = form;
    const locale = controls.filter((control) => control.name === 'select' && control.attributes.get('name') === 'locale' && !control.attributes.has('multiple'));
    const submit = controls.filter((control) => control.name === 'button' && control.attributes.get('type')?.toLowerCase() === 'submit' && !control.attributes.has('name'));
    return !form.closed || form.nested ||
      attributes.get('action') !== '/language' || attributes.get('method')?.toUpperCase() !== 'POST' ||
      ['target', 'enctype', 'novalidate', 'onsubmit'].some((key) => attributes.has(key)) ||
      controls.length !== 2 || locale.length !== 1 || submit.length !== 1 ||
      controls.some((control) => control.overridden);
  });
  // Inline elements do not introduce whitespace: pn<span>pm</span> is pnpm.
  const rendered = text.join('');
  return {
    ownerControls,
    // The command is lower case with a subcommand; a product may be called
    // "Generic SMRT App" or "smrt app".
    terminalCommand: /\b(?:pnpm|npm|npx)\s/i.test(rendered) || /\bsmrt\s+app\s+[a-z]/.test(rendered),
    desktopGuidance: desktopBranch && /reopen\s+(?:the\s+)?(?:desktop\s+)?app\b/i.test(desktopText.join('')),
    desktopBranch,
  };
}

export function assertDesktopPage(html, { setup = false } = {}) {
  const evidence = desktopPageEvidence(html);
  if (evidence.ownerControls || evidence.terminalCommand || (setup && !evidence.desktopGuidance)) {
    throw new Error('desktop page must offer reopen guidance without rendered terminal commands or owner setup controls');
  }
  return evidence;
}

/** The DLL a MinGW wrapper loads at start; it sits next to the executable. */
const WEBVIEW2_LOADER = 'WebView2Loader.dll';

/** Where each bundle part goes next to the copied wrapper. */
export function stagePlan({ productId, triple, windows }) {
  const suffix = windows ? '.exe' : '';
  return {
    sidecarFrom: `binaries/${productId}-node-${triple}${suffix}`,
    sidecarTo: `${productId}-node${suffix}`,
    resourcesFrom: 'resources',
  };
}

// ---------------------------------------------------------------------------
// Impure parts
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const options = { timeoutMs: 120_000, keep: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = () => {
      i += 1;
      if (argv[i] === undefined) throw new Error(`${flag} needs a value`);
      return argv[i];
    };
    if (flag === '--wrapper') options.wrapper = value();
    else if (flag === '--bundle') options.bundle = value();
    else if (flag === '--triple') options.triple = value();
    else if (flag === '--timeout-ms') options.timeoutMs = Number(value());
    else if (flag === '--keep') options.keep = true;
    else if (flag === '--installed') options.installed = true;
    else if (flag === '--identifier') options.identifier = value();
    else if (flag === '--cloud-origin') options.cloudOrigin = value();
    else if (flag === '--sidecar-only') options.sidecarOnly = true;
    else if (flag === '--probe-shell') options.probeShell = true;
    else if (flag === '--list-route') options.listRoute = value();
    else if (flag === '--record-route') options.recordRoute = value();
    else if (flag === '--record-json') options.recordJson = value();
    else if (flag === '--report') options.report = value();
    else if (flag === '--data-parent') options.dataParent = value();
    else if (flag === '--database-file') options.databaseFile = value();
    else if (flag === '--sign-out-route') options.signOutRoute = value();
    else throw new Error(`unknown argument ${flag}`);
  }
  for (const required of options.sidecarOnly ? ['bundle', 'triple', 'listRoute', 'dataParent'] : ['wrapper', 'bundle', 'triple']) {
    if (!options[required]) throw new Error(`--${required} is required`);
  }
  if (options.databaseFile && !/^[A-Za-z0-9_-]+\.(?:sqlite|db)$/.test(options.databaseFile)) throw new Error('--database-file must be a database basename');
  if (Boolean(options.recordRoute) !== Boolean(options.recordJson)) throw new Error('--record-route and --record-json must be used together');
  return options;
}

export function get(origin, path, headers = {}, timeout = 10_000) {
  return new Promise((resolveGet, rejectGet) => {
    const url = new URL(path, origin);
    const request = http.request(
      {
        host: '127.0.0.1',
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: { host: url.host, ...headers },
        timeout,
        // A reused keep-alive connection can be closed by a busy server's idle
        // timer before this request is read (ECONNRESET).
        agent: false,
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        // A body cut off after its headers never ends: settle on the close.
        response.on('error', rejectGet);
        response.on('close', () => rejectGet(new Error('the response was cut off')));
        response.on('end', () =>
          resolveGet({
            status: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    request.on('timeout', () => request.destroy(new Error('request timed out')));
    request.on('error', rejectGet);
    request.end();
  });
}

function listProcesses() {
  if (process.platform === 'win32') {
    const result = spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        'Get-CimInstance Win32_Process | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress',
      ],
      { encoding: 'utf8' },
    );
    return { text: result.stdout ?? '', format: 'json' };
  }
  const result = spawnSync('ps', ['-axo', 'pid=,args='], { encoding: 'utf8' });
  return { text: result.stdout ?? '', format: 'ps' };
}

async function waitFor(check, timeoutMs, what, pollMs = 500) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(pollMs);
  }
}

// Wait for the owned child before releasing files it may still hold.
export async function stopSmokeWrapper(child, {
  windows, force = false, run = spawnSync, wait = waitFor,
}) {
  if (!child?.pid) return;
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  if (exited()) return;
  let taskkillFailure;
  if (windows) {
    const { error, status, signal } = run('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      timeout: 10_000,
      windowsHide: true,
    });
    if (error || status !== 0) {
      taskkillFailure = error?.code ?? status ?? signal ?? 'unknown';
    }
  } else {
    child.kill(force ? 'SIGKILL' : 'SIGTERM');
  }
  // A taskkill warning does not establish whether the owned wrapper exited.
  // The normal quit path audits leftover bundle processes after this wait.
  try {
    await wait(exited, 30_000, 'the wrapper to exit');
  } catch (error) {
    if (taskkillFailure === undefined) throw error;
    throw new Error(`could not terminate the wrapper process tree (taskkill: ${taskkillFailure})`, { cause: error });
  }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

// Keep operations and cleanup failures in order, including across nested cleanup.
export async function withSmokeCleanup(run, steps) {
  const failures = [];
  let result;
  try {
    result = await run();
  } catch (error) {
    failures.push(error);
  }
  for (const [name, action] of steps) {
    try {
      await action();
    } catch (error) {
      failures.push(new Error(`cleanup (${name}): ${errorMessage(error)}`, { cause: error }));
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, errorMessage(failures[0]));
  return result;
}

export function smokeFailureMessages(error) {
  return error instanceof AggregateError
    ? error.errors.flatMap(smokeFailureMessages)
    : [redact(errorMessage(error), [])];
}

function readIfExists(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

/** Read the sidecar's committed selection from this smoke run's owned tree. */
// Closed sets, mirroring app-shell's `WorkerModeInfo` (worker-select.ts): a
// value outside them is never echoed, whatever the health body says.
const WORKER_MODES = new Set(['bundle', 'source', 'auto']);
const WORKER_REASONS = new Set([
  'missing',
  'manifest-invalid',
  'version-mismatch',
  'digest-mismatch',
  'default',
  'requested',
  'verified',
  'host-supplied',
]);

/**
 * smrt#6349: when the sidecar manifest selects `SMRT_APP_SHELL_WORKER=auto`
 * (the bundler's `worker_bundle` stage ran), the app shell must report the
 * split bundle in its health body. A fallback (`mode=source`, any reason) or
 * a missing field fails the smoke. Returns the line to log, or `undefined`
 * when the bundle did not opt in. Only members of the closed sets above are
 * echoed; anything else prints the fixed token `unrecognized`.
 */
export function assertWorkerMode(manifest, healthBody) {
  if (manifest?.env?.SMRT_APP_SHELL_WORKER !== 'auto') return undefined;
  let info;
  try {
    info = JSON.parse(healthBody)?.workerMode;
  } catch {
    info = undefined;
  }
  const word = (value, allowed) =>
    value === undefined || value === null
      ? 'missing'
      : typeof value === 'string' && allowed.has(value)
        ? value
        : 'unrecognized';
  const mode = word(info?.mode, WORKER_MODES);
  const reason = word(info?.reason, WORKER_REASONS);
  if (mode !== 'bundle') {
    throw new Error(
      `the app shell did not boot its worker bundle (mode=${mode} reason=${reason})`,
    );
  }
  return `worker mode=bundle reason=${reason}`;
}

/** Whether a health body carries a `workerMode` field of any shape. */
export function reportsWorkerMode(healthBody) {
  try {
    const info = JSON.parse(healthBody)?.workerMode;
    return info !== undefined && info !== null;
  } catch {
    return false;
  }
}

/**
 * The source of the shell probe: it serves the packaged app shell's embedded
 * request handler on the loopback `PORT`, exactly as a product's sidecar entry
 * does for its shell host, and nothing else. It is written into the app
 * directory it is run from (the smoke's own staged copy, or the bundle under
 * test for `--sidecar-only`) so the bare import resolves from the packaged
 * `node_modules`, and removed again when the probe stops.
 */
export const SHELL_PROBE_SOURCE = `import { createServer } from 'node:http';
const { handler } = await import('@happyvertical/smrt-app-shell/embed');
createServer((req, res) => handler(req, res)).listen(Number(process.env.PORT), '127.0.0.1');
`;

/**
 * smrt#6349: decide whether a worker-bundle product (manifest
 * SMRT_APP_SHELL_WORKER=auto) really boots its worker bundle. Returns the
 * lines to log, or `undefined` when the bundle did not opt in.
 *
 *  - The host reports `workerMode` (the app shell): judged on its own body.
 *  - The host does not (a product whose default profile is not the shell):
 *    `probeShell()` starts the packaged shell and returns its health body,
 *    which is judged the same way. A probe that throws fails the smoke: a
 *    bundle that was built but cannot be shown to boot is not evidence.
 *  - `forceProbe` runs the probe even when the host reports.
 */
export async function verifyWorkerMode({ manifest, healthBody, probeShell, forceProbe = false }) {
  if (manifest?.env?.SMRT_APP_SHELL_WORKER !== 'auto') return undefined;
  const lines = [];
  const reported = reportsWorkerMode(healthBody);
  if (reported) lines.push(assertWorkerMode(manifest, healthBody));
  if (!reported || forceProbe) {
    let probeBody;
    try {
      probeBody = await probeShell();
    } catch (error) {
      throw new Error(
        `the packaged app shell could not be probed${reported ? '' : ' (the host does not report its worker mode)'}: ${error instanceof Error ? error.message : 'failed'}`,
      );
    }
    lines.push(`${assertWorkerMode(manifest, probeBody)} (packaged app shell probe)`);
  }
  return lines;
}

/** Where the app shell mounts its owner link, whatever the product's route. */
const SHELL_OWNER_LINK_ROUTE = '/api/_runtime/owner-link';

/**
 * Sign in to the app shell at `origin` through its owner link, as the wrapper
 * window does, and follow `/` to a page that answers 200. A healthy shell can
 * still fail here: its own database first opens on a signed-in page
 * (smrt#6484). Returns the line to log. No message carries the secret or a
 * cookie value.
 */
export async function verifySignedInPage({ origin, secret, timeoutMs = 60_000 }) {
  const claim = await get(origin, `${SHELL_OWNER_LINK_ROUTE}?launch=${secret}`, {}, timeoutMs);
  const cookie = [claim.headers['set-cookie'] ?? []].flat().map((value) => value.split(';')[0]).join('; ');
  if (claim.status !== 302 || !cookie) {
    throw new Error(`the owner link did not sign in (${claim.status})`);
  }
  const secrets = [secret, ...cookie.split('; ').map((pair) => pair.slice(pair.indexOf('=') + 1))];
  const shown = (value) => redact(value.split('?')[0], secrets);
  const answered = ({ status, body }) => {
    const title = redact(/<title>([^<]*)<\/title>/i.exec(body)?.[1] ?? '', secrets).slice(0, 200);
    return `answered ${status}${title ? `: ${title}` : ''}`;
  };
  // A signed-out visitor can get a 200 too; only an owner is sent on from /setup.
  const setup = await get(origin, '/setup', { cookie, accept: 'text/html' }, timeoutMs);
  if (setup.status !== 303) throw new Error(`the owner session was not accepted (/setup ${answered(setup)})`);
  let path = '/';
  for (let hops = 0; hops <= 5; hops += 1) {
    const page = await get(origin, path, { cookie, accept: 'text/html' }, timeoutMs);
    if (page.status === 200) return `signed-in page: 200 (${shown(path)})`;
    const failure = `the signed-in page ${shown(path)} ${answered(page)}`;
    if (![302, 303, 307, 308].includes(page.status) || !page.headers.location) throw new Error(failure);
    const next = new URL(page.headers.location, new URL(path, origin));
    if (next.origin !== origin || next.pathname === '/setup') {
      throw new Error(`${failure} and led back to setup or outside the app`);
    }
    path = `${next.pathname}${next.search}`;
  }
  throw new Error('the signed-in page redirected too many times');
}

/**
 * The directory whose `node_modules` holds the packaged app shell: the entry
 * point's own directory or the nearest ancestor up to the sidecar's working
 * directory. Throws when the bundle carries no shell.
 */
export function locateShellApp(workingDirectory, manifest) {
  const entry = resolve(workingDirectory, manifest?.args?.[0] ?? '.');
  const root = resolve(workingDirectory);
  let directory = dirname(entry);
  for (;;) {
    if (existsSync(join(directory, 'node_modules', '@happyvertical', 'smrt-app-shell', 'package.json'))) {
      return directory;
    }
    if (directory === root || directory === dirname(directory)) {
      throw new Error('the bundle carries no packaged app shell');
    }
    directory = dirname(directory);
  }
}

/**
 * Start the packaged app shell on its own, from the packaged runtime and the
 * manifest's own environment, in an owned scratch tree, open a signed-in page
 * and return the body of its health route. Never touches the real user profile
 * or data directory.
 */
export async function probeShellWorker({ manifest, command, workingDirectory, timeoutMs = 120000 }) {
  const appDirectory = locateShellApp(workingDirectory, manifest);
  // `.native` expands 8.3 short names (RUNNER~1): the app runtime refuses a
  // data root spelled with one.
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'wp-')));
  const probe = join(appDirectory, '.smrt-shell-probe.mjs');
  let child;
  try {
    writeFileSync(probe, SHELL_PROBE_SOURCE);
    const port = await freeLoopbackPort();
    const secret = randomBytes(32).toString('hex');
    // What the wrapper gives the sidecar: this process's environment (Windows
    // needs SystemRoot and friends for the runtime's PowerShell ACL check),
    // the manifest's own environment and the loopback variables, in an owned
    // home. The desktop keychain variable is never set, so the probe never
    // touches the real OS keychain.
    const env = {
      ...process.env,
      ...manifest.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      ORIGIN: `http://127.0.0.1:${port}`,
      SMRT_DATA_DIR: join(scratch, 'data'),
      SMRT_DESKTOP_OWNER_LINK_SECRET: secret,
      SMRT_FORBIDDEN_STATE_BASES: process.env.SMRT_FORBIDDEN_STATE_BASES,
      HOME: scratch,
      USERPROFILE: scratch,
      XDG_STATE_HOME: join(scratch, '.local', 'state'),
      LOCALAPPDATA: join(scratch, 'AppData', 'Local'),
      APPDATA: join(scratch, 'AppData', 'Roaming'),
    };
    delete env.SMRT_DESKTOP_KEYCHAIN;
    // As `installIsolatedHome` does: the runtime's Windows state root lives
    // under LOCALAPPDATA, which must exist for its ACL inspection.
    for (const directory of [env.LOCALAPPDATA, env.APPDATA]) mkdirSync(directory, { recursive: true, mode: 0o700 });
    for (const name of Object.keys(env)) if (env[name] === undefined) delete env[name];
    child = spawn(command, [probe], { cwd: realpathSync.native(workingDirectory), env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let stderrTail = '';
    createInterface({ input: child.stderr }).on('line', (line) => {
      stderrTail = boundedTail(`${stderrTail}${redactSecrets(line)}\n`, 3000);
    });
    let exited = false;
    child.on('exit', () => { exited = true; });
    let spawnError;
    child.on('error', (error) => { spawnError = error; });
    const origin = `http://127.0.0.1:${port}`;
    const health = await waitFor(async () => {
      if (spawnError) throw new Error('the probed app shell could not start');
      if (exited) throw new Error(`the probed app shell exited before health${stderrTail ? `: ${stderrTail.trim()}` : ''}`);
      try {
        const response = await get(origin, manifest.healthRoute);
        return response.status === 200 ? response : undefined;
      } catch {
        return undefined;
      }
    }, timeoutMs, 'the probed app shell health', 250);
    console.log(`${await verifySignedInPage({ origin, secret })} (packaged app shell probe)`);
    return health.body;
  } finally {
    if (child) await stopSmokeWrapper(child, { windows: process.platform === 'win32', force: true }).catch(() => {});
    rmSync(probe, { force: true });
    await rm(scratch, REMOVE).catch(() => {});
  }
}

function freeLoopbackPort() {
  return new Promise((resolvePort, rejectPort) => {
    const server = net.createServer();
    server.once('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

export function smokeRuntimeDirectory(legacy, manifest) {
  const legacyName = basename(legacy);
  const marker = join(dirname(legacy), `.${legacyName}-profile-v1.json`);
  const stat = lstatSync(marker, { throwIfNoEntry: false });
  // Products that do not opt in retain the original manifest path.
  if (!stat) return legacy;
  const invalid = new Error('the desktop profile choice or its database is invalid');
  if (!stat.isFile() || stat.size > 512) throw invalid;
  const contents = readFileSync(marker, 'utf8');
  let choice;
  try {
    choice = JSON.parse(contents);
  } catch {
    throw invalid;
  }
  if (!choice || typeof choice !== 'object') throw invalid;
  const { version, appId, newName, profile } = choice;
  if (
    version !== 1 ||
    typeof appId !== 'string' ||
    appId !== manifest.env?.SMRT_APP_ID ||
    choice.legacyName !== legacyName ||
    typeof newName !== 'string' ||
    !/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$/.test(newName) ||
    newName.endsWith('.') ||
    /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(newName) ||
    newName.toLowerCase() === legacyName.toLowerCase() ||
    (profile !== 'legacy' && profile !== 'new') ||
    contents !== `${JSON.stringify({ version, appId, legacyName, newName, profile })}\n`
  ) {
    throw invalid;
  }
  const active = profile === 'legacy' ? legacy : join(dirname(legacy), newName);
  if (!lstatSync(join(active, 'application.sqlite'), { throwIfNoEntry: false })?.isFile()) {
    throw invalid;
  }
  return active;
}

function directoryHasFiles(dir) {
  try {
    return readdirSync(dir, { recursive: true }).length > 0;
  } catch {
    return false;
  }
}

async function verifyModelBankSmoke(manifest, dataDirectory, phase, timeoutMs) {
  if (!manifest.args.includes('app/model-bank-smoke.mjs')) return;
  const marker = join(dataDirectory, 'model-bank-smoke-result.json');
  await waitFor(() => {
    try { return JSON.parse(readIfExists(marker)).phase === phase; }
    catch { return false; }
  }, timeoutMs, `the model bank fixture to report ${phase}`);
  console.log(`model bank fixture: ${phase}`);
}

/** Exercise the actual manifest/executable without a display or vendor calls. */
export async function smokeSidecar(options) {
  const { buildSidecarEnv } = await import('../../dist/index.js');
  const { createNodeMeasureSeams, stopMeasuredProcess } = await import('../../dist/bundler.js');
  const seams = createNodeMeasureSeams();
  const bundle = resolve(options.bundle);
  const report = JSON.parse(readFileSync(join(bundle, 'bundle-report.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(join(bundle, 'resources/sidecar-manifest.json'), 'utf8'));
  const resources = join(bundle, 'resources');
  const plan = stagePlan({ productId: report.product.productId, triple: options.triple, windows: process.platform === 'win32' });
  mkdirSync(options.dataParent, { recursive: true, mode: 0o700 });
  const scratch = realpathSync(mkdtempSync(join(options.dataParent, 'sidecar-smoke-')));
  const data = join(scratch, 'data');
  const results = [];
  let recordId;
  let child;
  let failure;
  try {
    for (let run = 0; run < 2; run += 1) {
      const port = await seams.freePort();
      if (port <= 4900) throw new Error('the free port must be above 4900');
      const secret = randomBytes(32).toString('hex');
      const origin = `http://127.0.0.1:${port}`;
      const env = buildSidecarEnv(manifest, { port, dataDirectory: data, ownerLinkSecret: secret }, {});
      // Keep custody state and CLI detection in the owned smoke tree on every OS.
      env.SMRT_FORBIDDEN_STATE_BASES = process.env.SMRT_FORBIDDEN_STATE_BASES;
      env.HOME = scratch;
      env.USERPROFILE = scratch;
      env.XDG_STATE_HOME = join(scratch, '.local', 'state');
      env.LOCALAPPDATA = join(scratch, 'AppData', 'Local');
      env.APPDATA = join(scratch, 'AppData', 'Roaming');
      env.PATH = process.env.PATH;
      const started = seams.now();
      child = seams.spawn({ command: join(bundle, plan.sidecarFrom), args: manifest.args, cwd: manifest.workingDirectory === 'app' ? join(resources, 'app') : resources, env });
      let exited = false;
      child.exit.then(() => { exited = true; });
      await waitFor(async () => {
        if (exited) throw new Error('packaged sidecar exited before health');
        return (await seams.health(`${origin}${manifest.healthRoute}`, 500)) === 200;
      }, options.timeoutMs ?? 120000, 'packaged sidecar health', 20);
      const firstHttpMs = seams.now() - started;
      let workerMode;
      if (manifest.env?.SMRT_APP_SHELL_WORKER === 'auto') {
        let body;
        try {
          body = await (await fetch(`${origin}${manifest.healthRoute}`, { signal: AbortSignal.timeout(30000) })).text();
        } catch {
          throw new Error('packaged sidecar request failed');
        }
        const lines = await verifyWorkerMode({
          manifest,
          healthBody: body,
          forceProbe: options.probeShell,
          probeShell: () => probeShellWorker({
            manifest,
            command: join(bundle, plan.sidecarFrom),
            workingDirectory: manifest.workingDirectory === 'app' ? join(resources, 'app') : resources,
            timeoutMs: options.timeoutMs,
          }),
        });
        for (const line of lines) console.log(line);
        workerMode = 'bundle';
      }
      const activeData = smokeRuntimeDirectory(data, manifest);
      await verifyModelBankSmoke(
        manifest, activeData, run === 0 ? 'installed' : 'removed-after-restart',
        options.timeoutMs ?? 120000,
      );
      let tableCount;
      if (options.databaseFile) {
        const { DatabaseSync } = await import('node:sqlite');
        const database = new DatabaseSync(join(activeData, options.databaseFile), { readOnly: true });
        try {
          tableCount = Number(database.prepare("SELECT count(*) AS count FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'").get().count);
        } finally { database.close(); }
      }
      const request = async (path, init = {}) => {
        try {
          return await fetch(`${origin}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(30000), ...init });
        } catch {
          throw new Error('packaged sidecar request failed');
        }
      };
      const signedOut = await request('/setup');
      const signedOutHtml = await signedOut.text();
      if (signedOut.status !== 200) throw new Error('desktop signed-out page must answer 200');
      assertDesktopPage(signedOutHtml, { setup: true });
      if ((await request(manifest.ownerClaimRoute)).status !== 403) throw new Error('owner link accepted a missing secret');
      const owner = await request(`${manifest.ownerClaimRoute}?launch=${secret}`);
      if (owner.status !== 302) throw new Error('owner link did not sign in');
      const cookie = owner.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
      if (!cookie) throw new Error('owner session cookie missing');
      const headers = { cookie };
      if ((await request('/setup', { headers })).status !== 303) throw new Error('owner remained on setup after launch sign-in');
      let landing = await request('/', { headers });
      for (let redirects = 0; redirects < 5 && [302, 303, 307, 308].includes(landing.status); redirects += 1) {
        const location = landing.headers.get('location');
        if (!location || new URL(location, origin).origin !== origin || new URL(location, origin).pathname === '/setup') throw new Error('owner launch redirected back to setup or outside the app');
        landing = await request(new URL(location, origin).pathname + new URL(location, origin).search, { headers });
      }
      if (landing.status !== 200 || desktopPageEvidence(await landing.text()).desktopBranch) throw new Error('owner did not reach the app after launch');
      const interactionChecks = await options.verify?.({
        run: run + 1,
        dataDirectory: activeData,
        request: (path, init = {}) => request(path, { ...init, headers: { ...headers, origin, ...init.headers } }),
      });
      const list = await request(options.listRoute, { headers });
      if (list.status !== 200) throw new Error('authenticated REST list failed');
      await list.arrayBuffer();
      if (options.recordRoute) {
        if (run === 0) {
          const created = await request(options.recordRoute, { method: 'POST', headers: { ...headers, 'content-type': 'application/json', origin }, body: options.recordJson });
          if (![200, 201].includes(created.status)) throw new Error(`persistence probe create failed (${created.status})`);
          const body = await created.json();
          recordId = body.data?.id ?? body.id;
          if (typeof recordId !== 'string') throw new Error('persistence probe id missing');
        } else {
          const persisted = await request(`${options.recordRoute}/${encodeURIComponent(recordId)}`, { headers });
          if (persisted.status !== 200) throw new Error('record was lost after relaunch');
          const body = await persisted.json();
          if ((body.data?.id ?? body.id) !== recordId) throw new Error('relaunch returned a different record');
        }
      }
      await sleep(5000);
      const rss = spawnSync('ps', ['-o', 'rss=', '-p', String(child.pid)], { encoding: 'utf8' });
      if (run === 0 && options.signOutRoute) {
        const signedOut = await request(options.signOutRoute, { method: 'POST', headers: { ...headers, origin } });
        if (![204, 303].includes(signedOut.status)) throw new Error('owner sign-out failed');
        const setup = await request('/setup', { headers });
        if (setup.status !== 200) throw new Error('signed-out owner did not receive reopen guidance');
        assertDesktopPage(await setup.text(), { setup: true });
        if (![401, 403, 404].includes((await request(options.listRoute, { headers })).status)) throw new Error('signed-out session retained REST access');
      }
      results.push({ run: run + 1, firstHttpMs: Math.round(firstHttpMs), idleRssKiB: Number(rss.stdout.trim()), tableCount, health: 200, ownerSession: true, restList: 200, signedOutReopen: true, launchReachedApp: true, ...(workerMode ? { workerMode } : {}), ...(run === 0 && options.signOutRoute ? { signedOutSessionRevoked: true } : {}), ...(interactionChecks ? { interactionChecks } : {}) });
      await stopMeasuredProcess(child, seams, 10000);
      const exitInfo = await child.exit;
      if (exitInfo?.signal === 'SIGKILL' || !(exitInfo?.code === 0 || exitInfo?.signal === 'SIGTERM')) throw new Error('sidecar did not shut down gracefully');
      child = undefined;
      if ((await seams.health(`${origin}${manifest.healthRoute}`, 500)) !== undefined) throw new Error('sidecar still responds after shutdown');
    }
  } catch (error) {
    failure = error;
  }
  const cleanup = [['packaged sidecar', () => child && stopMeasuredProcess(child, seams, 10000)]];
  if (!options.keep) cleanup.push(['sidecar scratch directory', () => rm(scratch, REMOVE)]);
  await withSmokeCleanup(() => {
    if (failure !== undefined) throw failure;
  }, cleanup);
  const result = { target: options.triple, runs: results, cleanShutdown: true, persistedRecord: Boolean(recordId), firstWindowMs: null };
  if (options.report) writeFileSync(options.report, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  return result;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.sidecarOnly) return smokeSidecar(options);
  const windows = process.platform === 'win32';
  const bundle = resolve(options.bundle);
  const report = JSON.parse(readFileSync(join(bundle, 'bundle-report.json'), 'utf8'));
  const productId = report.product.productId;
  const manifest = JSON.parse(
    readFileSync(join(bundle, 'resources', 'sidecar-manifest.json'), 'utf8'),
  );
  const tauriConfig = JSON.parse(readFileSync(join(wrapperDir, 'tauri.conf.json'), 'utf8'));
  const identifier = wrapperIdentifier(tauriConfig.identifier, options.identifier);

  const dataRoot = appLocalDataDir({
    platform: process.platform,
    env: process.env,
    home: homedir(),
    identifier,
  });
  if (existsSync(dataRoot)) {
    throw new Error(
      `the wrapper data directory already exists (${dataRoot}); the smoke needs a first run from an empty one`,
    );
  }

  // The wrapper looks for the sidecar and the resources next to itself.
  const stage = realpathSync(
    options.installed
      ? dirname(resolve(options.wrapper))
      : mkdtempSync(join(tmpdir(), 'smrt-launch-smoke-')),
  );
  const plan = stagePlan({ productId, triple: options.triple, windows });
  const runDir = options.installed ? stage : join(stage, ...STAGE_RUN_DIR);
  const wrapperExe = join(
    runDir,
    options.installed ? basename(options.wrapper) : `smrt-desktop-wrapper${windows ? '.exe' : ''}`,
  );

  const logRoot = appLogDir({ platform: process.platform, env: process.env, home: homedir(), identifier });
  const logPath = join(logRoot, 'supervisor.log');
  const secrets = [];
  let stderrTail = '';
  let child;
  let failure;
  try {
    if (!options.installed) {
      mkdirSync(runDir, { recursive: true });
      writeFileSync(join(runDir, CARGO_LOCK), '');
      copyFileSync(resolve(options.wrapper), wrapperExe);
      if (windows) {
        copyFileSync(join(dirname(resolve(options.wrapper)), WEBVIEW2_LOADER), join(runDir, WEBVIEW2_LOADER));
      }
      cpSync(join(bundle, plan.resourcesFrom), runDir, { recursive: true });
      copyFileSync(join(bundle, plan.sidecarFrom), join(runDir, plan.sidecarTo));
    }
    if (!windows && !options.installed) {
      // Artifact transfer drops permission bits.
      chmodSync(wrapperExe, 0o755);
      chmodSync(join(runDir, plan.sidecarTo), 0o755);
    }
    child = spawn(wrapperExe, [], {
      cwd: runDir,
      env: { ...process.env, RUST_BACKTRACE: '1' },
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    // The wrapper prints one line to stderr when it cannot start at all.
    // Redact complete lines before bounding: a pipe chunk may split a token.
    createInterface({ input: child.stderr }).on('line', (line) => {
      stderrTail = boundedTail(`${stderrTail}${redact(line, secrets)}\n`, 4000);
    });
    let spawnError;
    child.on('error', (error) => { spawnError = error; });
    let exited = null;
    child.on('exit', (code, signal) => {
      exited = { code, signal };
    });

    const origin = await waitFor(() => {
      if (spawnError) throw spawnError;
      if (exited) throw new Error('the wrapper exited before the sidecar was ready');
      return parseReadyOrigin(readIfExists(logPath));
    }, options.timeoutMs, 'the sidecar to report ready in the wrapper log');
    console.log('sidecar ready on the loopback origin');

    // The first health answer can be slow on a cold Windows runner (the app
    // runtime inspects custody through PowerShell on a request), after the
    // wrapper's own probe already saw it: retry with a longer per-request
    // timeout until the smoke's own deadline instead of failing on one 10 s read.
    const health = await waitFor(
      () => get(origin, manifest.healthRoute, {}, 60_000).catch(() => undefined),
      options.timeoutMs,
      'the health route to answer',
      500,
    );
    if (health.status !== 200) throw new Error(`health answered ${health.status}`);
    console.log('health: 200 from the companion');
    const workerLines = await verifyWorkerMode({
      manifest,
      healthBody: health.body,
      forceProbe: options.probeShell,
      probeShell: () => probeShellWorker({
        manifest,
        command: join(runDir, plan.sidecarTo),
        workingDirectory: manifest.workingDirectory === 'app' ? join(runDir, 'app') : runDir,
        timeoutMs: options.timeoutMs,
      }),
    });
    for (const line of workerLines ?? []) console.log(line);

    if (options.cloudOrigin) {
      const expectedLine = `window mode=cloud origin=${options.cloudOrigin}`;
      await waitFor(
        () => readIfExists(logPath).split(/\r?\n/).some((line) => line.endsWith(` ${expectedLine}`)),
        30_000,
        'the cloud window initialization line in the wrapper log',
      );
      if (parseWindowLine(readIfExists(logPath))) {
        throw new Error('cloud mode opened a loopback owner window');
      }
      console.log('cloud window initialized at the configured HTTPS origin');
    } else {
      const window = await waitFor(
        () => parseWindowLine(readIfExists(logPath)),
        30_000,
        'the window line in the wrapper log',
      );
      const expectedRoute = manifest.ownerClaimRoute;
      if (window.origin !== origin || window.route !== expectedRoute) {
        throw new Error('the window did not open on origin + ownerClaimRoute');
      }
      console.log(`window opened on origin + ${expectedRoute}`);

      const dataDir = smokeRuntimeDirectory(join(dataRoot, manifest.dataDirectory), manifest);
      if (!directoryHasFiles(dataDir)) {
        throw new Error('the data directory is empty: the app created nothing');
      }
      console.log('data directory created and not empty');
      await verifyModelBankSmoke(manifest, dataDir, 'installed', options.timeoutMs);

      // This script is not the wrapper window, so it has no launch secret: the
      // owner link must refuse it, whatever else about the request is valid.
      const link = await get(origin, expectedRoute);
      if (link.status !== 403 || link.headers.location || link.body !== '') {
        throw new Error(
          `the owner link without the launch secret answered ${link.status}, expected an empty 403`,
        );
      }
      console.log('owner link: 403 without the launch secret');

      const wrong = await get(origin, `${expectedRoute}?launch=${'0'.repeat(64)}`);
      if (wrong.status !== 403 || wrong.headers.location || wrong.body !== '') {
        throw new Error(`a wrong launch secret got ${wrong.status} from the owner link`);
      }
      console.log('owner link: 403 for a wrong launch secret');

      const foreign = await get(origin, expectedRoute, { host: 'evil.example' });
      if (foreign.status !== 403) {
        throw new Error(`a foreign Host got ${foreign.status} from the owner link`);
      }
      console.log('owner link: 403 for a foreign Host');

      // The window signs the owner in on its own (the owner link creates the
      // owner and a session; a person never fills in a form), so a visitor
      // without a session sees no owner form and no terminal command, only the
      // "quit and reopen" wording. This script has no session, so it can only
      // observe those two pages, not the signed-in shell.
      const setup = await get(origin, '/setup');
      if (setup.status !== 200) throw new Error(`/setup answered ${setup.status}`);
      assertDesktopPage(setup.body, { setup: true });
      console.log('setup page: 200, no owner form and no terminal command');

      // A cookbook-template app sends a signed-out `/` to `/setup`, which was
      // just checked above; an app that answers 200 must pass the same page
      // check. Either way nothing may show a terminal command (smrt#5764).
      const home = await get(origin, '/');
      if (isSetupRedirect(home)) {
        console.log('home page: redirects to /setup, which was checked above');
      } else if (home.status === 200) {
        assertDesktopPage(home.body);
        console.log('home page: 200, no terminal command');
      } else {
        throw new Error(
          `/ answered ${home.status}${home.headers.location ? ` to ${home.headers.location}` : ''}: expected 200 or a redirect to /setup, and no terminal command under the desktop wrapper`,
        );
      }
    }
    const log = readIfExists(logPath);
    if (containsLaunchSecretShape(log) || /launch=|token=/.test(log)) {
      throw new Error('the wrapper log holds a secret');
    }
    console.log('wrapper log holds no secret');

    // Quit. POSIX: the signal the wrapper turns into an orderly quit. Windows
    // has no portable graceful signal for a GUI process, so the tree is ended
    // and only "nothing left running" is checked there.
    await stopSmokeWrapper(child, { windows });
    if (!windows && exited.code !== 0) {
      throw new Error(`the wrapper exited with ${exited.code ?? exited.signal} after SIGTERM`);
    }
    console.log(windows ? 'wrapper ended (forced on Windows)' : 'wrapper quit cleanly');

    await sleep(1000);
    const listing = listProcesses();
    // This script's own command line names an installed wrapper's directory.
    const left = processesUnder(listing.text, stage, listing.format).filter(
      (pid) => Number(pid) !== process.pid,
    );
    if (left.length > 0) {
      for (const pid of left) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // already gone
        }
      }
      throw new Error(`${left.length} process(es) of the bundle are still running`);
    }
    console.log('no sidecar process left');
  } catch (error) {
    failure = error;
    const log = readIfExists(logPath);
    if (log) console.error(`--- wrapper log tail ---\n${boundedTail(redact(log, secrets), 8192)}`);
    if (stderrTail) {
      console.error(`--- wrapper stderr ---\n${redact(stderrTail, secrets)}`);
    }
  }

  const cleanup = [['wrapper process', () => stopSmokeWrapper(child, { windows, force: true })]];
  if (!options.keep) {
    cleanup.push(
      ...(options.installed ? [] : [['staged bundle', () => rm(stage, REMOVE)]]),
      ['app data directory', () => rm(dataRoot, REMOVE)],
      ['app log directory', () => rm(logRoot, REMOVE)],
    );
  }
  return withSmokeCleanup(() => {
    if (failure !== undefined) throw failure;
    return basename(stage);
  }, cleanup);
}

/** Compares real paths: pnpm calls this file through a symlink (smrt#6422). */
function isEntryPoint() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // no script argument, or not a file
  }
}

if (isEntryPoint()) {
  // The wrapper derives OS data/log paths too, before it starts its sidecar.
  // Even --keep never retains the temporary home or one-time owner links.
  let disposeTestHome;
  withSmokeCleanup(async () => {
    const macKeychain = process.platform === 'darwin' && process.env.SMRT_SMOKE_MACOS_KEYCHAIN === '1';
    delete process.env.SMRT_SMOKE_MACOS_KEYCHAIN;
    disposeTestHome = installIsolatedHome({ macKeychain });
    return main();
  }, [['isolated home', () => disposeTestHome?.()]]).then((result) => {
    if (typeof result === 'string') console.log(`launch-smoke: ok (${result})`);
  }).catch((error) => {
    for (const message of smokeFailureMessages(error)) console.error(`launch-smoke: ${message}`);
    process.exit(1);
  });
}
