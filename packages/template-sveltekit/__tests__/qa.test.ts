import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SmrtSvelteKitRuntime } from '@happyvertical/smrt-app-runtime/sveltekit';
import type { RequestEvent } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCookbookQa, createQaStore, QA_PERMISSION } from '../host/qa.js';

let root: string;
const actor = { id: 'owner', tenantId: 'owner-tenant' };
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cookbook-qa-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const mark = (sessionId: string | null) => ({
  action: 'mark',
  sessionId,
  view: 'records',
  note: 'layout',
  area: 'table',
});

describe('private QA storage', () => {
  it('is off by default and stores only approved annotations, timestamp and marker IDs', () => {
    const store = createQaStore(root, actor);
    expect(store.execute({ action: 'state' })).toMatchObject({
      enabled: false,
      markers: [],
    });
    expect(() => store.execute(mark(null))).toThrow('qa_session_inactive');
    expect(readdirSync(root)).toEqual([]);
    const { sessionId } = store.execute({ action: 'enable' });
    expect(sessionId).toBeTruthy();
    expect(() =>
      store.execute({
        ...mark(sessionId),
        url: 'https://example.invalid?secret=private',
      }),
    ).toThrow('invalid_annotation');
    expect(() =>
      store.execute({ ...mark(sessionId), note: 'secret password' }),
    ).toThrow('invalid_annotation');
    expect(() => store.execute(mark('wrong'))).toThrow('qa_session_inactive');
    const result = store.execute(mark(sessionId));
    expect(result.markers).toEqual([
      {
        id: 'M001',
        at: expect.any(String),
        build: { revision: null, version: null, fingerprint: null },
        view: 'records',
        note: 'layout',
        area: 'table',
      },
    ]);
    const file = join(root, 'qa', readdirSync(join(root, 'qa'))[0]);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(result);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, 'utf8')).not.toMatch(
      /secret|password|example\.invalid|owner/,
    );
    expect(
      createQaStore(root, { ...actor, tenantId: 'foreign' }).execute({
        action: 'state',
      }),
    ).toMatchObject({ enabled: false, markers: [] });
    expect(createQaStore(root, actor).execute({ action: 'state' })).toEqual(
      result,
    );
    expect(store.execute({ action: 'export' })).toEqual(result);
    expect(store.execute({ action: 'disable' })).toMatchObject({
      enabled: false,
      markers: result.markers,
    });
    expect(() => store.execute(mark(sessionId))).toThrow('qa_session_inactive');
    expect(
      createQaStore(root, actor).execute({ action: 'state' }),
    ).toMatchObject({ enabled: false, markers: result.markers });
    store.execute({ action: 'enable' });
    const reset = store.execute({ action: 'reset' });
    expect(reset.sessionId).not.toBe(sessionId);
    expect(reset.markers).toEqual([]);
    expect(() => store.execute(mark(sessionId))).toThrow('qa_session_inactive');
    store.execute({ action: 'delete' });
    expect(readdirSync(join(root, 'qa'))).toEqual([]);
    expect(store.execute({ action: 'state' })).toMatchObject({
      enabled: false,
      markers: [],
    });
  });
  it('binds marker revision to the capture build and discards invalid launcher metadata', () => {
    const revision = 'a'.repeat(40);
    const fingerprint = 'b'.repeat(64);
    const first = createQaStore(root, actor, {
      revision,
      version: '0.2.0',
      fingerprint,
    });
    const { sessionId } = first.execute({ action: 'enable' });
    expect(first.execute(mark(sessionId)).markers[0].build).toEqual({
      revision,
      version: '0.2.0',
      fingerprint,
    });
    const restarted = createQaStore(root, actor, {
      revision: 'https://host/path?secret=secret',
      version: 'private',
      fingerprint: 'private/path',
    });
    const result = restarted.execute(mark(sessionId));
    expect(result.build).toEqual({
      revision: null,
      version: null,
      fingerprint: null,
    });
    expect(result.markers[0].build).toEqual({
      revision,
      version: '0.2.0',
      fingerprint,
    });
    expect(result.markers[1].build).toEqual({
      revision: null,
      version: null,
      fingerprint: null,
    });
    const contents = readFileSync(
      join(root, 'qa', readdirSync(join(root, 'qa'))[0]),
      'utf8',
    );
    expect(contents).not.toMatch(/secret|private|https/);
  });
  it('projects retained reports through the safe shape before export and can delete corrupted evidence', () => {
    const store = createQaStore(root, actor);
    const { sessionId } = store.execute({ action: 'enable' });
    const report = store.execute(mark(sessionId));
    const file = join(root, 'qa', readdirSync(join(root, 'qa'))[0]);
    writeFileSync(
      file,
      JSON.stringify({
        ...report,
        leakedRecord: 'private record',
        markers: [{ ...report.markers[0], url: 'https://secret' }],
      }),
    );
    expect(store.execute({ action: 'export' })).toEqual(report);
    writeFileSync(
      file,
      JSON.stringify({
        ...report,
        markers: [{ ...report.markers[0], note: 'private record' }],
      }),
    );
    expect(() => store.execute({ action: 'export' })).toThrow(
      'report_unavailable',
    );
    expect(store.execute({ action: 'delete' })).toMatchObject({
      enabled: false,
      markers: [],
    });
  });
  it('refuses unbounded storage without silently dropping old evidence', () => {
    const store = createQaStore(root, actor);
    const { sessionId } = store.execute({ action: 'enable' });
    for (let i = 0; i < 100; i++) store.execute(mark(sessionId));
    expect(() => store.execute(mark(sessionId))).toThrow('report_full');
    expect(store.execute({ action: 'state' }).markers.length).toBe(100);
  });
});

