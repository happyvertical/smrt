// What a host sets when it mounts local intake: where the owner's routes live
// and the names its records are stored under. (The intake itself is exercised
// end to end by its two hosts: the App Shell and the cookbook host.)
import { describe, expect, it, vi } from 'vitest';
import { createIntakeClient } from '../svelte/local-intake-client.js';
import {
  DEFAULT_INTAKE_NAMES,
  IntakeError,
  type LocalIntake,
  type OwnerSession,
  reviewOnlyHandler,
} from './intake.js';
import { createIntakeApi } from './intake-api.js';

const ITEM = '5ff2a436-066d-481f-a206-9c2766fe35eb';
const EVIDENCE = '17a04ce2-819d-4e00-97bb-8e67c039cc86';
const session = {} as OwnerSession;

function api(base?: string) {
  const owner = {
    upload: vi.fn(async () => ({ id: ITEM, duplicate: false })),
    list: vi.fn(async () => ({ items: [] })),
    load: vi.fn(async () => ({ view: {}, etag: '"1"' })),
    resolve: vi.fn(async () => {}),
    evidence: vi.fn(async () => ({
      mediaType: 'application/pdf',
      bytes: new TextEncoder().encode('%PDF-1.4\n'),
    })),
  } as unknown as LocalIntake['owner'];
  const asked = vi.fn(async () => session);
  return {
    owner,
    asked,
    handle: (path: string, init?: RequestInit) => {
      const url = new URL(path, 'http://localhost');
      return createIntakeApi({
        owner,
        session: asked,
        ...(base ? { base } : {}),
      }).handle({ url, request: new Request(url, init) });
    },
  };
}

describe('where the routes are mounted', () => {
  it('serves /api/intake when the host names no base', async () => {
    const { handle, owner } = api();
    expect((await handle('/api/intake/items')).status).toBe(200);
    expect(owner.list).toHaveBeenCalledTimes(1);
    expect((await handle('/api/shell/documents/items')).status).toBe(404);
  });

  it('normalizes long slash runs without changing the mounted route', async () => {
    const { handle, owner } = api();
    const slashes = '/'.repeat(20000);
    expect((await handle(`/api/intake/items${slashes}`)).status).toBe(200);
    expect((await handle(`/api/intake/items${slashes}x`)).status).toBe(404);
    expect(owner.list).toHaveBeenCalledTimes(1);
  });

  it('carries the browser submission ID through to the receipt', async () => {
    const { handle, owner } = api();
    const client = createIntakeClient({
      refusals: {
        tooLarge: 'large',
        unsupported: 'unsupported',
        invalid: 'invalid',
      },
      fetch: (path, init) => handle(String(path), init),
    });
    const file = new File(['%PDF-1.4\n'], 'invoice.pdf', {
      type: 'application/pdf',
    });
    await expect(client.upload([file], 'submit-1')).resolves.toEqual({
      itemId: ITEM,
    });
    expect(owner.upload).toHaveBeenCalledWith(session, {
      requestId: 'submit-1',
      filename: file.name,
      bytes: new TextEncoder().encode('%PDF-1.4\n'),
    });
  });

  it('serves only under the base the host names', async () => {
    const base = '/api/shell/documents';
    const { handle, owner, asked } = api(base);
    expect((await handle(`${base}/items`)).status).toBe(200);
    expect((await handle(`${base}/items/${ITEM}`)).status).toBe(200);
    expect((await handle('/api/intake/items')).status).toBe(404);
    // A path that only starts like the base is not under it.
    expect((await handle(`${base}x/items`)).status).toBe(404);
    expect((await handle(`${base}/items/not-an-id`)).status).toBe(404);
    expect(owner.list).toHaveBeenCalledTimes(1);
    // The owner session is asked for before every service call.
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('serves the stored original at the address the default names hand out', async () => {
    const { handle, owner } = api();
    const address = DEFAULT_INTAKE_NAMES.evidenceUrl(ITEM, EVIDENCE);
    const response = await handle(address);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(owner.evidence).toHaveBeenCalledWith(session, ITEM, EVIDENCE);
  });

  it('answers a refusal with its code and never its words', async () => {
    const { handle, asked } = api();
    asked.mockRejectedValueOnce(
      new IntakeError('forbidden', 'Only the owner can do this.'),
    );
    const response = await handle('/api/intake/items');
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: 'forbidden' });
  });

  it('refuses cross-site requests before asking for a session', async () => {
    const { handle, asked } = api();
    const response = await handle('/api/intake/items', {
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(response.status).toBe(403);
    expect(asked).not.toHaveBeenCalled();
  });

  it('binds the browser close request to the last loaded revision', async () => {
    const base = '/api/documents';
    const { handle, owner, asked } = api(base);
    const client = createIntakeClient({
      base,
      refusals: {
        tooLarge: 'large',
        unsupported: 'unsupported',
        invalid: 'invalid',
      },
      fetch: (path, init) => handle(String(path), init),
    });
    const input = {
      itemId: ITEM,
      disposition: 'resolve_no_action' as const,
      requestId: 'close',
    };
    await expect(client.resolve?.(input)).rejects.toMatchObject({
      code: 'stale',
    });
    await client.load(ITEM);
    await client.resolve?.(input);
    expect(owner.resolve).toHaveBeenCalledWith(session, {
      itemId: ITEM,
      etag: '"1"',
      requestId: 'close',
      reason: undefined,
    });
    expect(asked).toHaveBeenLastCalledWith(expect.anything(), true);
    await expect(client.resolve?.(input)).rejects.toMatchObject({
      code: 'stale',
    });
  });
});

describe('the names a host stores intake under', () => {
  it('has defaults that name no product', () => {
    expect(JSON.stringify(DEFAULT_INTAKE_NAMES)).not.toMatch(/tricia/i);
    expect(DEFAULT_INTAKE_NAMES.policyVersions).toHaveLength(3);
  });

  it('builds the review-only handler under the name it is given', () => {
    expect(reviewOnlyHandler().id).toBe(DEFAULT_INTAKE_NAMES.reviewHandler);
    const named = reviewOnlyHandler({ reviewHandler: 'app.review' });
    expect(named.id).toBe('app.review');
    expect(named.operation).toMatchObject({ playbookKey: 'app.review' });
  });
});
