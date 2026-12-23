// The owner's JSON transport for document intake through a real compiled host:
// an owner uploads a PDF, finds it in the inbox, reads what was extracted,
// closes it, and nobody else (no session, no bearer token, no plugin token,
// no other site) can do any of it.
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { disableTenancy } from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import {
  attentionOf,
  type IntakeRequestOptions,
  intakeApi,
  uploadFile,
} from './support/intakeRequests.js';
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
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-intake-api-')));
  fixtureData = await compileFixture(join(root, 'source'), (profile) => {
    generatedNativeProfile = profile;
  });
});
afterAll(async () => {
  disableTenancy();
  await rm(root, { recursive: true, force: true });
});

type App = Awaited<ReturnType<typeof application>>;
interface Entry {
  item: { id: string; processingState: string; analysisRevision: number };
  label: string;
  state: string;
}
interface Loaded {
  view: {
    entry: Entry;
    evidence: Array<{ viewUrl: string; evidence: { id: string } }>;
    analysis?: {
      result: {
        output: { results: Array<{ segments: Array<{ text: string }> }> };
      };
    };
    disposition?: { reviewer: string; reason: string };
  };
  etag: string;
  reason?: string;
}
const J = { 'content-type': 'application/json' };

async function upload(app: App, pages: string[], name = 'invoice.pdf') {
  const response = await uploadFile(app, { pages, name });
  expect(response.status, await response.clone().text()).toBe(202);
  return ((await response.json()) as { id: string }).id;
}
async function list(app: App, query = '') {
  const response = await intakeApi(app, `/api/intake/items${query}`);
  expect(response.status).toBe(200);
  return (await response.json()) as {
    items: Entry[];
    etags: Record<string, string>;
    reasons: Record<string, string>;
  };
}
async function load(app: App, id: string) {
  const response = await intakeApi(app, `/api/intake/items/${id}`);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as Loaded;
}
async function settled(app: App, id: string, states: string[]) {
  let found: Loaded | undefined;
  await vi.waitFor(
    async () => {
      found = await load(app, id);
      expect(states).toContain(found.view.entry.state);
    },
    { timeout: 90_000, interval: 250 },
  );
  return found as Loaded;
}
const resolve = (
  app: App,
  id: string,
  etag: string | null,
  requestId = 'request-1',
  options: IntakeRequestOptions = {},
) =>
  intakeApi(
    app,
    `/api/intake/items/${id}/resolve`,
    'POST',
    {
      ...options,
      headers: {
        ...J,
        ...(etag ? { 'if-match': etag } : {}),
        ...options.headers,
      },
    },
    JSON.stringify({ requestId }),
  );

