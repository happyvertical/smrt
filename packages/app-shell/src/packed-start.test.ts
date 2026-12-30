/**
 * Start the server from the PACKED package (#5494).
 *
 * `npm pack --ignore-scripts` packs exactly what `files` selects from the
 * already built package (the release's prepack only rebuilds; the file
 * selection is the same), the tarball is extracted into a fresh empty
 * directory as `node_modules/@happyvertical/smrt-app-shell`, and the server
 * is started from there through the package `bin`, on an ephemeral port in the
 * local profile. The checkout is not on the child's path: it runs the tarball's
 * `build/`.
 *
 * Not a registry install. The tarball's dependencies are `workspace:*` (they
 * resolve to unpublished versions offline), so the extracted package gets
 * symlinks to the workspace's own installed dependencies next to it
 * (`node_modules/*`): the dependencies are the workspace's, the package under
 * test is the tarball's.
 */
import {
  type ChildProcess,
  execFileSync,
  spawn,
  spawnSync,
} from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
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
import { createServer as createHttpServer } from 'node:http';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { readTicketUnverified } from '../../smrt-connection-ticket/src/index.ts';
import { connectPinned } from '../../smrt-connection-ticket/src/node.ts';

const pkgRoot = fileURLToPath(new URL('..', import.meta.url));
const remoteMcpInitialize = {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  },
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'packed-smoke', version: '1' },
    },
  }),
};
let work = '';
let installed = '';
let dataRoot = '';
let child: ChildProcess | null = null;

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

beforeAll(() => {
  if (!existsSync(join(pkgRoot, 'build/index.js'))) {
    throw new Error(
      'Run `pnpm build` first: build/ (the server build) is missing',
    );
  }
  // Canonical path: the runtime refuses a state root under a symlink (/var).
  work = realpathSync(mkdtempSync(join(tmpdir(), 'app-shell-packed-')));
  // Apart from the working directory: local data may not overlap the source tree.
  dataRoot = realpathSync(mkdtempSync(join(tmpdir(), 'app-shell-data-')));
  const packDir = join(work, 'pack');
  mkdirSync(packDir);
  const [{ filename, files }] = JSON.parse(
    execFileSync(
      'npm',
      ['pack', '--ignore-scripts', '--json', '--pack-destination', packDir],
      { cwd: pkgRoot, encoding: 'utf8' },
    ),
  ) as [{ filename: string; files: { path: string }[] }];
  const paths = files.map((f) => f.path);
  // What a consumer needs to start: the entry, the server build, the bin.
  for (const required of [
    'build/index.js',
    'build/server-start.js',
    'build/embed.js',
    'build/operator.js',
    'build/migrate.js',
    'bin/smrt-app-shell.mjs',
    'dist/lib/server/shutdown.js',
    'dist/lib/server/embed.d.ts',
  ]) {
    expect(paths, required).toContain(required);
  }
  const nm = join(work, 'node_modules');
  installed = join(nm, '@happyvertical', 'smrt-app-shell');
  mkdirSync(installed, { recursive: true });
  execFileSync('tar', [
    '-xzf',
    join(packDir, filename),
    '-C',
    installed,
    '--strip-components=1',
  ]);
  // The workspace's dependencies, next to the tarball's package.
  const own = join(pkgRoot, 'node_modules');
  for (const name of readdirSync(own)) {
    if (name.startsWith('.')) continue;
    if (name.startsWith('@')) {
      mkdirSync(join(nm, name), { recursive: true });
      for (const sub of readdirSync(join(own, name))) {
        const link = join(nm, name, sub);
        if (!existsSync(link)) symlinkSync(join(own, name, sub), link);
      }
    } else if (!existsSync(join(nm, name))) {
      symlinkSync(join(own, name), join(nm, name));
    }
  }
});

