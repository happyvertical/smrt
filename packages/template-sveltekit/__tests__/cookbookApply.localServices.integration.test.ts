// The built app, as the desktop runs it: `node build/index.js`, started again
// whenever it ends. A backup made on one computer is restored from first run on
// another, and a phone pairs with the built app. No outside connection is made.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { request as secureRequest } from 'node:https';
import { type AddressInfo, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BackupState, FoundBackups } from '@happyvertical/smrt-types';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { applyCookbook } from '../../cli/src/commands/cookbook/apply.js';
import { resolveRecipeIndex } from '../../cli/src/commands/cookbook/recipe-index.js';
import {
  parseForResolution,
  validateCookbookText,
} from '../../cli/src/commands/cookbook/validate.js';
import { testHomeEnvironment } from '../../vitest/src/test-home.js';

const repository = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const guard = fileURLToPath(
  new URL('./support/networkGuard.mjs', import.meta.url),
);
const SECRET = 'fixture-launch-secret-never-published';

let temp: string;
let root: string;
beforeAll(async () => {
  temp = realpathSync(mkdtempSync(join(tmpdir(), 'smrt-built-services-')));
  root = join(temp, 'app');
  const text = readFileSync(
    join(
      repository,
      'packages/template-sveltekit/fixtures/native-stock-market/smrt.cookbook.json',
    ),
    'utf8',
  );
  const index = await resolveRecipeIndex(parseForResolution(text), {
    dir: repository,
    registry: false,
  });
  const report = validateCookbookText(text, index);
  if (!report.cookbook) throw new Error('Fixture validation failed');
  vi.stubEnv('SMRT_ROOT', repository);
  // Installs from the checkout and builds, as the CLI does for a person.
  applyCookbook({
    cookbook: report.cookbook,
    packages: report.packages,
    hostedModels: report.hostedModels,
    runtimeComposition: true,
    dir: root,
    cliVersion: JSON.parse(
      readFileSync(join(repository, 'packages/cli/package.json'), 'utf8'),
    ).version,
    installOutput: 'stderr',
  });
  vi.unstubAllEnvs();
  // The bundled lists and forms, as a product turns them on.
  const file = join(root, 'package.json');
  writeFileSync(
    file,
    JSON.stringify({
      ...JSON.parse(readFileSync(file, 'utf8')),
      smrtNativeProfile: 'stock-market',
    }),
  );
  // Not `pnpm build`: it would install again, without the checkout's packages.
  execFileSync(
    process.execPath,
    [join(root, 'node_modules/vite/bin/vite.js'), 'build'],
    { cwd: root, stdio: 'pipe' },
  );
});
const computers = new Set<Computer>();
afterEach(async () => {
  for (const computer of computers) await computer.quit();
  computers.clear();
});
afterAll(() => rmSync(temp, { recursive: true, force: true }));

const freePort = () =>
  new Promise<number>((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => done(port));
    });
  });

/** One computer with the app: its own data, and a wrapper that restarts it. */
class Computer {
  starts = 0;
  output = '';
  #child: ChildProcess | undefined;
  #quitting = false;
  #cookie = '';
  private constructor(
    readonly port: number,
    readonly phonePort: number,
    readonly data: string,
    readonly network: string,
  ) {}

  static async open(name: string) {
    const at = join(temp, name);
    mkdirSync(at);
    const computer = new Computer(
      await freePort(),
      await freePort(),
      join(at, 'data'),
      join(at, 'network.log'),
    );
    writeFileSync(computer.network, '');
    computers.add(computer);
    computer.#start();
    await computer.signIn();
    return computer;
  }

  get origin() {
    return `http://127.0.0.1:${this.port}`;
  }

