import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listJobHandlers } from '@happyvertical/smrt-jobs';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertPdfUpload,
  createCookbookIntake,
  displayFilename,
  INTAKE_CONFIDENTIAL_SCOPE,
  INTAKE_JOB_HANDLER,
  INTAKE_RETENTION_MS,
  INTAKE_REVIEW_HANDLER,
  intakeAuthorize,
  MAX_INTAKE_UPLOAD_BYTES,
  readPdfUpload,
  reviewOnlyHandler,
} from '../host/intake.js';
import { pdf } from './support/pdf.js';

const jobsFault = vi.hoisted(() => ({ unregisterFails: false }));
vi.mock('@happyvertical/smrt-jobs', async (importOriginal) => {
  const real =
    await importOriginal<typeof import('@happyvertical/smrt-jobs')>();
  return {
    ...real,
    unregisterJobHandler: (name: string) => {
      if (jobsFault.unregisterFails) throw new Error('runner still running');
      return real.unregisterJobHandler(name);
    },
  };
});

const TENANT = '11111111-1111-4111-8111-111111111111';
const OWNER = 'owner-user';
const tx = { transaction: true } as unknown as DatabaseInterface;

const ceiling = (ownerId = OWNER, kind = 'intake-pdf') => ({
  kind,
  ownerId,
  execution: {
    principalId: ownerId,
    permissions: [],
    handlers: [],
    operations: [],
  },
});
const OPERATIONS = ['receive', 'read', 'process', 'delete'] as const;

describe('who may reach a document', () => {
  const seen: Array<{ user: string; db: unknown }> = [];
  const authorize = intakeAuthorize(async (_tenant, user, db) => {
    seen.push({ user, db });
    return user === OWNER;
  });
  const allowed = (
    actorId: string,
    operation: (typeof OPERATIONS)[number],
    captured: Record<string, unknown> = ceiling(),
    confidentialScopeId = INTAKE_CONFIDENTIAL_SCOPE,
  ) =>
    authorize({
      scope: { tenantId: TENANT, actorId, confidentialScopeId },
      operation,
      capturedCeiling: captured,
      db: tx,
    });

  it('allows the owner session for every operation on the owner own item, and checks live ownership on the handed executor', async () => {
    for (const operation of OPERATIONS)
      expect(await allowed(`owner:${OWNER}`, operation), operation).toBe(true);
    expect(seen.every((entry) => entry.db === tx)).toBe(true);
  });

  it('refuses the assistant, an MCP client, a plugin-delegated token and a bare user id for every operation', async () => {
    const actors = [
      OWNER, // plugin-delegated tokens and MCP calls run as the owner's own id
      `assistant:thread-1`,
      `assistant:thread-1/task`,
      `client:Claude#token-1`,
      `client:Claude#*`,
      'agent',
      '',
      'worker',
      'owner:',
    ];
    for (const actor of actors)
      for (const operation of OPERATIONS)
        expect(await allowed(actor, operation), `${actor}/${operation}`).toBe(
          false,
        );
  });

  it('refuses an owner session that is not the owner, or that names another owner item', async () => {
    for (const operation of OPERATIONS) {
      expect(await allowed('owner:someone-else', operation)).toBe(false);
      expect(
        await allowed(`owner:${OWNER}`, operation, ceiling('someone-else')),
      ).toBe(false);
      expect(
        await allowed(`owner:${OWNER}`, operation, ceiling(OWNER, 'other')),
      ).toBe(false);
      expect(await allowed(`owner:${OWNER}`, operation, {})).toBe(false);
    }
  });

  it('refuses any other confidential scope', async () => {
    for (const operation of OPERATIONS)
      expect(
        await allowed(`owner:${OWNER}`, operation, ceiling(), 'someone-elses'),
      ).toBe(false);
  });

  it('lets the host worker process, read and delete a live owner receipt, and never receive', async () => {
    expect(await allowed('worker:intake', 'receive')).toBe(false);
    for (const operation of ['read', 'process', 'delete'] as const)
      expect(await allowed('worker:intake', operation), operation).toBe(true);
    // Only for a receipt a live owner submitted.
    for (const operation of ['read', 'process', 'delete'] as const) {
      expect(
        await allowed('worker:intake', operation, ceiling('someone-else')),
      ).toBe(false);
      expect(
        await allowed('worker:intake', operation, ceiling(OWNER, 'other')),
      ).toBe(false);
      expect(await allowed('worker:intake', operation, {})).toBe(false);
    }
  });
});

