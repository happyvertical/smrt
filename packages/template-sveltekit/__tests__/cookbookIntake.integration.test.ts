// Document intake end to end through a real compiled host: an owner uploads a
// PDF, the ingestion queue extracts its embedded text on this machine, and the
// item reaches a state the owner can see. A page without text is reported as
// unsupported (never recognised). Nothing leaves the machine and nothing is
// written outside the profile.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { disableTenancy } from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { MAX_INTAKE_UPLOAD_BYTES } from '../host/intake.js';
import { readItem, uploadFile } from './support/intakeRequests.js';
import {
  application,
  compileFixture,
  type Fixture,
} from './support/nativeCookbookApp.js';
import { pdf } from './support/pdf.js';

let generatedNativeProfile: unknown;
vi.mock('virtual:smrt-cookbook-native-profile', () => ({
  nativeStockProfile: generatedNativeProfile,
}));

let root: string;
let fixtureData: Fixture;
const guard = fileURLToPath(
  new URL('./support/networkGuard.mjs', import.meta.url),
);
const blocked: string[] = [];
const connect = net.Socket.prototype.connect;
let previousOptions: string | undefined;
let netLog: string;

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-intake-')));
  fixtureData = await compileFixture(join(root, 'source'), (profile) => {
    generatedNativeProfile = profile;
  });
  // The extraction child inherits this guard: any non-loopback connection is
  // refused and recorded, and a marker proves the guard ran in that process.
  netLog = join(root, 'net.log');
  previousOptions = process.env.NODE_OPTIONS;
  process.env.TRICIA_NET_GUARD_LOG = netLog;
  process.env.NODE_OPTIONS = [previousOptions, `--import=${guard}`]
    .filter(Boolean)
    .join(' ');
  net.Socket.prototype.connect = function guarded(...args: unknown[]) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const host =
      first && typeof first === 'object'
        ? (first as { host?: string }).host
        : undefined;
    if (host && !/^(localhost|::1|127\.)/.test(host)) blocked.push(host);
    return (connect as (...a: unknown[]) => unknown).apply(this, args);
  } as typeof connect;
});
afterAll(async () => {
  net.Socket.prototype.connect = connect;
  if (previousOptions === undefined) delete process.env.NODE_OPTIONS;
  else process.env.NODE_OPTIONS = previousOptions;
  delete process.env.TRICIA_NET_GUARD_LOG;
  disableTenancy();
  await rm(root, { recursive: true, force: true });
});

type App = Awaited<ReturnType<typeof application>>;
async function accepted(app: App, pages: string[], name = 'invoice.pdf') {
  const response = await uploadFile(app, { pages, name });
  expect(response.status, await response.clone().text()).toBe(202);
  return ((await response.json()) as { id: string }).id;
}
type View = {
  id: string;
  state: string;
  pages: Array<{ page: number; text: string }>;
  unsupportedPages: number[];
  errors: string[];
};
async function settled(app: App, id: string, states: string[]) {
  let view: View | undefined;
  await vi.waitFor(
    async () => {
      const response = await readItem(app, id);
      expect(response.status).toBe(200);
      view = (await response.json()) as View;
      expect(states).toContain(view.state);
    },
    { timeout: 90_000, interval: 250 },
  );
  return view as View;
}
async function files(directory: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) out.push(...(await files(path)));
    else out.push(path);
  }
  return out;
}