it('an owner uploads a text PDF, finds it, reads its text, closes it, and it leaves the waiting states', async () => {
  const app = await application(join(root, 'profile-flow'), fixtureData);
  try {
    const id = await upload(app, ['Invoice 4417 total 120.50', 'Second page']);
    const inbox = await list(app);
    expect(inbox.items.map((entry) => entry.item.id)).toEqual([id]);
    expect(inbox.items[0].label).toBe('invoice.pdf');

    const open = await settled(app, id, ['unresolved']);
    // It waits on the owner now: one row in the queue, counted in the nav,
    // worded the same whatever the file is called, linking to its own page.
    const waiting = await attentionOf(app);
    expect(waiting.state).toMatchObject({ ok: true, count: 1 });
    expect(waiting.list?.items).toHaveLength(1);
    expect(waiting.list?.items[0]).toMatchObject({
      title: 'A document needs your review',
      href: `/intake/${id}`,
      data: { kind: 'document', itemId: id, failed: false },
    });
    expect(JSON.stringify(waiting)).not.toMatch(/invoice|4417/i);
    const text = open.view
      .analysis!.result.output.results.flatMap((result) =>
        result.segments.map((segment) => segment.text),
      )
      .join('\n');
    expect(text).toMatch(/Invoice 4417 total 120\.50/);
    expect(text).toMatch(/Second page/);
    expect(open.reason).toBeUndefined();

    // The same bytes the owner uploaded, served from this app and fenced in.
    const original = await intakeApi(app, open.view.evidence[0].viewUrl);
    expect(original.status).toBe(200);
    expect(new Uint8Array(await original.arrayBuffer())).toEqual(
      pdf(['Invoice 4417 total 120.50', 'Second page']),
    );
    expect(original.headers.get('content-type')).toBe('application/pdf');
    expect(original.headers.get('x-content-type-options')).toBe('nosniff');
    expect(original.headers.get('content-security-policy')).toContain(
      "default-src 'none'",
    );

    // Too long a reason is refused before anything is closed.
    const long = await intakeApi(
      app,
      `/api/intake/items/${id}/resolve`,
      'POST',
      { headers: { ...J, 'if-match': open.etag } },
      JSON.stringify({ requestId: 'long', reason: 'x'.repeat(501) }),
    );
    expect(long.status).toBe(400);
    expect((await load(app, id)).view.entry.state).toBe('unresolved');

    const done = await intakeApi(
      app,
      `/api/intake/items/${id}/resolve`,
      'POST',
      { headers: { ...J, 'if-match': open.etag } },
      JSON.stringify({ requestId: 'request-1', reason: 'Filed on paper' }),
    );
    expect(done.status, await done.clone().text()).toBe(200);
    const after = await load(app, id);
    expect(after.view.entry.state).toBe('resolved');
    // The owner's own words, and no internal actor id, are what the page shows.
    expect(after.view.disposition).toMatchObject({
      reviewer: 'Owner',
      reason: 'Filed on paper',
    });
    expect(after.etag).not.toBe(open.etag);
    // Closing it takes it out of the count.
    expect((await attentionOf(app)).state).toMatchObject({
      ok: true,
      count: 0,
    });
    expect((await list(app, '?state=resolved')).items).toHaveLength(1);
    expect((await list(app, '?state=unresolved')).items).toHaveLength(0);
    // What was read is still there to read.
    expect(after.view.analysis).toBeTruthy();
  } finally {
    await app.close();
  }
});

it('a PDF with no text is shown as failed with its reason, and can still be closed', async () => {
  const app = await application(join(root, 'profile-notext'), fixtureData);
  try {
    const id = await upload(app, [''], 'scan.pdf');
    const view = await settled(app, id, ['failed']);
    expect(view.reason).toBe('no_text');
    expect((await list(app)).reasons[id]).toBe('no_text');
    // A document that could not be read waits on the owner too.
    const waiting = await attentionOf(app);
    expect(waiting.state).toMatchObject({ ok: true, count: 1 });
    expect(waiting.list?.items[0].data).toMatchObject({
      kind: 'document',
      failed: true,
    });
    expect(JSON.stringify(waiting)).not.toMatch(/scan\.pdf/);
    expect((await resolve(app, id, view.etag)).status).toBe(200);
    expect((await attentionOf(app)).state).toMatchObject({
      ok: true,
      count: 0,
    });
    expect((await load(app, id)).view.entry.state).toBe('resolved');
  } finally {
    await app.close();
  }
});

it('a decision is bound to what the owner saw: no etag is 428, a stale one 412, and nothing changes', async () => {
  const app = await application(join(root, 'profile-bound'), fixtureData);
  try {
    const id = await upload(app, ['Bound text']);
    const seen = await settled(app, id, ['unresolved']);
    expect((await resolve(app, id, null)).status).toBe(428);
    expect((await resolve(app, id, '"not-the-etag"')).status).toBe(412);
    expect(
      (await resolve(app, id, seen.etag, 'bad id with spaces')).status,
    ).toBe(400);
    expect((await load(app, id)).view.entry.state).toBe('unresolved');
    // Closed once; a second decision on the old view is stale.
    expect((await resolve(app, id, seen.etag)).status).toBe(200);
    expect((await resolve(app, id, seen.etag, 'request-2')).status).toBe(412);
    // Another item's etag never decides this one.
    const other = await upload(app, ['Other text'], 'other.pdf');
    const otherView = await settled(app, other, ['unresolved']);
    expect((await resolve(app, other, seen.etag)).status).toBe(412);
    expect((await load(app, other)).view.entry.state).toBe('unresolved');
    expect((await resolve(app, other, otherView.etag)).status).toBe(200);
  } finally {
    await app.close();
  }
});

