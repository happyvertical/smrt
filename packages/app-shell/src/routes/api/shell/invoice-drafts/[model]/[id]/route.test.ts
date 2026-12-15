import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setOwnerCheck } from '#lib/server/owner.js';
import { EngineError } from '../../../../../../engine/errors.ts';
import { POST } from './+server.js';

const services = vi.hoisted(() => ({ hostFor: vi.fn(), create: vi.fn() }));
vi.mock('#lib/server/host.js', async (actual) => ({
  ...(await actual<typeof import('#lib/server/host.js')>()),
  hostFor: services.hostFor,
}));

const url = new URL(
  'https://shell.example/api/shell/invoice-drafts/Sale/sale-1',
);
const body = {
  targetModel: 'Invoice',
  expectedRevision: 'a'.repeat(64),
  attemptId: 'a7d138a7-aa48-481e-8a47-eaf3f295583e',
  facts: { organization: 'Juniper Farm' },
};

function call(
  actor: string | null,
  input: unknown = body,
  origin = url.origin,
) {
  return POST({
    request: new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify(input),
    }),
    url,
    params: { model: 'Sale', id: 'sale-1' },
    locals: actor
      ? { user: { id: actor }, tenantId: 'farm', permissions: [] }
      : {},
  } as never);
}

beforeEach(() => {
  vi.resetAllMocks();
  setOwnerCheck(
    async (principal) =>
      principal.id === 'owner' && principal.tenantId === 'farm',
  );
  services.hostFor.mockResolvedValue({
    def: { format: 1, name: 'Farm', recipes: [], models: {} },
    createInvoiceDraft: services.create,
  });
  services.create.mockResolvedValue({ model: 'Invoice', id: 'draft-1' });
});

afterEach(() => setOwnerCheck(null));

it('rejects signed-out sessions, staff and cross-origin submissions before accessing the host', async () => {
  expect((await call(null)).status).toBe(401);
  expect((await call('staff')).status).toBe(403);
  expect((await call('owner', body, 'https://other.example')).status).toBe(403);
  expect(services.hostFor).not.toHaveBeenCalled();
});

it('uses one typed live authority call with the authenticated principal and the original attempt id', async () => {
  const response = await call('owner');
  expect(response.status).toBe(201);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ model: 'Invoice', id: 'draft-1' });
  expect(services.hostFor).toHaveBeenCalledExactlyOnceWith('live');
  expect(services.create).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ tenantId: 'farm' }),
    {
      source: { model: 'Sale', id: 'sale-1' },
      ...body,
    },
  );
});

it('rejects extra body fields without writing and forwards an authoritative conflict', async () => {
  const refused = await call('owner', { ...body, facts: { total: '1.00' } });
  expect(refused.status).toBe(400);
  expect(services.hostFor).not.toHaveBeenCalled();
  services.create.mockRejectedValue(
    new EngineError('Review the current sale again.', 'refused'),
  );
  const stale = await call('owner');
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ code: 'refused' });
});

it('returns a recovered invoice as a read and forwards explicit intent separately', async () => {
  services.create.mockResolvedValue({
    model: 'Invoice',
    id: 'saved',
    reused: true,
    generation: 2,
  });
  const response = await call('owner', {
    ...body,
    afterRecordId: 'older-draft',
    afterGeneration: 1,
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    model: 'Invoice',
    id: 'saved',
    reused: true,
    generation: 2,
  });
  expect(services.create).toHaveBeenCalledWith(
    expect.objectContaining({ tenantId: 'farm' }),
    expect.objectContaining({
      afterRecordId: 'older-draft',
      afterGeneration: 1,
    }),
  );
  expect((await call('owner', { ...body, afterRecordId: {} })).status).toBe(
    400,
  );
  expect(services.create).toHaveBeenCalledTimes(1);
});