it('upload to job to extraction: the item reaches a reviewable state with its text, locally', async () => {
  const profile = join(root, 'profile-extract');
  const app = await application(profile, fixtureData);
  try {
    const id = await accepted(app, [
      'Invoice 4417 total 120.50',
      'Second page text',
    ]);
    const view = await settled(app, id, ['completed', 'partial']);
    expect(view.state).toBe('completed');
    expect(view.pages.map((page) => page.page)).toEqual([1, 2]);
    expect(view.pages[0].text).toMatch(/Invoice 4417 total 120\.50/);
    expect(view.pages[1].text).toMatch(/Second page text/);
    expect(view.unsupportedPages).toEqual([]);

    // The stored original sits under the profile's own assets directory,
    // named by something other than the client's file name.
    const data = join(profile, 'data');
    const stored = await files(join(data, 'assets'));
    expect(stored.length).toBeGreaterThan(0);
    for (const file of stored) {
      expect(relative(data, await realpath(file)).startsWith('..')).toBe(false);
      expect(file).not.toMatch(/invoice/i);
    }

    // No outbound connection, in this process or in the extraction child.
    expect(blocked).toEqual([]);
    const lines = existsSync(netLog) ? readFileSync(netLog, 'utf8') : '';
    expect(lines).toMatch(/^loaded$/m);
    expect(lines).not.toMatch(/blocked/);
  } finally {
    await app.close();
  }
});

it('a PDF page with no embedded text is reported as unsupported, not recognised', async () => {
  const app = await application(join(root, 'profile-notext'), fixtureData);
  try {
    const id = await accepted(app, ['']);
    const view = await settled(app, id, [
      'needs_attention',
      'failed',
      'partial',
    ]);
    expect(view.state).toBe('needs_attention');
    expect(view.pages).toEqual([]);
    expect(view.unsupportedPages).toEqual([1]);
    expect(view.errors).toEqual(['unsupported_type']);
  } finally {
    await app.close();
  }
});

it('an extraction that crashes leaves a failed item the owner can see, never a stuck one', async () => {
  const attempts: string[] = [];
  const app = await application(join(root, 'profile-crash'), fixtureData, {
    intake: {
      maintenanceMs: 300,
      adapter: {
        extract: async () => {
          attempts.push('crash');
          throw new Error('the extraction child exited');
        },
      },
    },
  });
  try {
    const id = await accepted(app, ['This never extracts']);
    const view = await settled(app, id, ['needs_attention', 'failed']);
    // Retried up to the receipt's budget, then shown as needing attention.
    await vi.waitFor(
      async () => {
        const again = (await (await readItem(app, id)).json()) as View;
        expect(again.state).toBe('needs_attention');
      },
      { timeout: 90_000, interval: 250 },
    );
    expect(attempts.length).toBeGreaterThanOrEqual(1);
    expect(attempts.length).toBeLessThanOrEqual(3);
    expect(view.pages).toEqual([]);
  } finally {
    await app.close();
  }
});

it('retention keeps a receipt for the longest time ingestion allows, and the sweep never expires it early', async () => {
  let clock = new Date();
  const app = await application(join(root, 'profile-retention'), fixtureData, {
    intake: { now: () => clock, maintenanceMs: 200 },
  });
  try {
    const id = await accepted(app, ['Kept until the owner removes it']);
    await settled(app, id, ['completed']);
    const db = await app.runtime().database();
    const { rows } = await db.query(
      'SELECT expires_at, replay_until, visibility FROM intake_items WHERE id = ?',
      id,
    );
    const expires = String(rows[0].expires_at);
    // Stored as ISO text that sorts as text, so the year must stay four digits.
    expect(expires).toMatch(/^\d{4}-/);
    expect(Number(expires.slice(0, 4))).toBeGreaterThan(5000);
    expect(String(rows[0].replay_until) >= expires).toBe(true);
    // A century later the sweep (running every 200 ms) has still removed nothing.
    clock = new Date(clock.getTime() + 100 * 365.25 * 86_400_000);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const after = await db.query(
      'SELECT visibility FROM intake_items WHERE id = ?',
      id,
    );
    expect(after.rows[0].visibility).toBe('active');
    expect(((await (await readItem(app, id)).json()) as View).state).toBe(
      'completed',
    );
  } finally {
    await app.close();
  }
});