  #start() {
    this.starts += 1;
    const child = spawn(process.execPath, ['build/index.js'], {
      cwd: root,
      // biome-ignore-start lint/style/useNamingConvention: environment variable names.
      env: {
        PATH: process.env.PATH,
        ...testHomeEnvironment(),
        NODE_ENV: 'production',
        NODE_OPTIONS: `--import=${guard}`,
        TRICIA_NET_GUARD_LOG: this.network,
        SMRT_RUNTIME_PROFILE: 'local',
        SMRT_DATA_DIR: this.data,
        SMRT_DESKTOP_OWNER_LINK_SECRET: SECRET,
        SMRT_APP_SHELL_PHONE_PORT: String(this.phonePort),
        HOST: '127.0.0.1',
        PORT: String(this.port),
        ORIGIN: this.origin,
      },
      // biome-ignore-end lint/style/useNamingConvention: environment variable names.
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.#child = child;
    const keep = (chunk: Buffer) => (this.output += chunk.toString());
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.once('exit', () => {
      if (!this.#quitting) this.#start();
    });
  }

  async signIn() {
    const claimed = await vi.waitFor(
      () =>
        fetch(`${this.origin}/api/_runtime/owner-link?launch=${SECRET}`, {
          redirect: 'manual',
        }),
      { timeout: 60_000, interval: 250 },
    );
    expect(claimed.status, this.output).toBe(302);
    this.#cookie = claimed.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
  }

  ask(path: string, method = 'GET', body?: unknown) {
    return fetch(this.origin + path, {
      method,
      redirect: 'manual',
      headers: {
        cookie: this.#cookie,
        ...(method === 'GET' ? {} : { origin: this.origin }),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  async json<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const response = await this.ask(path, method, body);
    const text = await response.text();
    expect(response.ok, `${method} ${path}: ${text}\n${this.output}`).toBe(
      true,
    );
    return JSON.parse(text) as T;
  }

  /** One tool, as the owner's own session. */
  async tool(name: string, args: Record<string, unknown>) {
    const response = await fetch(`${this.origin}/mcp`, {
      method: 'POST',
      headers: {
        cookie: this.#cookie,
        origin: this.origin,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': name,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name,
          arguments: args,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    });
    const text = await response.text();
    expect(response.status, text).toBe(200);
    const line = text.split('\n').find((entry) => entry.startsWith('data: '));
    return JSON.parse(line ? line.slice('data: '.length) : text).result
      .structuredContent;
  }

  /** What the network guard stopped; the first line says that it ran. */
  attempts() {
    return readFileSync(this.network, 'utf8')
      .split('\n')
      .filter((line) => line && line !== 'loaded');
  }

  async quit() {
    this.#quitting = true;
    const child = this.#child;
    if (!child || child.exitCode !== null) return;
    const ended = once(child, 'exit');
    child.kill('SIGTERM');
    await ended;
  }
}

/** The first run, as the owner clicks through it. */
async function finishSetup(computer: Computer, template = 'fresh') {
  let setup = await computer.json<{
    revision: string;
    step: string;
    templates: { id: string }[];
  }>('/api/onboarding');
  for (const [action, extra] of [
    ['welcome', {}],
    ['skip', {}],
    ['preview', { id: template }],
    ['apply', {}],
  ] as const)
    setup = await computer.json('/api/onboarding', 'POST', {
      action,
      revision: setup.revision,
      ...extra,
    });
  expect(setup.step).toBe('done');
}

/** A phone's request to the computer's phone listener. */
const fromPhone = (
  port: number,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
) =>
  new Promise<{ status: number; text: string; location?: string }>(
    (done, reject) => {
      const outgoing = secureRequest(
        {
          host: '127.0.0.1',
          port,
          path,
          method: options.method ?? 'GET',
          rejectUnauthorized: false,
          headers: {
            ...(options.token
              ? { authorization: `Bearer ${options.token}` }
              : {}),
            ...(options.body ? { 'content-type': 'application/json' } : {}),
          },
        },
        (response) => {
          let text = '';
          response.setEncoding('utf8');
          response.on('data', (chunk: string) => {
            text += chunk;
          });
          response.on('end', () =>
            done({
              status: response.statusCode ?? 0,
              text,
              location: response.headers.location,
            }),
          );
        },
      ).on('error', reject);
      outgoing.end(options.body ? JSON.stringify(options.body) : undefined);
    },
  );

it('restores a backup from first run on another computer, after a real restart', async () => {
  const folder = join(temp, 'backups');
  mkdirSync(folder);
  const first = await Computer.open('first');
  expect(first.attempts()).toEqual([]);
  expect(existsSync(join(first.data, 'lan'))).toBe(false);

  // Finish setup, so there is something to find again.
  await finishSetup(first);
  for (const page of [
    '/settings',
    '/settings/backup',
    '/settings/phone-access',
  ])
    expect((await first.ask(page)).status, page).toBe(200);

  await first.json('/api/shell/backup', 'PUT', { target: 'folder', folder });
  const { code } = await first.json<{ code: string }>(
    '/api/shell/backup/code',
    'POST',
  );
  await first.json('/api/shell/backup/code', 'PUT', { code });
  await vi.waitFor(
    async () => {
      const state = await first.json<BackupState>('/api/shell/backup');
      expect(state).toMatchObject({ running: false, problem: null });
      expect(state.last).not.toBeNull();
    },
    { timeout: 60_000, interval: 500 },
  );
  expect(first.output).not.toContain(code);
  await first.quit();

  const second = await Computer.open('second');
  // First run: everything else sends the owner to setup, backup does not.
  expect((await second.ask('/')).headers.get('location')).toBe('/onboarding');
  expect(await (await second.ask('/onboarding')).text()).toContain(
    'href="/settings/backup"',
  );
  expect((await second.ask('/settings/backup')).status).toBe(200);
  const {
    sets: [set],
  } = await second.json<FoundBackups>(
    '/api/shell/backup/restore/find',
    'POST',
    { folder },
  );
  const prepared = await second.json<BackupState>(
    '/api/shell/backup/restore',
    'POST',
    {
      source: 'folder',
      folder,
      set: set.id,
      snapshot: set.snapshots[0].id,
      code,
      originRetired: true,
    },
  );
  expect(prepared.restore.prepared).toMatchObject({ restarts: true });
  // It ends by itself, and the wrapper starts it again on the restored data.
  await vi.waitFor(() => expect(second.starts).toBe(2), { timeout: 45_000 });
  await second.signIn();
  expect(
    await second.json<{ step: string; completed: boolean }>('/api/onboarding'),
  ).toMatchObject({ step: 'done', completed: true });
  expect((await second.ask('/')).status).toBe(200);
  expect(
    (await second.json<BackupState>('/api/shell/backup')).restore.result,
  ).toMatchObject({ problem: null });
  expect([...first.attempts(), ...second.attempts()]).toEqual([]);
}, 300_000);

it('pairs a phone with the built app, and serves it nothing else', async () => {
  const computer = await Computer.open('phone');
  const { phonePort } = computer;
  await expect(fromPhone(phonePort, '/')).rejects.toThrow();
  expect(
    await computer.json('/api/shell/phone-access', 'PUT', { enabled: true }),
  ).toMatchObject({ available: true, running: true, port: phonePort });
  expect((await fromPhone(phonePort, '/api/mobile/session')).status).toBe(401);
  const { ticket } = await computer.json<{ ticket: string }>(
    '/api/shell/phone-access/ticket',
    'POST',
  );
  const paired = await fromPhone(phonePort, '/api/mobile/pair', {
    method: 'POST',
    body: { ticket, deviceName: 'Pixel' },
  });
  expect(paired.status, paired.text).toBe(200);
  const token = /"accessToken":"([^"]+)"/.exec(paired.text)?.[1] ?? '';
  const session = await fromPhone(phonePort, '/api/mobile/session', { token });
  expect(session.status, session.text + computer.output).toBe(200);
  expect(JSON.parse(session.text)).toHaveProperty('user');
  // First setup is done on the computer: `/` says so and sends it nowhere.
  const early = await fromPhone(phonePort, '/', { token });
  expect(early.status, early.text).toBe(503);
  expect(early.text).toContain('Finish the first steps on your computer');
  await finishSetup(computer, 'stock-market');
  // The home page leads to the app's first list, which the phone may open.
  const home = await fromPhone(phonePort, '/', { token });
  expect(home.status, home.text + computer.output).toBe(303);
  expect(home.location).toMatch(/^\/s\//);
  const front = await fromPhone(phonePort, home.location ?? '/', { token });
  expect(front.status, front.text + computer.output).toBe(200);
  // Nothing on it leads to what the phone cannot open, but for the panel's own
  // way to set up AI: `PhonePages` answers that one on the page.
  expect(
    front.text.match(/href="\/(?!_app|favicon)[^"]*/g) ?? [],
  ).not.toContainEqual(
    expect.stringMatching(/\/(onboarding|workbook|intake|operations\/setup)/),
  );
  const file = /\/_app\/immutable\/[\w./-]+\.js/.exec(front.text)?.[0];
  expect((await fromPhone(phonePort, file ?? '', { token })).status).toBe(200);
  for (const path of [
    '/m/commerce/Customer',
    '/operations',
    '/approvals',
    '/attention',
  ]) {
    const list = await fromPhone(phonePort, path, { token });
    expect(list.status, `${path}: ${list.text}\n${computer.output}`).toBe(200);
  }
  const written = await fromPhone(phonePort, '/api/cookbook/preferences', {
    method: 'POST',
    token,
    body: { layout: { version: 1, hidden: ['item:commerce:Order'] } },
  });
  expect(written.status, written.text + computer.output).toBe(200);
  expect(JSON.parse(written.text)).toEqual({ ok: true, saved: ['layout'] });
  // A restore the assistant asked for is decided on the computer only.
  const asked = await computer.tool('app_restorebackup', {
    source: 'folder',
    folder: temp,
    set: 'a',
    snapshot: 'b',
  });
  expect(asked, computer.output).toMatchObject({ status: 'approval_required' });
  const decided = await fromPhone(
    phonePort,
    `/api/assistant/approvals/${asked.approvalId}/decide`,
    { method: 'POST', token, body: { approve: true } },
  );
  expect(decided.status, decided.text).toBe(403);
  expect(JSON.parse(decided.text).code).toBe('use_computer');
  for (const path of [
    '/setup',
    '/onboarding',
    '/workbook',
    '/intake',
    '/operations/setup',
    '/settings/assistant',
    '/api/onboarding',
    '/mcp',
    '/settings',
    '/settings/backup',
    '/settings/phone-access',
    '/api/_runtime/owner-link',
    '/api/shell/backup',
    '/api/shell/backup/code',
    '/api/shell/phone-access/ticket',
    '/api/connect-ai',
  ])
    expect((await fromPhone(phonePort, path, { token })).status, path).toBe(
      404,
    );
  // The same address on this computer's own listener is not there.
  expect((await computer.ask('/api/mobile/session')).status).toBe(404);
  const [{ id }] = (
    await computer.json<{ phones: { id: string }[] }>('/api/shell/phone-access')
  ).phones;
  await computer.json(`/api/shell/phone-access/phones/${id}`, 'DELETE');
  for (const path of ['/', '/operations', '/api/mobile/session'])
    expect((await fromPhone(phonePort, path, { token })).status, path).toBe(
      401,
    );
  expect(computer.output).not.toContain(ticket);
  expect(computer.output).not.toContain(token);
}, 180_000);
