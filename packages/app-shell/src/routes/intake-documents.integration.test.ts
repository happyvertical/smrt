// Document intake in the shell (#6711), over the real routes: the owner adds a
// PDF, it is kept in the profile and read on this computer by the real
// extraction worker with no network, the owner sees its text and closes it,
// and nothing but the owner's own browser session reaches it. An AI reads a
// document only after the owner allowed that one.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { MAX_INTAKE_UPLOAD_BYTES } from '@happyvertical/smrt-ingestion/local-intake';
import { listJobHandlers } from '@happyvertical/smrt-jobs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DOCUMENT_MAX_BYTES } from '../lib/document-limits.ts';
import {
  attentionSources,
  DOCUMENT_ATTENTION_TITLE,
  loadAttention,
} from '../lib/server/attention.ts';
import { authorizeChangeFeedForOwner } from '../lib/server/change-feed.ts';
import {
  DOCUMENTS_API_BASE,
  documentsAvailable,
  documentTables,
  MAX_SHARED_DOCUMENTS,
  registerDocumentJobs,
  releaseDocuments,
  resetDocuments,
  setDocumentSeams,
  startDocuments,
  stopDocuments,
} from '../lib/server/documents.ts';
import type { Principal } from '../lib/server/owner.ts';
import { callTool, toolsFor } from '../lib/server/policy.ts';
import {
  openShell,
  runAs,
  type ShellHarness,
} from '../lib/server/test-support.ts';
import {
  documentHref,
  documentShareUrl,
  DOCUMENTS_API_BASE as UI_BASE,
} from '../lib/ui/documents.ts';
import { buildMenu } from '../lib/ui/menu.ts';
import type { Description } from '../lib/ui/types.ts';
import { GET as describeApp } from './api/shell/describe/+server.ts';
import {
  GET as documentsGet,
  POST as documentsPost,
} from './api/shell/documents/[...path]/+server.ts';
import { GET as records } from './api/shell/records/[model]/+server.ts';
import { load as loadDocuments } from './documents/+page.server.ts';
import { load as loadDocument } from './documents/[id]/+page.server.ts';

// A paired phone is told apart by the listener it came through; here a flag.
vi.mock('@happyvertical/smrt-desktop/lan', () => ({
  pairedDeviceOf: (req: unknown) =>
    (req as { paired?: boolean } | undefined)?.paired ? { id: 'phone' } : null,
}));