it('refuses everything but one PDF from the owner own session, and keeps nothing it refuses', async () => {
  const app = await application(join(root, 'profile-refusals'), fixtureData);
  try {
    const real = pdf(['A real page']);
    const status = async (
      file: { bytes: Uint8Array; name: string },
      options: Parameters<typeof uploadFile>[2] = {},
    ) => (await uploadFile(app, file, options)).status;
    // The positive control: the same bytes from the owner are kept.
    expect(await status({ bytes: real, name: 'ok.pdf' })).toBe(202);

    // Who may ask.
    expect(
      await status(
        { bytes: real, name: 'a.pdf' },
        { origin: 'http://evil.example' },
      ),
    ).toBe(403);
    expect(await status({ bytes: real, name: 'a.pdf' }, { origin: null })).toBe(
      403,
    );
    expect(
      await status({ bytes: real, name: 'a.pdf' }, { session: 'none' }),
    ).toBe(401);
    expect(
      await status({ bytes: real, name: 'a.pdf' }, { session: 'forged' }),
    ).toBe(401);
    expect(
      await status(
        { bytes: real, name: 'a.pdf' },
        { headers: { authorization: 'Bearer stolen-token' } },
      ),
    ).toBe(403);

    // What may be sent.
    const text = new TextEncoder().encode('not a pdf at all');
    expect(await status({ bytes: text, name: 'a.pdf' })).toBe(415);
    expect(await status({ bytes: real, name: 'a.txt' })).toBe(415);
    expect(await status({ bytes: real, name: 'a.pdf.exe' })).toBe(415);
    expect(await status({ bytes: new Uint8Array(0), name: 'a.pdf' })).toBe(400);
    const big = new Uint8Array(MAX_INTAKE_UPLOAD_BYTES + 1);
    big.set(real.slice(0, 8));
    expect(await status({ bytes: big, name: 'big.pdf' })).toBe(413);
    // A body that is not a form, or has more than the one file.
    expect(
      (
        await uploadFile(
          app,
          { bytes: real, name: 'a.pdf' },
          {
            body: JSON.stringify({ file: 'x' }),
            contentType: 'application/json',
          },
        )
      ).status,
    ).toBe(415);
    const two = new FormData();
    two.append('file', new File([real], 'a.pdf'));
    two.append('file', new File([real], 'b.pdf'));
    expect(
      (await uploadFile(app, { bytes: real, name: 'a.pdf' }, { body: two }))
        .status,
    ).toBe(400);
    const named = new FormData();
    named.set('document', new File([real], 'a.pdf'));
    expect(
      (await uploadFile(app, { bytes: real, name: 'a.pdf' }, { body: named }))
        .status,
    ).toBe(400);

    // Only the one accepted upload is in the profile.
    const db = await app.runtime().database();
    const { rows } = await db.query('SELECT COUNT(*) AS n FROM intake_items');
    expect(Number((rows[0] as { n: unknown }).n)).toBe(1);
  } finally {
    await app.close();
  }
});

it('exposes no intake model through the assistant or a generic REST route', async () => {
  const app = await application(join(root, 'profile-surface'), fixtureData);
  try {
    const tools = (await app.assistantTools()).map(
      (tool) => tool.definition.name,
    );
    expect(
      tools.filter((name) => /intake|ingestion|asset|evidence/i.test(name)),
    ).toEqual([]);
    expect(fixtureData.app.hostedModels ?? []).toEqual(
      expect.not.arrayContaining([
        expect.stringMatching(/ingestion|smrt-assets|smrt-tags/),
      ]),
    );
    for (const path of [
      '/api/recipes/intake_items',
      '/api/recipes/intake-items',
      '/api/recipes/intake_evidence',
      '/api/recipes/assets',
      '/api/recipes/asset_associations',
    ]) {
      const response = await app.request(path);
      expect(response.status, path).toBeGreaterThanOrEqual(400);
    }
  } finally {
    await app.close();
  }
});