it('shows a hostile file name as the text it is and keeps it out of every header', async () => {
  const app = await application(join(root, 'profile-hostile'), fixtureData);
  try {
    const name = '<img src=x onerror=alert(1)>"\';.pdf';
    const id = await upload(app, ['Fine text'], name);
    const inbox = await intakeApi(app, '/api/intake/items');
    expect(inbox.headers.get('content-type')).toMatch(/^application\/json/);
    expect(inbox.headers.get('x-content-type-options')).toBe('nosniff');
    const body = (await inbox.json()) as { items: Entry[] };
    expect(body.items[0].label).toBe(name);
    const view = await settled(app, id, ['unresolved']);
    const original = await intakeApi(app, view.view.evidence[0].viewUrl);
    expect([...original.headers.values()].join('\n')).not.toMatch(
      /onerror|img/,
    );
  } finally {
    await app.close();
  }
});

it('refuses every route to anyone but the owner own browser session', async () => {
  const app = await application(join(root, 'profile-refused'), fixtureData);
  try {
    const id = await upload(app, ['Private text']);
    const view = await settled(app, id, ['unresolved']);
    const part = view.view.evidence[0].evidence.id;
    const local = await app.runtime().localRuntime();
    // The owner's own MCP token, a narrow one, and the plugin's delegated one.
    const tokens = await Promise.all(
      [
        ['app.plugin'],
        ['app.approvals'],
        ['app.waiting'],
        ['app.documents'],
      ].map(async (scopes) => (await local.mcpTokens!.issue({ scopes })).token),
    );
    const file = new FormData();
    file.set('file', new File([pdf(['x'])], 'a.pdf'));
    const routes: Array<
      [
        string,
        'GET' | 'POST',
        () => BodyInit | undefined,
        Record<string, string>,
      ]
    > = [
      ['/api/intake/items', 'GET', () => undefined, {}],
      ['/api/intake/items', 'POST', () => file, {}],
      [`/api/intake/items/${id}`, 'GET', () => undefined, {}],
      [
        `/api/intake/items/${id}/resolve`,
        'POST',
        () => JSON.stringify({ requestId: 'r1' }),
        { ...J, 'if-match': view.etag },
      ],
      [`/api/intake/items/${id}/evidence/${part}`, 'GET', () => undefined, {}],
    ];
    const attempts: Array<[string, IntakeRequestOptions]> = [
      ['no session', { session: 'none' }],
      ['forged session', { session: 'forged' }],
      ...tokens.map((token, index): [string, IntakeRequestOptions] => [
        `bearer ${index}`,
        { session: 'none', headers: { authorization: `Bearer ${token}` } },
      ]),
      ...tokens.map((token, index): [string, IntakeRequestOptions] => [
        `bearer on the owner cookie ${index}`,
        { headers: { authorization: `Bearer ${token}` } },
      ]),
    ];
    const expected = (name: string) =>
      name === 'no session' || name === 'forged session' ? 401 : 403;
    for (const [path, method, body, headers] of routes)
      for (const [name, options] of attempts) {
        const response = await intakeApi(
          app,
          path,
          method,
          { ...options, headers: { ...headers, ...options.headers } },
          body(),
        );
        expect(response.status, `${method} ${path} as ${name}`).toBe(
          expected(name),
        );
        expect(await response.json()).toEqual({
          code: expected(name) === 401 ? 'unauthenticated' : 'forbidden',
        });
      }

    // The owner's own session from another site, or with no Origin, changes nothing.
    for (const origin of ['http://evil.example', null])
      for (const [path, method, body, headers] of routes.filter(
        (r) => r[1] === 'POST',
      )) {
        const response = await intakeApi(
          app,
          path,
          method,
          { origin, headers },
          body(),
        );
        expect(response.status, `${method} ${path} from ${origin}`).toBe(403);
      }
    for (const [path, method, body, headers] of routes) {
      const response = await intakeApi(
        app,
        path,
        method,
        { headers: { ...headers, 'sec-fetch-site': 'cross-site' } },
        body(),
      );
      expect(response.status, `${method} ${path} cross-site`).toBe(403);
    }
    expect((await load(app, id)).view.entry.state).toBe('unresolved');
    expect((await list(app)).items).toHaveLength(1);
    // No one but the owner is told a document is waiting.
    for (const session of ['none', 'forged'] as const)
      expect(await attentionOf(app, { session })).toEqual({
        state: null,
        list: null,
      });
  } finally {
    await app.close();
  }
});