afterAll(() => {
  // Only the child this test started, by handle.
  if (child && child.exitCode === null) child.kill('SIGKILL');
  for (const dir of [work, dataRoot]) {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function shellEnv(port: number, extra: Record<string, string> = {}) {
  return {
    PATH: process.env.PATH,
    HOME: dataRoot,
    SMRT_APP_ID: 'packed-start-test',
    SMRT_RUNTIME_PROFILE: 'local',
    SMRT_DATA_DIR: join(dataRoot, 'data'),
    HOST: '127.0.0.1',
    PORT: String(port),
    SMRT_APP_SHELL_SHUTDOWN_MS: '10000',
    ...extra,
  };
}

/** The active phone sessions in the shell database under `root`. */
function phoneSessions(root: string): string[] {
  const file = readdirSync(root, { recursive: true, encoding: 'utf8' }).find(
    (name) => basename(name) === 'application.sqlite',
  );
  const db = new DatabaseSync(join(root, file as string), { readOnly: true });
  try {
    return db
      .prepare(
        "SELECT id FROM sessions WHERE auth_method = 'mobile' AND status = 'active'",
      )
      .all()
      .map((row) => String(row.id));
  } finally {
    db.close();
  }
}

/** Start the packed server through the bin and wait for health. */
async function startPacked(extra: Record<string, string> = {}, at?: number) {
  const port = at ?? (await freePort());
  let log = '';
  child = spawn(process.execPath, [join(installed, 'bin/smrt-app-shell.mjs')], {
    cwd: work,
    env: shellEnv(port, extra),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const proc = child;
  proc.stdout?.on('data', (d) => (log += d));
  proc.stderr?.on('data', (d) => (log += d));
  const exited = new Promise<number | null>((resolve) =>
    proc.once('exit', (code) => resolve(code)),
  );
  let body: unknown;
  const t = Date.now();
  while (Date.now() - t < 90_000) {
    if (proc.exitCode !== null) throw new Error(`server exited early:\n${log}`);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/_runtime/health`);
      if (res.ok) {
        body = await res.json();
        break;
      }
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return { proc, port, exited, body, log: () => log };
}

it('starts from the tarball, answers /api/_runtime/health, drains on SIGTERM and exits 0', async () => {
  const s = await startPacked();
  expect(s.body, s.log()).toMatchObject({ status: 'ready', profile: 'local' });
  s.proc.kill('SIGTERM');
  expect(await s.exited, s.log()).toBe(0);
  expect(s.log()).toContain('[shutdown] SIGTERM: draining');
});

it('serves a paired phone with this process’s own handler, again after a restart, and nothing once turned off (#6447)', async () => {
  const secret = 'e'.repeat(64);
  const start = async () => {
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const s = await startPacked(
      {
        SMRT_DATA_DIR: join(dataRoot, 'phones'),
        SMRT_DESKTOP_OWNER_LINK_SECRET: secret,
        SMRT_APP_SHELL_PHONE_PORT: String(await freePort()),
        ORIGIN: origin,
      },
      port,
    );
    // Signed in as the desktop window is, by the wrapper's owner link.
    const link = await fetch(
      `${origin}/api/_runtime/owner-link?launch=${secret}`,
      { redirect: 'manual' },
    );
    const cookie = link.headers
      .getSetCookie()
      .map((value) => value.split(';', 1)[0])
      .join('; ');
    const api = async (path = '', method = 'GET', body?: unknown) => {
      const response = await fetch(`${origin}/api/shell/phone-access${path}`, {
        method,
        headers: { cookie, origin, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      expect(response.status, `${path} ${s.log()}`).toBe(200);
      return response.json();
    };
    return { ...s, api, origin, cookie };
  };
  const send = async (
    to: { port: number; pin: string },
    head: string,
    body = '',
  ) => {
    const socket: Socket = await connectPinned({ host: '127.0.0.1', ...to });
    socket.write(
      `${head}\r\nHost: desktop.lan\r\nConnection: close\r\nContent-Length: ${body.length}\r\n\r\n${body}`,
    );
    let text = '';
    for await (const chunk of socket) text += chunk;
    return text;
  };

  let s = await start();
  expect(await s.api()).toMatchObject({ available: true, running: false });
  const on = await s.api('', 'PUT', {
    enabled: true,
    // So that the ticket has an endpoint on a machine with no network.
    tailnetHost: 'my-mac',
  });
  expect(on, s.log()).toMatchObject({ running: true, problem: null });
  const { ticket } = await s.api('/ticket', 'POST');
  const desktop = { port: on.port, pin: readTicketUnverified(ticket).pin };
  const paired = await send(
    desktop,
    'POST /api/mobile/pair HTTP/1.1\r\nContent-Type: application/json',
    JSON.stringify({ ticket, deviceName: 'Pixel' }),
  );
  const token = /"accessToken":"([^"]+)"/.exec(paired)?.[1];
  expect(token, paired).toBeTruthy();
  const open = (path: string, method = 'GET') =>
    send(
      desktop,
      `${method} ${path} HTTP/1.1\r\nAccept: application/json\r\nAuthorization: Bearer ${token}`,
    );
  // The allowlisted prefix reaches SvelteKit, which has no such route: its own
  // JSON 404, not the listener's plain text one.
  expect(await open('/api/mobile/x')).toMatch(/ 404 [\s\S]*"message"/);

  // The phone opens the app as this computer's owner (the desktop contract).
  const session = await open('/api/mobile/session');
  expect(session, s.log()).toMatch(/^HTTP\/1\.1 200 /);
  expect(session).toMatch(/"user":\{"id":"[^"]+"[\s\S]*"activeTenant":\{/);

  // Owner-only and loopback-trusting routes: refused by the listener, before
  // the app, whatever the phone sends.
  for (const path of [
    '/mcp',
    '/setup',
    '/welcome',
    '/settings',
    '/settings/backup',
    '/settings/phone-access',
    '/settings/inference',
    '/import',
    '/api/_runtime/owner-link',
    `/api/_runtime/owner-link?launch=${secret}`,
    '/api/shell/templates',
    '/api/shell/onboarding',
    '/api/shell/backup',
    '/api/shell/backup/restore',
    '/api/shell/phone-access',
    '/api/shell/phone-access/ticket',
    '/api/mobile/../shell/backup',
  ])
    for (const method of ['GET', 'POST', 'PUT'])
      expect(await open(path, method), `${method} ${path}`).toMatch(
        /^HTTP\/1\.1 404 [\s\S]*Not found\n/,
      );
  // The pages a phone may open. First setup is not one: before it, `/` says
  // where to do it and sends the phone nowhere.
  const page = (path: string) =>
    send(
      desktop,
      `GET ${path} HTTP/1.1\r\nAccept: text/html\r\nAuthorization: Bearer ${token}`,
    );
  const early = await page('/');
  expect(early, s.log()).toMatch(/^HTTP\/1\.1 503 /);
  expect(early).toContain('Finish the first steps on your computer');
  const owner = async (path: string, method = 'GET', body?: unknown) => {
    const response = await fetch(`${s.origin}/api/shell/${path}`, {
      method,
      headers: {
        cookie: s.cookie,
        origin: s.origin,
        'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    expect(response.ok, `${path} ${s.log()}`).toBe(true);
    return response.json();
  };
  await owner('templates', 'POST', { id: 'contacts' });
  let waiting = await owner('changes');
  for (let i = 0; i < 120 && !waiting.canApply; i++) {
    await new Promise((r) => setTimeout(r, 500));
    waiting = await owner('changes');
  }
  await owner('changes/apply', 'POST', { expect: waiting.digest });
  const front = await page('/');
  expect(front, s.log()).toMatch(/^HTTP\/1\.1 200 /);
  // Nothing on it leads to what the phone cannot open, or signs it in.
  expect(front).not.toMatch(/href="\/(settings|import|welcome)/);
  expect(front).not.toMatch(/^set-cookie:/im);
  const file = /\/_app\/immutable\/[\w./-]+\.js/.exec(front)?.[0];
  expect(await open(file as string)).toMatch(/^HTTP\/1\.1 200 /);
  const record = JSON.stringify({ name: 'Made on a phone' });
  expect(
    await send(
      desktop,
      `POST /api/shell/records/Contact HTTP/1.1\r\nContent-Type: application/json\r\nAuthorization: Bearer ${token}`,
      record,
    ),
    s.log(),
  ).toMatch(/^HTTP\/1\.1 201 /);
  const list = await page('/m/Contact');
  expect(list, s.log()).toMatch(/^HTTP\/1\.1 200 /);
  expect(list).toContain('Made on a phone');
  // A restore the assistant asked for is decided on the computer only.
  const call = await fetch(`${s.origin}/mcp`, {
    method: 'POST',
    headers: {
      cookie: s.cookie,
      origin: s.origin,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-protocol-version': '2026-07-28',
      'mcp-method': 'tools/call',
      'mcp-name': 'app_restorebackup',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'app_restorebackup',
        arguments: { source: 'folder', folder: work, set: 'a', snapshot: 'b' },
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
    }),
  });
  const called = await call.text();
  const { approvals } = await owner('approvals');
  const restore = approvals.find(
    ({ action }: { action: { kind?: string } | null }) =>
      action?.kind === 'restore-backup',
  );
  expect(restore, called).toMatchObject({ status: 'pending' });
  expect(
    await send(
      desktop,
      `POST /api/shell/approvals/${restore.id} HTTP/1.1\r\nContent-Type: application/json\r\nAuthorization: Bearer ${token}`,
      JSON.stringify({ approve: true }),
    ),
  ).toMatch(/^HTTP\/1\.1 403 [\s\S]*on the computer/);
  // Not paired: refused before the app.
  for (const other of ['', 'Authorization: Bearer nobody\r\n'])
    expect(
      await send(desktop, `GET /api/mobile/session HTTP/1.1\r\n${other}X-A: b`),
    ).toMatch(/^HTTP\/1\.1 401 /);

  // The session row behind the phone, read from this computer's disk, opens
  // nothing on the loopback server: not as a cookie, not as a bearer.
  const active = () => phoneSessions(join(dataRoot, 'phones'));
  const [stolen, ...more] = active();
  expect(stolen).toBeTruthy();
  expect(more).toEqual([]);
  expect(session).not.toContain(stolen);
  const cookieName = s.cookie.split('=', 1)[0];
  for (const path of [
    '/',
    '/api/shell/describe',
    '/api/shell/backup',
    '/api/shell/phone-access',
    '/api/mobile/session',
  ])
    for (const headers of [
      { cookie: `${cookieName}=${stolen}` },
      { cookie: `sid=${stolen}` },
    ]) {
      const ask = async (init: RequestInit) =>
        (await fetch(`${s.origin}${path}`, { ...init, redirect: 'manual' }))
          .status;
      // The page of a visitor who is not signed in; every other route refuses.
      expect(await ask({ headers }), path).toBe(
        path === '/'
          ? await ask({})
          : path === '/api/mobile/session'
            ? 404
            : 401,
      );
    }
  const bearer = { authorization: `Bearer ${stolen}` };
  for (const [path, status] of [
    ['/api/shell/describe', 401],
    ['/api/shell/backup', 401],
    ['/api/shell/phone-access', 401],
    // Not even its own route, without the phone listener.
    ['/api/mobile/session', 404],
  ] as const)
    expect(
      (await fetch(`${s.origin}${path}`, { headers: bearer })).status,
      path,
    ).toBe(status);
  const listTools = async (headers: Record<string, string>) => {
    const response = await fetch(`${s.origin}/mcp`, {
      method: 'POST',
      headers: {
        ...headers,
        origin: s.origin,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    return { status: response.status, body: await response.text() };
  };
  expect((await listTools(bearer)).status).toBe(401);
  // As a cookie it is nobody: the refusal of a request with no credential.
  const nobody = await listTools({});
  expect(nobody.status).toBe(400);
  expect(await listTools({ cookie: `${cookieName}=${stolen}` })).toEqual(
    nobody,
  );

  // The owner's choice, the port and the phone outlive the process.
  s.proc.kill('SIGTERM');
  expect(await s.exited, s.log()).toBe(0);
  expect(s.log()).not.toContain(ticket);
  expect(s.log()).not.toContain(token);
  expect(s.log()).not.toContain(stolen);
  s = await start();
  expect(await s.api()).toMatchObject({ running: true, port: on.port });
  expect(await open('/api/mobile/x')).toMatch(/ 404 [\s\S]*"message"/);
  expect(await open('/api/mobile/session')).toMatch(/^HTTP\/1\.1 200 /);
  // A new session after the restart; the old one ended.
  expect(active()).toHaveLength(1);
  expect(active()).not.toContain(stolen);
  // Revoked: refused, and its session is over.
  const [{ id }] = (await s.api()).phones;
  expect((await s.api(`/phones/${id}`, 'DELETE')).phones).toEqual([]);
  for (const path of ['/api/mobile/session', '/', '/m/Contact'])
    expect(await open(path)).toMatch(/^HTTP\/1\.1 401 /);
  expect(active()).toEqual([]);
  const off = await s.api('', 'PUT', { enabled: false });
  expect(off).toMatchObject({ running: false, phones: [] });
  await expect(open('/api/mobile/x')).rejects.toThrow();
  s.proc.kill('SIGTERM');
  expect(await s.exited, s.log()).toBe(0);
});

it('backs up a running app, and restores it on another computer that then opens (#6445)', async () => {
  const secret = 'f'.repeat(64);
  // Seven server starts: over the default timeout on a loaded CI runner.
  // Its own place per attempt, and every server it started ended whatever
  // happens: a retry must not meet the last attempt's data or its writer.
  const root = mkdtempSync(join(dataRoot, 'backup-'));
  const started: Array<{ proc: { kill(signal: NodeJS.Signals): boolean } }> =
    [];
  try {
    const drive = join(root, 'drive');
    const start = async (computer: string) => {
      const port = await freePort();
      const origin = `http://127.0.0.1:${port}`;
      const home = join(root, computer);
      mkdirSync(home, { recursive: true, mode: 0o700 });
      const s = await startPacked(
        {
          HOME: home,
          SMRT_DATA_DIR: join(home, 'data'),
          SMRT_DESKTOP_OWNER_LINK_SECRET: secret,
          ORIGIN: origin,
        },
        port,
      );
      started.push(s);
      const link = await fetch(
        `${origin}/api/_runtime/owner-link?launch=${secret}`,
        { redirect: 'manual' },
      );
      const cookie = link.headers
        .getSetCookie()
        .map((value) => value.split(';', 1)[0])
        .join('; ');
      const api = async (
        path: string,
        method = 'GET',
        body?: unknown,
        status = 200,
      ) => {
        const response = await fetch(`${origin}/api/shell/${path}`, {
          method,
          headers: { cookie, origin, 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        const text = await response.text();
        expect(response.status, `${path} ${text} ${s.log()}`).toBe(status);
        return JSON.parse(text);
      };
      const stop = async () => {
        s.proc.kill('SIGTERM');
        expect(await s.exited, s.log()).toBe(0);
      };
      const page = await fetch(`${origin}/settings/backup`, {
        headers: { cookie },
      });
      expect(page.status, s.log()).toBe(200);
      expect(await page.text()).toContain('AppShellBackupSettings');
      return { ...s, api, stop };
    };

    const one = await start('one');
    // An app with one record in it, made as the owner makes it.
    await one.api('templates', 'POST', { id: 'contacts' });
    let waiting = await one.api('changes');
    for (let i = 0; i < 120 && !waiting.canApply; i++) {
      await new Promise((r) => setTimeout(r, 500));
      waiting = await one.api('changes');
    }
    await one.api('changes/apply', 'POST', { expect: waiting.digest });
    const name = 'Restored Goods';
    await one.api('records/Contact', 'POST', { name }, 201);
    await one.api('backup', 'PUT', { target: 'folder', folder: drive });
    const { code } = await one.api('backup/code', 'POST', {});
    await one.api('backup/code', 'PUT', { code });
    let state = await one.api('backup');
    for (let i = 0; i < 120 && !state.last && !state.problem; i++) {
      await new Promise((r) => setTimeout(r, 500));
      state = await one.api('backup');
    }
    expect(state, one.log()).toMatchObject({
      problem: null,
      last: { target: 'folder' },
    });
    await one.stop();
    expect(one.log()).not.toContain(code);
    rmSync(join(root, 'one'), { recursive: true });

    const two = await start('two');
    const { sets } = await two.api('backup/restore/find', 'POST', {
      folder: drive,
    });
    expect(sets).toMatchObject([{ needsCode: true, snapshots: [{}] }]);
    await two.api('backup/restore', 'POST', {
      source: 'folder',
      folder: drive,
      code,
      originRetired: true,
    });
    // Under the desktop wrapper the app ends by itself, to be started again.
    expect(await two.exited, two.log()).toBe(0);
    expect(two.log()).not.toContain(code);
    const again = await start('two');
    expect(await again.api('backup'), again.log()).toMatchObject({
      target: 'folder',
      code: 'kept',
      restore: { prepared: null, result: { problem: null } },
    });
    // The person's app opens with its record.
    const [kept] = (await again.api('records/Contact')).records;
    expect(kept).toMatchObject({ name });
    await again.stop();

    // It follows a vault account that went on somewhere else (#4810): the
    // person's app and the shell are read-only by the same rule, and Settings can
    // still restore.
    const file = readdirSync(join(root, 'two'), {
      recursive: true,
      encoding: 'utf8',
    }).find((path) => basename(path) === 'backup-settings.json') as string;
    expect(file).toBeTruthy();
    const refuse = () =>
      writeFileSync(
        join(root, 'two', dirname(file), 'vault-writer.json'),
        JSON.stringify({
          schemaVersion: 1,
          accountId: 'acct-a',
          state: 'must-restore',
          pid: 1,
          validUntil: null,
        }),
        { mode: 0o600 },
      );
    refuse();
    const settings = join(root, 'two', file);
    writeFileSync(
      settings,
      JSON.stringify({
        ...JSON.parse(readFileSync(settings, 'utf8')),
        target: 'vault',
      }),
      { mode: 0o600 },
    );
    const behind = await start('two');
    const readOnly = { code: 'must_restore_first' };
    const path = `records/Contact/${kept.id}`;
    expect(
      await behind.api('records/Contact', 'POST', { name: 'x' }, 409),
    ).toMatchObject({
      ...readOnly,
      error: expect.stringContaining('Restore the latest snapshot'),
    });
    expect(await behind.api(path, 'PUT', { name: 'x' }, 409)).toMatchObject(
      readOnly,
    );
    expect(await behind.api(path, 'DELETE', undefined, 409)).toMatchObject(
      readOnly,
    );
    expect((await behind.api('records/Contact')).records).toEqual([kept]);
    await behind.api('backup/restore', 'POST', {
      source: 'folder',
      folder: drive,
      code,
      originRetired: true,
    });
    expect(await behind.exited, behind.log()).toBe(0);

    // Another place for the backups is the other way out, at once.
    const left = await start('two');
    expect(await left.api('backup')).toMatchObject({
      vault: { writable: false, action: 'restore-first' },
    });
    await left.api('records/Contact', 'POST', { name: 'x' }, 409);
    await left.api('backup', 'PUT', { target: 'folder', folder: drive });
    await left.api('records/Contact', 'POST', { name: 'at once' }, 201);
    await left.stop();
    // And a refusal an earlier version left behind is forgotten at the start.
    refuse();
    const later = await start('two');
    await later.api('records/Contact', 'POST', { name: 'later' }, 201);
    expect(await later.api('backup')).toMatchObject({ vault: null });
    await later.stop();
  } finally {
    for (const s of started) s.proc.kill('SIGKILL');
  }
}, 300_000);

it.each([
  ['an uncaught exception', "throw new Error('packed crash');"],
  ['an unhandled rejection', "Promise.reject(new Error('packed crash'));"],
])('with GLITCHTIP_DSN set reports %s, flushes, and exits 1, with no app code (#5912)', async (_name, crash) => {
  // A local receiver stands in for the errors backend: nothing leaves the host.
  const received: string[] = [];
  const receiver = createHttpServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      received.push(`${req.method} ${req.url}`);
      res.statusCode = 200;
      res.end('{}');
    });
  });
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', () => r()));
  const { port: sinkPort } = receiver.address() as { port: number };
  // Preload: throws from a timer once the test drops a trigger file.
  const trigger = join(work, 'crash-now');
  rmSync(trigger, { force: true });
  const preload = join(work, 'crash-preload.mjs');
  writeFileSync(
    preload,
    `import { existsSync } from 'node:fs';\nlet crashed = false;
setInterval(() => {
  if (!crashed && existsSync(${JSON.stringify(trigger)})) { crashed = true; ${crash} }
}, 100);
`,
  );
  try {
    const s = await startPacked({
      GLITCHTIP_DSN: `http://fakekey@127.0.0.1:${sinkPort}/1`,
      NODE_OPTIONS: `--import ${preload}`,
    });
    expect(s.body, s.log()).toMatchObject({ status: 'ready' });
    expect(s.log()).not.toContain('[error-reporting]');
    writeFileSync(trigger, '');
    expect(await s.exited, s.log()).toBe(1);
    expect(s.log()).toContain('packed crash');
    expect(
      received.some((r) => r.startsWith('POST /api/1/envelope')),
      s.log(),
    ).toBe(true);
  } finally {
    receiver.close();
  }
});

it('keeps serving for SMRT_APP_SHELL_PREDRAIN_MS after SIGTERM, then drains and exits 0 (#5546)', async () => {
  const s = await startPacked({ SMRT_APP_SHELL_PREDRAIN_MS: '2500' });
  expect(s.body, s.log()).toMatchObject({ status: 'ready' });
  s.proc.kill('SIGTERM');
  // The listener is still open and answering inside the delay.
  await new Promise((r) => setTimeout(r, 500));
  const during = await fetch(`http://127.0.0.1:${s.port}/api/_runtime/health`);
  expect(during.status, s.log()).toBe(200);
  expect(await s.exited, s.log()).toBe(0);
  expect(s.log()).toContain('still serving for 2500 ms');
  expect(s.log()).toContain('[shutdown] SIGTERM: draining');
});

it('hands an embedding host the handler and the drain: the host listener stays open and the process is not exited (#5546)', async () => {
  const port = await freePort();
  const script = join(work, 'embed-check.mjs');
  // The host: its own listener, the packed handler, then the drain.
  writeFileSync(
    script,
    `import http from 'node:http';
const { handler, drain, enableDesktopSupportMenu, configureRemoteMcp, cleanupExpiredRemoteWorkbookSource, getVerifiedSessionId } = await import('@happyvertical/smrt-app-shell/embed');
enableDesktopSupportMenu();
let remoteConfigRefused = false;
try {
  await configureRemoteMcp({
    resource: 'https://workspace.example/mcp/remote',
    isEligible: () => true,
  });
} catch (error) {
  remoteConfigRefused = error.message.includes('only in the cloud profile');
}
let remoteCleanupRefused = false;
try {
  await cleanupExpiredRemoteWorkbookSource({ tenantId: 'tenant', userId: 'owner', appId: 'app' });
} catch (error) {
  remoteCleanupRefused = error.message.includes('only in the cloud profile');
}
let anonymousSession;
const server = http.createServer(async (req, res) => {
  if (req.url === '/host/session-check') {
    anonymousSession = await getVerifiedSessionId(req);
    res.writeHead(204).end();
    return;
  }
  return handler(req, res);
});
await new Promise((resolve) => server.listen(${port}, '127.0.0.1', resolve));
const url = 'http://127.0.0.1:${port}/api/_runtime/health';
await fetch(new URL('/host/session-check', url));
const served = await fetch(url);
const body = await served.json();
const remoteStatus = (await fetch(new URL('/mcp/remote', url), ${JSON.stringify(remoteMcpInitialize)})).status;
const metadataStatus = (await fetch(new URL('/.well-known/oauth-protected-resource/mcp/remote', url))).status;
const signalHandlers = process.listenerCount('SIGTERM') + process.listenerCount('SIGINT');
const first = drain();
const same = drain() === first;
const result = await first;
const listening = server.listening;
const after = await fetch(url);
console.log('EMBED ' + JSON.stringify({ status: served.status, body, signalHandlers, same, result, listening, after: after.status, remoteConfigRefused, remoteCleanupRefused, remoteStatus, metadataStatus, anonymousSession }));
server.close();
server.closeAllConnections();
`,
  );
  const out = execFileSync(process.execPath, [script], {
    cwd: work,
    env: shellEnv(port),
    encoding: 'utf8',
    timeout: 90_000,
  });
  const line = out.split('\n').find((l) => l.startsWith('EMBED '));
  expect(line, out).toBeDefined();
  const r = JSON.parse((line as string).slice(6));
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({ status: 'ready', profile: 'local' });
  expect(r).toMatchObject({
    anonymousSession: null,
    remoteConfigRefused: true,
    remoteCleanupRefused: true,
    remoteStatus: 404,
    metadataStatus: 404,
  });
  // The shell installed no signal handler of its own in the host's process.
  expect(r.signalHandlers).toBe(0);
  expect(r.same).toBe(true);
  expect(r.result).toMatchObject({ code: 0, clean: true });
  expect(r.result.steps).toMatchObject({
    endStreams: 'ok',
    stopAccepting: 'skipped',
    stopWork: 'ok',
    drain: 'ok',
  });
  // The host's listener is still open and still answers after the drain.
  expect(r.listening).toBe(true);
  expect(r.after).toBeGreaterThanOrEqual(200);
});

const packedPostgresUrl = process.env.SMRT_TEST_POSTGRES_URL;

it.skipIf(!packedPostgresUrl)(
  'mounts the configured OAuth resource and verifies browser sessions from the packed cloud listener (#6663, #6682)',
  async () => {
    const { getDatabase } = await import('@happyvertical/sql');
    const seedUrl = new URL(packedPostgresUrl as string);
    const admin = await getDatabase({
      type: 'postgres',
      url: seedUrl.href,
      max: 1,
      cache: false,
    });
    const database = `smrt_embed_${randomUUID().replaceAll('-', '')}`;
    const login = `${database}_owner`;
    const password = randomUUID();
    try {
      await admin.query(
        `CREATE ROLE "${login}" LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`,
      );
      await admin.query(`CREATE DATABASE "${database}" OWNER "${login}"`);
      seedUrl.pathname = `/${database}`;
      seedUrl.username = login;
      seedUrl.password = password;
      const probe = join(work, 'embed-provider-ready.mjs');
      writeFileSync(probe, 'export default () => true;\n');
      const origin = 'https://workspace.example.test';
      const env = shellEnv(0, {
        TEST_ORIGIN: origin,
        TENANT_BASE_DOMAIN: 'workspace.example.test',
        HOST_HEADER: 'x-forwarded-host',
        PROTOCOL_HEADER: 'x-forwarded-proto',
        NODE_ENV: 'production',
        SMRT_RUNTIME_PROFILE: 'cloud',
        DATABASE_URL: seedUrl.href,
        SMRT_APP_SHELL_DATA_ROOT: join(dataRoot, 'cloud-embed'),
        SMRT_AUTH_READINESS_MODULE: pathToFileURL(probe).href,
        SMRT_ASSETS_READINESS_MODULE: 'builtin:local-files',
        SMRT_ASSETS_DIR: dataRoot,
      });
      // The packed command applies the real schema before the packed server
      // starts. Fixture readiness avoids external identity and asset services.
      const migrate = spawnSync(
        process.execPath,
        [join(installed, 'bin/smrt-app-shell.mjs'), 'migrate-schema', '--json'],
        { cwd: work, env, encoding: 'utf8', timeout: 60_000 },
      );
      expect(migrate.status, migrate.stderr).toBe(0);
      const script = join(work, 'embed-remote-check.mjs');
      writeFileSync(
        script,
        `import http from 'node:http';
import { getDatabase } from '@happyvertical/sql';
import { createCimdAuthorizationServer, SessionService, SmrtOAuthAuthorizationService, SmrtOAuthAuthorizationStorage, TenantService, UserCollection, UserStatus } from '@happyvertical/smrt-users';
import { handler, drain, configureRemoteMcp, getVerifiedSessionId } from '@happyvertical/smrt-app-shell/embed';
const origin = process.env.TEST_ORIGIN;
const issuer = origin + '/oauth';
const resource = origin + '/mcp/remote';
const scope = 'app-shell.remote';
const db = await getDatabase({ type: 'postgres', url: process.env.DATABASE_URL, max: 1, cache: false });
const authorization = await SmrtOAuthAuthorizationService.create({ db, scopePermissions: { [scope]: [] } });
const storage = await SmrtOAuthAuthorizationStorage.create({ db });
const key = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const oauth = createCimdAuthorizationServer({
  issuer, resources: [resource], scopes: [scope], storage, identity: authorization.identity,
  signingKey: { ...key, publicJwk: await crypto.subtle.exportKey('jwk', key.publicKey), algorithm: 'ES256', keyId: 'packed-test' },
  clientIdMetadataDocuments: { allowClientOrigin: (value) => value === 'https://client.example.com' },
});
const users = await UserCollection.create({ db });
const tenants = await TenantService.create({ db });
const sessions = await SessionService.create({ db });
async function fixture(slug) {
  const user = await users.create({ email: slug + '@example.test', status: UserStatus.ACTIVE });
  const { tenant, membership } = await tenants.createTenantWithOwnership(user.id, slug, { slug });
  const session = await sessions.createSession(user.id, tenant.id, { authMethod: 'oidc' });
  return { user, tenant, membership, session, host: slug + '.workspace.example.test' };
}
const a = await fixture('studio');
const b = await fixture('workshop');
const handset = await sessions.createSession(a.user.id, a.tenant.id, { authMethod: 'mobile' });
const callback = '/oauth/browser-session';
let verified;
let body;
const server = http.createServer(async (req, res) => {
  if (req.url !== callback && req.headers['x-session-probe'] !== 'true') {
    return handler(req, res);
  }
  verified = await getVerifiedSessionId(req);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  body = Buffer.concat(chunks).toString();
  res.writeHead(204).end();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const proxy = (host) => ({ 'x-forwarded-host': host, 'x-forwarded-proto': 'https' });
const issuerHeaders = proxy(new URL(origin).host);
const sid = (token) => 'sid=' + encodeURIComponent(token);
async function probe(headers, path = callback) {
  await fetch(base + path, { method: 'POST', headers, body: 'host-owned body' });
  return verified;
}
const valid = await probe({ ...proxy(a.host), cookie: sid(a.session.token) });
const readable = body === 'host-owned body';
const ownB = await probe({ ...proxy(b.host), cookie: sid(b.session.token) });
const mismatch = await probe({ ...proxy(b.host), host: a.host, cookie: sid(a.session.token) });
const foreignAlias = await probe({ ...proxy(b.host + '.'), cookie: sid(a.session.token) });
const health = await fetch(base + '/api/_runtime/health', {
  headers: { ...proxy(a.host), cookie: sid(a.session.token) },
});
const scopedCookie = health.headers.getSetCookie().find((cookie) => cookie.startsWith('smrt_')).split(';')[0];
const scoped = await probe({ ...proxy(a.host), cookie: scopedCookie + '; ' + sid(b.session.token) });
const invalidScoped = await probe({ ...proxy(a.host), cookie: scopedCookie.split('=')[0] + '=stale; ' + sid(a.session.token) });
const missing = await probe(proxy(a.host));
const malformed = await probe({ ...proxy(a.host), cookie: 'sid=%E0%A4%A' });
const rowAsCookie = await probe({ ...proxy(a.host), cookie: sid(a.session.sessionId) });
const bearer = await probe({ ...proxy(a.host), authorization: 'Bearer ' + a.session.token });
const mobile = await probe({ ...proxy(a.host), cookie: sid(handset.token) });
const shortLived = await sessions.createSession(a.user.id, a.tenant.id, { authMethod: 'oidc' });
await db.query("UPDATE sessions SET expires_at = '2000-01-01T00:00:00Z' WHERE id = ?", shortLived.sessionId);
const expired = await probe({ ...proxy(a.host), cookie: sid(shortLived.token) });
const unknownHost = await probe({ ...proxy('unknown.workspace.example.test'), cookie: sid(a.session.token) });
const skipped = await probe({ ...proxy(a.host), cookie: sid(a.session.token), 'x-session-probe': 'true' }, '/mcp/remote');
await new Promise((resolve, reject) => {
  const req = http.request(base + callback, {
    headers: { ...proxy(a.host), 'x-forwarded-host': [a.host, b.host], cookie: sid(a.session.token) },
  }, (res) => { res.resume(); res.once('end', resolve); });
  req.once('error', reject);
  req.end();
});
const duplicate = verified;
await db.query("UPDATE memberships SET status = 'suspended' WHERE id = ?", b.membership.id);
const inactiveMember = await probe({ ...proxy(b.host), cookie: sid(b.session.token) });
await db.query("UPDATE tenants SET status = 'suspended' WHERE id = ?", a.tenant.id);
const inactiveTenant = await probe({ ...issuerHeaders, cookie: sid(a.session.token) });
await db.query("UPDATE tenants SET status = 'active' WHERE id = ?", a.tenant.id);
const signedOut = await fetch(base + '/sign-out', {
  method: 'POST', headers: { ...proxy(a.host), origin: 'https://' + a.host, cookie: sid(a.session.token) },
});
const stale = await probe({ ...proxy(a.host), cookie: sid(a.session.token) });
const metaPath = '/.well-known/oauth-protected-resource/mcp/remote';
const absent = await fetch(base + metaPath, { headers: issuerHeaders });
await configureRemoteMcp({ resource, server: oauth, authorization, isEligible: () => true });
const metadata = await fetch(base + metaPath, { headers: issuerHeaders });
const initialize = ${JSON.stringify(remoteMcpInitialize)};
const challenged = await fetch(base + '/mcp/remote', { ...initialize, headers: { ...initialize.headers, ...issuerHeaders } });
const discovery = await oauth.handle(new Request(origin + '/.well-known/oauth-authorization-server/oauth'));
const record = {
  browser: {
    exactRow: valid === a.session.sessionId && scoped === a.session.sessionId && ownB === b.session.sessionId,
    readable, signedOut: signedOut.status,
    mismatch, foreignAlias, missing, malformed, invalidScoped, rowAsCookie, bearer, mobile, expired, unknownHost, skipped,
    duplicate, inactiveMember, inactiveTenant, stale,
  },
  before: absent.status, metadata: metadata.status, resource: await metadata.json(),
  post: challenged.status, challenge: challenged.headers.get('www-authenticate'),
  issuer: discovery.status, cimd: (await discovery.json()).client_id_metadata_document_supported,
};
await drain();
server.close();
server.closeAllConnections();
await db.close?.();
await new Promise((resolve) => process.stdout.write('REMOTE EMBED ' + JSON.stringify(record) + '\\n', resolve));
process.exit(0);
`,
      );
      const result = spawnSync(process.execPath, [script], {
        cwd: work,
        env,
        encoding: 'utf8',
        timeout: 60_000,
      });
      expect(result.status, result.stderr).toBe(0);
      const line = result.stdout
        .split('\n')
        .find((entry) => entry.startsWith('REMOTE EMBED '));
      expect(line, result.stdout).toBeDefined();
      expect(JSON.parse(line?.slice('REMOTE EMBED '.length) ?? '{}')).toEqual({
        browser: {
          exactRow: true,
          readable: true,
          signedOut: 204,
          mismatch: null,
          foreignAlias: null,
          missing: null,
          malformed: null,
          invalidScoped: null,
          rowAsCookie: null,
          bearer: null,
          mobile: null,
          expired: null,
          unknownHost: null,
          skipped: null,
          duplicate: null,
          inactiveMember: null,
          inactiveTenant: null,
          stale: null,
        },
        before: 404,
        metadata: 200,
        resource: {
          resource: `${origin}/mcp/remote`,
          authorization_servers: [`${origin}/oauth`],
          scopes_supported: ['app-shell.remote'],
          bearer_methods_supported: ['header'],
        },
        post: 401,
        challenge: `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp/remote", scope="app-shell.remote"`,
        issuer: 200,
        cimd: true,
      });
    } finally {
      try {
        await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
        await admin.query(`DROP ROLE IF EXISTS "${login}"`);
      } finally {
        await admin.close?.();
      }
    }
  },
);

it('runs an operator command through the bin and exits with its code, listening on nothing (#5193)', () => {
  const run = (...args: string[]) =>
    spawnSync(
      process.execPath,
      [
        join(installed, 'bin/smrt-app-shell.mjs'),
        'migrate-to-postgres',
        ...args,
      ],
      {
        cwd: work,
        env: shellEnv(0),
        encoding: 'utf8',
        timeout: 90_000,
      },
    );
  // Usage error: exit 2, the usage on stderr.
  const usage = run();
  expect(usage.status, usage.stderr).toBe(2);
  expect(usage.stderr).toContain('usage: smrt-app-shell migrate-to-postgres');
  // The desktop profile refuses the hosted command: exit 1, before any lookup.
  const id = '00000000-0000-4000-8000-000000000000';
  const desktop = run('--tenant', id, '--user', id);
  expect(desktop.status, desktop.stderr).toBe(1);
  expect(desktop.stderr).toContain('hosted-profile operation');
});

it('runs migrate-schema through the bin from a read-only directory: no startup gate, no files written, no connection string printed (#5767)', () => {
  // Nothing may be written: the working directory and HOME are read-only.
  const ro = join(work, 'read-only');
  mkdirSync(ro);
  chmodSync(ro, 0o555);
  const run = (env: Record<string, string>, ...args: string[]) =>
    spawnSync(
      process.execPath,
      [join(installed, 'bin/smrt-app-shell.mjs'), 'migrate-schema', ...args],
      {
        cwd: ro,
        env: { ...shellEnv(0), HOME: ro, TMPDIR: ro, ...env },
        encoding: 'utf8',
        timeout: 90_000,
      },
    );
  try {
    // The hosted profile on a database nothing answers on: it fails as
    // itself, not as the startup gate's DB_MIGRATION_REQUIRED (the gate never
    // ran), and the password in the URL is nowhere in the output.
    const hosted = run({
      SMRT_RUNTIME_PROFILE: 'cloud',
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://admin:hunter2-secret@127.0.0.1:1/prod',
      SMRT_APP_SHELL_DATA_ROOT: join(ro, 'tenants'),
    });
    expect(hosted.status, hosted.stderr).toBe(1);
    expect(hosted.stderr).toContain('not done:');
    expect(hosted.stderr).not.toContain('DB_MIGRATION_REQUIRED');
    for (const text of [hosted.stdout, hosted.stderr]) {
      expect(text).not.toContain('hunter2-secret');
      expect(text).not.toContain('admin:');
    }
    // The desktop profile has no use for it.
    const local = run({});
    expect(local.status, local.stderr).toBe(1);
    expect(local.stderr).toContain('hosted-profile operation');
    // Usage.
    const usage = run({}, '--bogus');
    expect(usage.status, usage.stderr).toBe(2);
    expect(usage.stderr).toContain('usage: smrt-app-shell migrate-schema');
    expect(readdirSync(ro)).toEqual([]);
  } finally {
    chmodSync(ro, 0o755);
  }
});