/** Smallest valid PDF with one page per entry; an entry of '' has no text. */
function pdf(pages: string[]): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body);
  const catalog = add('');
  const tree = add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids = pages.map((text) => {
    const stream = text ? `BT /F1 18 Tf 72 700 Td (${text}) Tj ET` : '';
    const content = add(
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
    return add(
      `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 612 792] ` +
        `/Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`,
    );
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objects[tree - 1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids
    .map((id) => `${id} 0 R`)
    .join(' ')}] >>`;
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, index) => {
    const at = out.length;
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) out += `${String(at).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\n`;
  out += `startxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}

interface Who {
  who?: Principal | null;
  kind?: string | null;
  bearer?: boolean;
  origin?: string | null;
  phone?: boolean;
}

/** A request as the runtime's session step would leave it. */
function event(path: string, init: RequestInit = {}, as: Who = {}) {
  const url = new URL(path, 'http://localhost');
  const changing = (init.method ?? 'GET') !== 'GET';
  const headers = new Headers(init.headers);
  const origin = as.origin === undefined ? url.origin : as.origin;
  if (changing && origin) headers.set('origin', origin);
  // A browser sends a body's length; `Request` leaves it to the connection.
  if (typeof init.body === 'string' && !headers.has('content-length'))
    headers.set('content-length', String(Buffer.byteLength(init.body)));
  if (as.bearer) headers.set('authorization', 'Bearer something');
  const who = as.who === undefined ? h.owner : as.who;
  return {
    url,
    params: { path: url.pathname.slice(DOCUMENTS_API_BASE.length + 1) },
    request: new Request(url, { ...init, headers }),
    locals: who
      ? {
          user: { id: who.id },
          tenantId: who.tenantId,
          principalKind: as.kind === undefined ? 'human' : as.kind,
        }
      : {},
    cookies: { get: () => undefined },
    platform: as.phone ? { req: { paired: true } } : undefined,
  } as never;
}

const api = (path: string, init: RequestInit = {}, as: Who = {}) =>
  ((init.method ?? 'GET') === 'GET' ? documentsGet : documentsPost)(
    event(`${DOCUMENTS_API_BASE}${path}`, init, as),
  );

async function upload(name: string, bytes: Uint8Array, as: Who = {}) {
  const body = new FormData();
  body.set(
    'file',
    new File([bytes as BlobPart], name, { type: 'application/pdf' }),
  );
  return api('/items', { method: 'POST', body }, as);
}

interface Listed {
  items: { item: { id: string }; label: string; state: string }[];
  reasons?: Record<string, string>;
}
const list = async (): Promise<Listed> => (await api('/items')).json();

/** Wait until the document has been read (or could not be). */
async function settled(id: string) {
  for (let i = 0; i < 240; i++) {
    const row = (await list()).items.find((entry) => entry.item.id === id);
    if (row && row.state !== 'processing' && row.state !== 'received')
      return row;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('the document was never read');
}

const describeLive = async (who: Principal): Promise<Description> =>
  (
    await describeApp(event('/api/shell/describe', {}, { who }) as never)
  ).json();

const toolNames = async (who: Principal) =>
  (await toolsFor(who)).map((tool) => tool.name);

let h: ShellHarness;

describe('off unless the product turns it on', () => {
  beforeAll(async () => {
    h = await openShell();
  });
  afterAll(async () => {
    await h.close();
  });

  it('offers no page, route, menu entry, tool or background work', async () => {
    expect(await documentsAvailable()).toBe(false);
    expect((await api('/items')).status).toBe(404);
    expect((await upload('a.pdf', pdf(['text']))).status).toBe(404);
    // Off is a 404 whatever the request looks like.
    const id = '00000000-0000-4000-8000-000000000001';
    for (const [path, init] of [
      [`/items/${id}/share`, { method: 'POST', body: 'not json' }],
      [`/items/${id}`, { method: 'POST' }],
    ] as const)
      expect((await api(path, init)).status, path).toBe(404);
    await expect(
      loadDocuments(event('/documents') as never),
    ).rejects.toMatchObject({ status: 404 });
    const description = await describeLive(h.owner);
    expect(description.documents).toBeUndefined();
    expect(buildMenu(description).map(({ id }) => id)).not.toContain(
      'documents',
    );
    expect(await toolNames(h.owner)).not.toEqual(
      expect.arrayContaining(['documents_find']),
    );
    await expect(
      callTool(h.owner, 'documents_read', { id: 'x' }),
    ).rejects.toMatchObject({ status: 403 });
    // Nothing registers a job handler or starts a queue.
    await registerDocumentJobs();
    await startDocuments();
    expect(listJobHandlers().join(' ')).not.toMatch(/local-intake/);
    expect(await loadAttention(h.owner)).toEqual([]);
  });
});

describe('turned on by the product', () => {
  const blocked: string[] = [];
  const connect = net.Socket.prototype.connect;
  let previousOptions: string | undefined;
  let guardLog = '';
  let bill = '';
  let scan = '';

  beforeAll(async () => {
    h = await openShell({ documents: true });
    // No network, in this process and in the extraction worker (the worker
    // inherits NODE_OPTIONS): a connection anywhere but this computer is
    // recorded and refused.
    guardLog = join(h.dir, 'net.log');
    const guard = join(h.dir, 'network-guard.mjs');
    writeFileSync(
      guard,
      `import dns from 'node:dns';
import { appendFileSync } from 'node:fs';
import net from 'node:net';
const log = process.env.SMRT_TEST_NET_GUARD_LOG;
const loopback = (host) => host === undefined || host === 'localhost' || host === '::1' || /^127\\./.test(host) || host === '::ffff:127.0.0.1';
const note = (line) => log && appendFileSync(log, line + '\\n');
note('loaded');
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guarded(...args) {
  const first = args[0];
  const options = Array.isArray(first) ? first[0] : first;
  if (options && typeof options === 'object' && !options.path && !loopback(options.host)) {
    note('blocked ' + options.host);
    throw new Error('network access is blocked in this test');
  }
  return connect.apply(this, args);
};
const lookup = dns.lookup;
dns.lookup = function guarded(host, ...rest) {
  if (!loopback(host)) {
    note('blocked-dns ' + host);
    throw new Error('network access is blocked in this test');
  }
  return lookup.call(this, host, ...rest);
};
`,
    );
    previousOptions = process.env.NODE_OPTIONS;
    process.env.SMRT_TEST_NET_GUARD_LOG = guardLog;
    process.env.NODE_OPTIONS = [previousOptions, `--import=${guard}`]
      .filter(Boolean)
      .join(' ');
    net.Socket.prototype.connect = function guarded(
      this: net.Socket,
      ...args: unknown[]
    ) {
      const first = Array.isArray(args[0]) ? args[0][0] : args[0];
      const host =
        first && typeof first === 'object'
          ? (first as { host?: string }).host
          : undefined;
      if (host && !/^(localhost|::1|127\.)/.test(host)) blocked.push(host);
      return (connect as (...a: unknown[]) => net.Socket).apply(this, args);
    } as typeof connect;
    // As `hooks.server.ts` does: the handler before any queue starts.
    await registerDocumentJobs();
    await startDocuments();
  });

  afterAll(async () => {
    await stopDocuments();
    resetDocuments();
    net.Socket.prototype.connect = connect;
    if (previousOptions === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = previousOptions;
    delete process.env.SMRT_TEST_NET_GUARD_LOG;
    await h.close();
  });

  it('shows Documents in the menu and opens the pages for the owner only', async () => {
    const description = await describeLive(h.owner);
    expect(description.documents).toBe(true);
    expect(
      buildMenu(description).find(({ id }) => id === 'documents'),
    ).toMatchObject({ href: '/documents' });
    expect(await loadDocuments(event('/documents') as never)).toEqual({});
    await expect(
      loadDocuments(event('/documents', {}, { who: h.member }) as never),
    ).rejects.toBeDefined();
    await expect(
      loadDocuments(event('/documents', {}, { who: null }) as never),
    ).rejects.toBeDefined();
  });

  it('refuses everyone but the owner’s own browser session', async () => {
    const refusals: [string, Who, number][] = [
      ['nobody', { who: null }, 401],
      ['a member who is not the owner', { who: h.member }, 403],
      ['a stranger', { who: h.stranger }, 403],
      ['the owner’s id on a bearer credential', { bearer: true }, 403],
      ['the owner’s id on an agent session', { kind: 'agent' }, 403],
      ['the owner’s id with no session kind', { kind: null }, 403],
      ['the owner’s paired phone', { phone: true }, 403],
    ];
    for (const [what, as, status] of refusals) {
      expect((await api('/items', {}, as)).status, what).toBe(status);
      expect((await upload('a.pdf', pdf(['text']), as)).status, what).toBe(
        status,
      );
    }
    // A change needs this server's Origin; a missing one is refused too.
    for (const origin of ['http://elsewhere.test', null])
      expect((await upload('a.pdf', pdf(['text']), { origin })).status).toBe(
        403,
      );
    // A read the browser itself labels as cross-site is refused.
    expect(
      (await api('/items', { headers: { 'sec-fetch-site': 'cross-site' } }))
        .status,
    ).toBe(403);
    expect((await list()).items).toEqual([]);
  });

  it('checks the session before a method, a type or a body, and opens no page without it', async () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const others: Who[] = [
      { bearer: true },
      { kind: 'agent' },
      { phone: true },
    ];
    for (const as of others) {
      const what = JSON.stringify(as);
      const odd: [string, RequestInit][] = [
        [`/items/${id}/share`, { method: 'POST', body: 'not json' }],
        [`/items/${id}`, { method: 'POST' }],
        [`/items/${id}/resolve`, {}],
      ];
      for (const [path, init] of odd)
        expect((await api(path, init, as)).status, `${what} ${path}`).toBe(403);
      // The pages answer the same: never an empty page, never "not allowed".
      await expect(
        loadDocuments(event('/documents', {}, as) as never),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        loadDocument({
          ...(event(documentHref(id), {}, as) as object),
          params: { id },
        } as never),
      ).rejects.toMatchObject({ status: 403 });
    }
    await expect(
      loadDocument({
        ...(event('/documents/x') as object),
        params: { id: 'x' },
      } as never),
    ).rejects.toMatchObject({ status: 404 });
    // The choice is a few bytes; more, or no length, is not read at all.
    const json = { 'content-type': 'application/json' };
    for (const headers of [
      { ...json, 'content-length': '50000000' },
      { ...json, 'content-length': 'unknown' },
    ])
      expect(
        (
          await api(`/items/${id}/share`, {
            method: 'POST',
            headers,
            body: '{"on":true}',
          })
        ).status,
      ).toBe(400);
  });

  it('refuses what is not one PDF, before anything is kept', async () => {
    const text = new FormData();
    text.set('file', new File(['hello'], 'note.txt', { type: 'text/plain' }));
    expect((await api('/items', { method: 'POST', body: text })).status).toBe(
      415,
    );
    // A PDF by name only.
    expect((await upload('fake.pdf', new Uint8Array([1, 2, 3]))).status).toBe(
      415,
    );
    expect((await list()).items).toEqual([]);
    expect(DOCUMENT_MAX_BYTES).toBe(MAX_INTAKE_UPLOAD_BYTES);
  });

  it('keeps a PDF in the profile and reads its text on this computer, with no network', async () => {
    const kept = await upload(
      'water-bill.pdf',
      pdf(['Invoice 4417 total 120.50', 'Second page text']),
    );
    expect(kept.status).toBe(202);
    bill = ((await kept.json()) as { id: string }).id;
    expect((await settled(bill)).state).toBe('unresolved');

    const loaded = await api(`/items/${bill}`);
    expect(loaded.status).toBe(200);
    const { view } = (await loaded.json()) as {
      view: { evidence: { viewUrl: string }[] };
    };
    const body = JSON.stringify(view);
    expect(body).toContain('Invoice 4417 total 120.50');
    expect(body).toContain('Second page text');

    // The stored original is under the profile's assets folder and nowhere
    // else, and the address the page shows it at round-trips through the routes.
    expect(existsSync(join(h.dir, 'assets', 'intake'))).toBe(true);
    const address = view.evidence[0].viewUrl;
    expect(address.startsWith(`${DOCUMENTS_API_BASE}/items/${bill}/`)).toBe(
      true,
    );
    const original = await documentsGet(event(address));
    expect(original.status).toBe(200);
    expect(original.headers.get('content-type')).toBe('application/pdf');
    expect(original.headers.get('content-security-policy')).toContain(
      "default-src 'none'",
    );
    expect(
      Buffer.from(await original.arrayBuffer())
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-');
    // Nobody else gets the original either.
    expect(
      (await documentsGet(event(address, {}, { bearer: true }))).status,
    ).toBe(403);

    expect(blocked).toEqual([]);
    const lines = readFileSync(guardLog, 'utf8');
    // The guard ran in the extraction worker, and blocked nothing.
    expect(lines).toMatch(/^loaded$/m);
    expect(lines).not.toMatch(/blocked/);
  }, 90_000);

  it('says so when a page has no text, without sending it anywhere', async () => {
    const kept = await upload('scan.pdf', pdf(['']));
    scan = ((await kept.json()) as { id: string }).id;
    expect((await settled(scan)).state).toBe('failed');
    expect((await list()).reasons?.[scan]).toBe('no_text');
    expect(blocked).toEqual([]);
    expect(readFileSync(guardLog, 'utf8')).not.toMatch(/blocked/);
  }, 90_000);

  it('lists what waits on the owner under one fixed phrase, never a file name', async () => {
    const waiting = await loadAttention(h.owner);
    expect(waiting.map(({ title }) => title)).toEqual([
      DOCUMENT_ATTENTION_TITLE,
      DOCUMENT_ATTENTION_TITLE,
    ]);
    expect(waiting.map(({ href }) => href).sort()).toEqual(
      [documentHref(bill), documentHref(scan)].sort(),
    );
    expect(JSON.stringify(waiting)).not.toMatch(/water-bill|scan\.pdf|4417/);
    expect(attentionSources.map(({ id }) => id)).toContain('documents');
  });

  it('keeps documents out of record routes, the change feed and staff tools', async () => {
    for (const model of ['IntakeItem', 'intake_items', 'Asset', 'Tag']) {
      const response = await records({
        ...(event(`/api/shell/records/${model}`) as object),
        params: { model },
      } as never);
      expect(response.status, model).toBeGreaterThanOrEqual(400);
      expect(await response.text()).not.toMatch(/water-bill|4417/);
    }
    const tables = documentTables();
    expect(tables.size).toBeGreaterThan(15);
    for (const table of ['intake_items', 'intake_evidence', 'assets'])
      expect(tables.has(table), table).toBe(true);
    const offered = await authorizeChangeFeedForOwner({
      locals: { user: { id: h.owner.id }, tenantId: h.owner.tenantId },
      tables: undefined,
    });
    expect(offered.length).toBeGreaterThan(0);
    expect(offered.filter((table) => tables.has(table))).toEqual([]);
    expect(
      await authorizeChangeFeedForOwner({
        locals: { user: { id: h.owner.id }, tenantId: h.owner.tenantId },
        tables: ['intake_items', 'assets'],
      }),
    ).toEqual([]);
    expect(await toolNames(h.member)).not.toEqual(
      expect.arrayContaining(['documents_find']),
    );
    await expect(
      callTool(h.member, 'documents_read', { id: bill }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('lets an AI read a document only after the owner allowed that one', async () => {
    expect(await toolNames(h.owner)).toEqual(
      expect.arrayContaining(['documents_find', 'documents_read']),
    );
    const text = (response: { content: unknown }) =>
      JSON.stringify(response.content);

    // Not allowed yet: not listed, not even by name, and not read.
    const hidden = await callTool(h.owner, 'documents_find', {});
    expect(hidden.structuredContent).toMatchObject({
      documents: [],
      notShared: 2,
    });
    expect(text(hidden)).not.toMatch(/water-bill|scan\.pdf/);
    const refused = await callTool(h.owner, 'documents_read', { id: bill });
    expect(refused.isError).toBe(true);
    expect(text(refused)).not.toContain('4417');

    // Only the owner's browser session makes the choice.
    const share = (on: boolean, as: Who = {}) =>
      documentsPost(
        event(
          documentShareUrl(bill),
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ on }),
          },
          as,
        ),
      );
    expect((await share(true, { bearer: true })).status).toBe(403);
    expect((await share(true, { kind: 'agent' })).status).toBe(403);
    expect((await share(true, { who: h.member })).status).toBe(403);
    expect((await share(true, { origin: null })).status).toBe(403);
    expect(
      (
        (await loadDocument({
          ...(event(documentHref(bill)) as object),
          params: { id: bill },
        } as never)) as { shared: boolean }
      ).shared,
    ).toBe(false);

    expect((await share(true)).status).toBe(200);
    expect(
      await (await documentsGet(event(documentShareUrl(bill)))).json(),
    ).toEqual({ shared: true });
    const found = await callTool(h.owner, 'documents_find', { name: 'water' });
    expect(found.structuredContent).toMatchObject({
      documents: [{ id: bill, name: 'water-bill.pdf' }],
    });
    const read = await callTool(h.owner, 'documents_read', { id: bill });
    expect(read.isError).toBeUndefined();
    expect(text(read)).toContain('Invoice 4417 total 120.50');
    // The other document stays out of reach.
    expect(
      (await callTool(h.owner, 'documents_read', { id: scan })).isError,
    ).toBe(true);

    // Stopping it takes effect on the next call.
    expect((await share(false)).status).toBe(200);
    expect(
      (await callTool(h.owner, 'documents_read', { id: bill })).isError,
    ).toBe(true);
    expect(UI_BASE).toBe(DOCUMENTS_API_BASE);
  });

  it('gives the owner’s key the two read tools only with assistant use, and never a way to allow a document', async () => {
    const key = (scopes: string[]): Principal => ({
      ...h.owner,
      scopes,
      identity: { kind: 'api-key' } as never,
    });
    expect(await toolNames(key(['assistant.use']))).toEqual(
      expect.arrayContaining(['documents_find', 'documents_read']),
    );
    expect(await toolNames(key(['appearance.manage']))).not.toEqual(
      expect.arrayContaining(['documents_find']),
    );
    await expect(
      callTool(key(['appearance.manage']), 'documents_read', { id: bill }),
    ).rejects.toMatchObject({ status: 403 });
    // No tool adds, closes or allows a document: those are the owner's own.
    expect(
      (await toolNames(h.owner)).filter((name) => /document/i.test(name)),
    ).toEqual(['documents_find', 'documents_read']);
  });

  it('keeps the owner’s choices in one record only the share route writes, and bounds it', async () => {
    const { createPreferenceStore } = await import(
      '@happyvertical/smrt-preferences'
    );
    const store = () => createPreferenceStore({ db: h.db });
    const full = {
      ids: Array.from(
        { length: MAX_SHARED_DOCUMENTS },
        (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      ),
    };
    // Acting as the owner without that permission is refused by the store.
    const refused = await runAs(h.owner, async () =>
      store().save('documents-online-ai', 'default', {
        scope: 'user',
        payload: { ids: [bill] },
        revision: null,
      }),
    );
    expect(refused).toMatchObject({ ok: false });
    expect(
      (await callTool(h.owner, 'documents_read', { id: bill })).isError,
    ).toBe(true);
    // A full record refuses one more, in words the page can show.
    const filled = await runAs(
      { ...h.owner, scopes: ['documents.share'] },
      async () =>
        store().save('documents-online-ai', 'default', {
          scope: 'user',
          payload: full,
          revision: null,
        }),
    );
    expect(filled).toMatchObject({ ok: true });
    const share = (on: boolean) =>
      documentsPost(
        event(documentShareUrl(bill), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ on }),
        }),
      );
    const over = await share(true);
    expect(over.status).toBe(400);
    expect(await over.json()).toEqual({ code: 'invalid' });
    // Emptied again for the tests that follow.
    await runAs({ ...h.owner, scopes: ['documents.share'] }, async () => {
      const state = await store().load('documents-online-ai', 'default');
      await store().save('documents-online-ai', 'default', {
        scope: 'user',
        payload: { ids: [] },
        revision: state.user?.revision ?? null,
      });
    });
  });

  it('closes a document as handled, bound to what the owner last saw', async () => {
    const loaded = await api(`/items/${bill}`);
    const etag = loaded.headers.get('etag') as string;
    const close = (headers: Record<string, string>) =>
      api(`/items/${bill}/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ requestId: crypto.randomUUID() }),
      });
    expect((await close({})).status).toBe(428);
    expect((await close({ 'if-match': '"stale"' })).status).toBe(412);
    expect((await close({ 'if-match': etag })).status).toBe(200);
    const row = (await list()).items.find(({ item }) => item.id === bill);
    expect(row?.state).toBe('resolved');
    // It no longer waits on the owner; the unreadable one still does.
    expect((await loadAttention(h.owner)).map(({ href }) => href)).toEqual([
      documentHref(scan),
    ]);
  });

  it('puts its jobs on a queue of its own, which the import runner never claims', async () => {
    // The workbook import runner names no queue, so it claims `default` only.
    const { rows } = await h.db.query('SELECT DISTINCT queue FROM _smrt_jobs');
    expect(rows.map((row) => (row as { queue: string }).queue)).toEqual([
      'ingestion',
    ]);
  });

  it('stops the queue and lets its job handler go at shutdown', async () => {
    expect(listJobHandlers().join(' ')).toMatch(/local-intake/);
    await stopDocuments();
    releaseDocuments();
    expect(listJobHandlers().join(' ')).not.toMatch(/local-intake/);
  });
});

describe('pages without text, and a stop in the middle', () => {
  let failNext = false;
  beforeAll(async () => {
    h = await openShell({ documents: true });
    resetDocuments();
    setDocumentSeams({
      // Stands in for the desktop app's helper (Apple Vision): this computer
      // reads the page, and the text is recorded as recognised.
      recognizePages: async (_bytes, pages) => {
        if (failNext) throw new Error('the reader crashed');
        return new Map(pages.map((page) => [page, { text: 'Scanned words' }]));
      },
    });
    await registerDocumentJobs();
    await startDocuments();
  });
  afterAll(async () => {
    await stopDocuments();
    resetDocuments();
    await h.close();
  });

  it('reads a scanned page on this computer when the desktop app can', async () => {
    const kept = await upload('scan.pdf', pdf(['']));
    const id = ((await kept.json()) as { id: string }).id;
    expect((await settled(id)).state).toBe('unresolved');
    const body = await (await api(`/items/${id}`)).text();
    expect(body).toContain('Scanned words');
    expect(body).toContain('apple-vision');
  }, 90_000);

  it('leaves a document whose reading crashed as failed, never stuck', async () => {
    failNext = true;
    const kept = await upload('crash.pdf', pdf(['']));
    const id = ((await kept.json()) as { id: string }).id;
    expect((await settled(id)).state).toBe('failed');
    failNext = false;
  }, 90_000);

  it('reads at the next start a document added while the queue was stopped', async () => {
    await stopDocuments();
    const kept = await upload('later.pdf', pdf(['Added while stopped']));
    expect(kept.status).toBe(202);
    const id = ((await kept.json()) as { id: string }).id;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const waiting = (await list()).items.find(({ item }) => item.id === id);
    expect(['received', 'processing']).toContain(waiting?.state);
    await startDocuments();
    expect((await settled(id)).state).toBe('unresolved');
    expect(await (await api(`/items/${id}`)).text()).toContain(
      'Added while stopped',
    );
  }, 90_000);
});