function runtime(profile = 'local') {
  return {
    resolvedRuntime: async () => ({ profile }),
    sessionCookie: { name: 'sid' },
    localRuntime: async () => ({
      paths: { root },
      restoreSession: async (id: string) =>
        id === 'sid'
          ? {
              sessionId: 'sid-row',
              user: { id: actor.id },
              tenantId: actor.tenantId,
              parent: null,
              permissionCeiling: null,
              authMethod: 'local-bootstrap',
            }
          : null,
      mcpTokens: {
        isOwnerSession: async (p: { userId: string; tenantId: string }) =>
          p.userId === actor.id && p.tenantId === actor.tenantId,
      },
    }),
  } as unknown as SmrtSvelteKitRuntime;
}
function event(
  body?: Record<string, unknown>,
  opts: {
    origin?: string;
    peer?: string;
    authorized?: boolean;
    tenantId?: string;
    grant?: boolean;
    bearer?: boolean;
  } = {},
) {
  const url = new URL('http://127.0.0.1:3456/api/cookbook/qa');
  return {
    url,
    request: new Request(url, {
      method: body ? 'POST' : 'GET',
      headers: {
        host: url.host,
        origin: opts.origin ?? url.origin,
        'content-type': 'application/json',
        ...(opts.bearer ? { authorization: 'Bearer invalid' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    getClientAddress: () => opts.peer ?? '127.0.0.1',
    cookies: { get: () => (opts.authorized === false ? undefined : 'sid') },
    locals: {
      user: { id: actor.id },
      tenantId: opts.tenantId ?? actor.tenantId,
      sessionId: 'sid-row',
      permissions: opts.grant === false ? [] : [QA_PERMISSION],
    },
  } as unknown as RequestEvent;
}
describe('QA authorization', () => {
  it('denies remote, absent session, absent grant, foreign tenant, bearer and cross-origin writes', async () => {
    const qa = createCookbookQa(runtime());
    for (const opts of [
      { peer: '10.0.0.2' },
      { authorized: false },
      { grant: false },
      { tenantId: 'foreign' },
      { bearer: true },
      { origin: 'https://foreign.example' },
    ])
      expect((await qa.handle(event({ action: 'enable' }, opts))).status).toBe(
        403,
      );
    expect(
      (
        await createCookbookQa(runtime('deployed')).handle(
          event({ action: 'enable' }),
        )
      ).status,
    ).toBe(403);
    expect(readdirSync(root)).toEqual([]);
    expect(await qa.available(event())).toBe(true);
    const enabled = await qa.handle(event({ action: 'enable' }));
    expect(enabled.status).toBe(200);
    const report = await enabled.json();
    expect((await qa.handle(event(mark(report.sessionId)))).status).toBe(200);
    const exported = await qa.handle(event({ action: 'export' }));
    expect(exported.headers.get('content-disposition')).toBe(
      'attachment; filename="qa-report.json"',
    );
    expect((await exported.json()).markers).toHaveLength(1);
  });
  it('allows separately scoped local MCP inspection only while enabled, denies absent/foreign scope', async () => {
    const qa = createCookbookQa(runtime());
    const scope = new Set([QA_PERMISSION]);
    expect(
      await qa.tools(event(undefined, { bearer: true }), actor, scope, true),
    ).toEqual([]);
    await qa.handle(event({ action: 'enable' }));
    expect(
      await qa.tools(
        event(undefined, { bearer: true }),
        actor,
        new Set(),
        true,
      ),
    ).toEqual([]);
    expect(
      await qa.tools(
        event(undefined, { bearer: true }),
        { ...actor, tenantId: 'foreign' },
        scope,
        true,
      ),
    ).toEqual([]);
    const tools = await qa.tools(
      event(undefined, { bearer: true }),
      actor,
      scope,
      true,
    );
    expect(tools.map((tool) => tool.name)).toEqual(['qa_state', 'qa_export']);
    const inspect = tools[0];
    const invoke = (principal: object) =>
      inspect.execute({ arguments: {}, principal } as never);
    await expect(invoke({ ...actor, scopes: [] })).rejects.toThrow(
      'not_allowed',
    );
    await expect(
      invoke({ ...actor, scopes: [QA_PERMISSION] }),
    ).resolves.toMatchObject({ structuredContent: { enabled: true } });
    await qa.handle(event({ action: 'disable' }));
    await expect(invoke({ ...actor, scopes: [QA_PERMISSION] })).rejects.toThrow(
      'not_allowed',
    );
    expect(
      (await qa.tools(event(), actor, scope, false)).map((tool) => tool.name),
    ).toContain('qa_delete');
  });
});