describe('owner sessions', () => {
  const make = (isOwner: boolean) =>
    createCookbookIntake({
      database: async () => {
        throw new Error('no database in this test');
      },
      isOwner: async () => isOwner,
      assetsDirectory: async () => '/nonexistent',
    });
  const bytes = pdf(['x']);

  it('are minted only for the tenant owner', async () => {
    await expect(
      make(false).session({ tenantId: TENANT, userId: 'someone' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      make(true).session({ tenantId: '', userId: OWNER }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      make(true).session({ tenantId: TENANT, userId: OWNER }),
    ).resolves.toMatchObject({ userId: OWNER });
  });

  it('are the only way in: a lookalike principal, a copy or another module cannot use the service', async () => {
    const intake = make(true);
    const minted = await intake.session({ tenantId: TENANT, userId: OWNER });
    const input = { filename: 'a.pdf', bytes };
    for (const forged of [
      { tenantId: TENANT, userId: OWNER },
      { ...minted },
      structuredClone(minted),
      null,
      undefined,
    ])
      await expect(
        intake.owner.upload(forged as never, input),
      ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      intake.owner.get({ tenantId: TENANT, userId: OWNER } as never, 'x'),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      intake.owner.remove({ tenantId: TENANT, userId: OWNER } as never, 'x'),
    ).rejects.toMatchObject({ code: 'forbidden' });
    // A session minted by another host instance is not this one's.
    await expect(
      intake.owner.upload(
        await make(true).session({ tenantId: TENANT, userId: OWNER }),
        input,
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('what an upload may be', () => {
  const real = pdf(['A page']);
  const form = (files: Array<[string, File]>) => {
    const body = new FormData();
    for (const [field, file] of files) body.append(field, file);
    return body;
  };
  const request = (
    body: BodyInit | null,
    headers: Record<string, string> = {},
  ) =>
    new Request('http://127.0.0.1/upload', { method: 'POST', body, headers });

  it('accepts a %PDF- file named .pdf, in any case', () => {
    expect(() => assertPdfUpload('invoice.pdf', real)).not.toThrow();
    expect(() => assertPdfUpload('INVOICE.PDF', real)).not.toThrow();
  });

  it('refuses a wrong signature, a wrong extension, an empty file and an oversized one', () => {
    const text = new TextEncoder().encode('%PDX-1.4 ...');
    expect(() => assertPdfUpload('a.pdf', text)).toThrow(/PDF/);
    expect(() => assertPdfUpload('a.txt', real)).toThrow(/PDF/);
    expect(() => assertPdfUpload('a.pdf.exe', real)).toThrow(/PDF/);
    expect(() => assertPdfUpload('a', real)).toThrow(/PDF/);
    expect(() => assertPdfUpload(undefined, real)).toThrow(/PDF/);
    expect(() => assertPdfUpload('a.pdf', new Uint8Array(0))).toThrow(/empty/);
    const big = new Uint8Array(MAX_INTAKE_UPLOAD_BYTES + 1);
    big.set(real.slice(0, 8));
    expect(() => assertPdfUpload('a.pdf', big)).toThrow(/too large/);
  });

  it('stays safely under the 64 MiB body limit', () => {
    expect(MAX_INTAKE_UPLOAD_BYTES).toBeLessThan(64 * 1024 * 1024 - 512 * 1024);
  });

  it('reads exactly one file from a multipart form', async () => {
    const file = new File([real], 'a.pdf');
    await expect(
      readPdfUpload(request(form([['file', file]]))),
    ).resolves.toMatchObject({
      filename: 'a.pdf',
    });
    for (const body of [
      form([
        ['file', file],
        ['file', file],
      ]),
      form([['document', file]]),
      form([]),
    ])
      await expect(readPdfUpload(request(body))).rejects.toMatchObject({
        code: 'invalid',
      });
    await expect(
      readPdfUpload(
        request('{"file":1}', { 'content-type': 'application/json' }),
      ),
    ).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('refuses a body that declares itself too large without reading it', async () => {
    const sent = new Request('http://127.0.0.1/upload', {
      method: 'POST',
      body: new ReadableStream(),
      // @ts-expect-error duplex is required for a streamed body
      duplex: 'half',
      headers: {
        'content-type': 'multipart/form-data; boundary=x',
        'content-length': String(MAX_INTAKE_UPLOAD_BYTES * 2),
      },
    });
    await expect(readPdfUpload(sent)).rejects.toMatchObject({
      code: 'too_large',
    });
    expect(sent.bodyUsed).toBe(false);
  });

  it('uses a client file name for display only', () => {
    expect(displayFilename('../../etc/passwd.pdf')).toBe('passwd.pdf');
    expect(displayFilename('C:\\Users\\x\\scan.pdf')).toBe('scan.pdf');
    expect(displayFilename('a\u0000b\nc.pdf')).toBe('abc.pdf');
    expect(
      displayFilename('x'.repeat(500) + '.pdf')?.length,
    ).toBeLessThanOrEqual(200);
    expect(displayFilename('')).toBeUndefined();
    expect(displayFilename(42)).toBeUndefined();
  });
});

describe('retention', () => {
  it('is the longest a four-digit-year deadline allows, and a safe integer', () => {
    expect(Number.isSafeInteger(INTAKE_RETENTION_MS)).toBe(true);
    const expires = new Date(Date.now() + INTAKE_RETENTION_MS).toISOString();
    expect(expires).toMatch(/^\d{4}-/);
    expect(Number(expires.slice(0, 4))).toBeGreaterThan(9000);
    // Compared as text in SQL: it must sort after any deadline a person would set.
    expect(
      expires > new Date(Date.now() + 1000 * 365 * 86_400_000).toISOString(),
    ).toBe(true);
  });
});

describe('invariants: nothing but the owner session reaches a document', () => {
  const root = join(import.meta.dirname, '..');
  const files = (dir: string, out: string[] = []): string[] => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.svelte-kit')
        continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) files(path, out);
      else if (/\.(ts|svelte)$/.test(entry.name)) out.push(path);
    }
    return out;
  };
  const sources = [
    ...files(join(root, 'host')),
    ...files(join(root, 'cookbook-template/src')),
  ].map((file) => ({
    file: file.slice(root.length + 1),
    text: readFileSync(file, 'utf8'),
  }));
  const read = (file: string) => sources.find((s) => s.file === file)!.text;
  // The intake itself is shared with the App Shell and lives in
  // smrt-ingestion; this host's files of the same names only re-export it.
  const shared = (file: string) =>
    readFileSync(join(root, '../ingestion/src/local-intake', file), 'utf8');
  /** This host's re-exports of the shared intake, and nothing else. */
  const Shims = [
    'host/document-tools.ts',
    'host/intake-api.ts',
    'host/intake.ts',
    'host/page-text-recognition.ts',
  ];

  it('only host/intake.ts imports or constructs the ingestion service and its asset runtime', () => {
    const imports =
      /from\s+['"]@happyvertical\/smrt-(?:ingestion|assets)[^'"]*['"]|import\(\s*['"]@happyvertical\/smrt-(?:ingestion|assets)|new\s+IngestionService|createAssetRuntime/;
    const named = sources
      .filter((s) => imports.test(s.text))
      .map((s) => s.file);
    // server.ts only names the extraction adapter's type for a test seam; the
    // browser client and the intake pages use the published components'
    // `/svelte` entry (types and views), never the service.
    expect(named.sort()).toEqual(
      [
        'cookbook-template/src/lib/intake-client.ts',
        'cookbook-template/src/routes/intake/+page.svelte',
        'cookbook-template/src/routes/intake/[id]/+page.svelte',
        ...Shims,
        'host/server.ts',
      ]
        .sort()
        .filter((file) => named.includes(file)),
    );
    // The shims name only the shared intake's one entry; none constructs
    // the service or the asset runtime itself.
    for (const file of Shims) {
      expect(read(file), file).not.toMatch(
        /new\s+IngestionService|createAssetRuntime\(/,
      );
      expect(
        new Set(
          [
            ...read(file).matchAll(
              /(?:from\s+|import\()\s*['"](@happyvertical\/smrt-(?:ingestion|assets)[^'"]*)['"]/g,
            ),
          ].map((m) => m[1]),
        ),
        file,
      ).toEqual(new Set(['@happyvertical/smrt-ingestion/local-intake']));
    }
    for (const s of sources) {
      if ([...Shims, 'host/server.ts'].includes(s.file)) continue;
      if (!imports.test(s.text)) continue;
      const specifiers = [
        ...s.text.matchAll(
          /(?:from\s+|import\()\s*['"](@happyvertical\/smrt-(?:ingestion|assets)[^'"]*)['"]/g,
        ),
      ].map((m) => m[1]);
      expect(new Set(specifiers), s.file).toEqual(
        new Set(['@happyvertical/smrt-ingestion/svelte']),
      );
    }
    expect(read('host/server.ts')).not.toMatch(
      /new\s+IngestionService|createAssetRuntime/,
    );
    const serverImports = [
      ...read('host/server.ts').matchAll(
        /(?:from\s+|import\()\s*['"](@happyvertical\/smrt-(?:ingestion|assets)[^'"]*)['"]/g,
      ),
    ].map((m) => m[1]);
    expect(serverImports).toEqual(['@happyvertical/smrt-ingestion/server']);
  });

  it('no cookbook route, tool or MCP definition names the intake service', () => {
    for (const s of sources) {
      if (
        [
          'host/intake.ts',
          'host/intake-api.ts',
          'host/server.ts',
          'host/intake-models.ts',
        ].includes(s.file)
      )
        continue;
      expect(s.text, s.file).not.toMatch(
        /intake\.(?:owner|session|maintain|run)\b|IngestionService|intake_items|IntakeItem/,
      );
    }
  });

  it('server.ts reaches the owner side only inside host.intake, through the session helper', () => {
    const server = read('host/server.ts');
    const uses = [...server.matchAll(/intake\.owner\.(\w+)\(/g)].map(
      (m) => m[1],
    );
    expect(uses.sort()).toEqual(['get', 'pending', 'remove', 'upload']);
    // `pending` (ids and states, no names) is read only by the attention
    // source, and only with a session the helper minted for the verified owner.
    expect(server).toMatch(
      /const verified = await intake\.session\(owner\);\s*return \(await intake\.owner\.pending\(verified\)\)\.map\(/,
    );
    // Two modules take the owner side whole, each with a session helper: the
    // JSON transport, and what the AI may read of documents the owner shared.
    expect(server.match(/\bintake\.owner\b(?!\.)/g)?.length).toBe(2);
    expect(server).toMatch(
      /createDocumentTools\(\{\s*database: [^\n]+\s*owner: intake\.owner,\s*session: intake\.session,\s*\}\)/,
    );
    expect(server).toMatch(
      /createIntakeApi\(\{\s*session: intakeSession,\s*owner: intake\.owner,\s*\}\)/,
    );
    const block = server.slice(
      server.indexOf('    intake: {'),
      server.indexOf('    attention: {'),
    );
    for (const method of ['upload', 'get', 'remove'])
      expect(block).toContain(`intake.owner.${method}(`);
    expect(
      server.replace(block, '').replace(/intake\.owner\.pending\(/, ''),
    ).not.toMatch(/intake\.owner\./);
    // Every owner call takes a session from the helper, and the helper refuses a bearer.
    expect(block.match(/intakeSession\(event, (?:true|false)\)/g)?.length).toBe(
      5,
    );
    const helper = server.slice(
      server.indexOf('const intakeSession'),
      server.indexOf('const intakeFailure'),
    );
    expect(helper).toMatch(/headers\.has\('authorization'\)/);
    expect(helper).toMatch(
      /!principal\) throw new IntakeError\('unauthenticated'/,
    );
    expect(helper).toMatch(/principalKind !== 'human'/);
    expect(helper).toMatch(/headers\.get\('origin'\) !== event\.url\.origin/);
  });

  it('no AI, vision, OCR, speech or proposal provider is configured for ingestion', () => {
    const intake = shared('intake.ts');
    expect(intake).not.toMatch(
      /\b(?:vision|speech|proposals|proposalRead|feedback)\s*:/,
    );
    expect(intake).not.toMatch(/\bocr\s*:/);
    expect(intake).toMatch(/provider:\s*'unpdf'/);
    // The only handler is the review-only one, which can act on nothing.
    expect(intake).toMatch(/handlers:\s*\[reviewOnlyHandler\(names\)\]/);
    expect(intake).not.toMatch(
      /\bhandlers:\s*\[[^\]]*(?:Operation|operation:)/,
    );
  });

  it('the JSON transport asks for the owner session before every service call, and offers no more than the review needs', () => {
    const api = shared('intake-api.ts');
    const sessions = api.match(/options\.session\(event, (?:true|false)\)/g);
    const calls = [...api.matchAll(/options\.owner\.(\w+)\(/g)].map(
      (m) => m[1],
    );
    expect(calls.sort()).toEqual([
      'evidence',
      'list',
      'load',
      'resolve',
      'upload',
    ]);
    expect(sessions?.length).toBe(calls.length);
    // Every changing call demands this server's Origin.
    expect(api).toMatch(
      /options\.session\(event, true\);\s*const file = await readPdfUpload/,
    );
    expect(api).toMatch(
      /async function resolve[\s\S]*?options\.session\(event, true\)/,
    );
    expect(api).not.toMatch(/DELETE|owner\.remove|owner\.get\(/);
  });

  it('the review-only handler can preview, validate, expand or apply nothing', async () => {
    expect(reviewOnlyHandler.id).toBe(INTAKE_REVIEW_HANDLER);
    expect('execution' in reviewOnlyHandler).toBe(false);
    await expect(reviewOnlyHandler.preview({}, {} as never)).rejects.toThrow();
    expect(await reviewOnlyHandler.validate({}, {} as never)).toEqual({
      ok: false,
    });
    await expect(
      (
        reviewOnlyHandler as {
          expand(a: unknown, d: unknown): Promise<unknown>;
        }
      ).expand({}, {}),
    ).rejects.toThrow();
    expect(reviewOnlyHandler.argsSchema).toMatchObject({
      additionalProperties: false,
      properties: {},
    });
  });

  it('keeps intake out of the catalog, the hosted model list and the generic surfaces', () => {
    const generate = read('host/generate.ts');
    // Registered as providers for storage; never part of the expose list.
    expect(generate).toMatch(/INTAKE_PACKAGES/);
    expect(generate).not.toMatch(/INTAKE_MODEL_IDS/);
    expect(read('host/host-owned.ts')).toContain(
      '@happyvertical/smrt-ingestion',
    );
  });
});

describe('intake job handler registration', () => {
  const make = () =>
    createCookbookIntake({
      database: async () => {
        throw new Error('no database in this test');
      },
      isOwner: async () => true,
      assetsDirectory: async () => '/nonexistent',
    });
  const registered = () => listJobHandlers().includes(INTAKE_JOB_HANDLER);
  afterEach(() => {
    jobsFault.unregisterFails = false;
    const left = make();
    left.registerHandler();
    left.release();
  });

  it('lets a second host in one process replace the first host entry', () => {
    const first = make();
    first.registerHandler();
    const second = make();
    expect(() => second.registerHandler()).not.toThrow();
    expect(registered()).toBe(true);
    second.release();
    expect(registered()).toBe(false);
  });

  it('keeps the flag when unregistering fails, so release retries', () => {
    const intake = make();
    intake.registerHandler();
    jobsFault.unregisterFails = true;
    intake.release();
    expect(registered()).toBe(true);
    jobsFault.unregisterFails = false;
    intake.release();
    expect(registered()).toBe(false);
  });
});
