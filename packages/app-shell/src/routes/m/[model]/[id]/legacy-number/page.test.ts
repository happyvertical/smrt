import { error } from '@sveltejs/kit';
import { beforeEach, expect, it, vi } from 'vitest';
import { EngineError } from '../../../../../engine/errors.ts';
import { actions, load } from './+page.server.js';

const services = vi.hoisted(() => ({
  owner: vi.fn(),
  principal: vi.fn(),
  host: vi.fn(),
  preview: vi.fn(),
  reserve: vi.fn(),
}));

vi.mock('#lib/server/http.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#lib/server/http.js')>();
  return {
    ...actual,
    ownerOf: (event: Parameters<typeof actual.ownerOf>[0]) => {
      actual.assertSameOrigin(event);
      return services.owner(event);
    },
    loadError: async (cause: { status: 401 | 403 }) => error(cause.status),
  };
});
vi.mock('#lib/server/host.js', () => ({ hostFor: services.host }));
vi.mock('#lib/server/owner.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/server/owner.js')>()),
  authorCaller: services.principal,
}));

const review = {
  kind: 'purchase-order',
  reference: 'po-0007',
  date: '2025-03-14',
  sourceRevision: 'a'.repeat(64),
  settingsRevision: 2,
  preview: { ok: true, number: 'PO-0007', counter: 7 },
};
const reviewed = {
  expectedSourceRevision: review.sourceRevision,
  expectedSettingsRevision: String(review.settingsRevision),
};
const owner = { id: 'synthetic-owner' };
const principal = { userId: owner.id, tenantId: 'synthetic-tenant' };
const runtime = {
  previewOfficialDocumentNumber: services.preview,
  adoptOfficialDocumentNumber: services.reserve,
};

function request({
  query = '',
  body,
  origin = 'https://shell.example',
  model = 'PurchaseOrder',
  id = 'archived-7',
}: {
  query?: string;
  body?: Record<string, string>;
  origin?: string;
  model?: string;
  id?: string;
} = {}) {
  const url = new URL(
    `https://shell.example/m/${model}/${id}/legacy-number${query}`,
  );
  return {
    url,
    request: new Request(
      url,
      body
        ? {
            method: 'POST',
            body: new URLSearchParams(body),
            headers: { origin },
          }
        : undefined,
    ),
    params: { model, id },
    setHeaders: vi.fn(),
    depends: vi.fn(),
    locals: {
      i18n: {
        messages: {
          'app_shell.transaction_print.unavailable': 'Transaction unavailable.',
        },
      },
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  services.owner.mockResolvedValue(owner);
  services.principal.mockReturnValue(principal);
  services.host.mockResolvedValue(runtime);
  services.preview.mockResolvedValue(review);
  services.reserve.mockResolvedValue('PO-0007');
});

it('reads the existing historical reference privately through the live owner host', async () => {
  const event = request({ query: '?lang=es' });
  expect(await load(event as never)).toEqual({
    review,
    backHref: '/m/PurchaseOrder/archived-7?lang=es',
  });
  expect(event.setHeaders).toHaveBeenCalledWith({
    'cache-control': 'private, no-store',
  });
  expect(services.host).toHaveBeenCalledExactlyOnceWith('live');
  expect(services.principal).toHaveBeenCalledExactlyOnceWith(owner, runtime);
  expect(services.preview).toHaveBeenCalledExactlyOnceWith(
    principal,
    'PurchaseOrder',
    'archived-7',
  );
  expect(services.reserve).not.toHaveBeenCalled();
});

it.each([
  401, 403,
] as const)('refuses an unauthorised caller (%s) before reading data or POST fields', async (status) => {
  services.owner.mockRejectedValue({ status });
  const event = request({ body: reviewed });
  await expect(load(request() as never)).rejects.toMatchObject({ status });
  await expect(actions.default(event as never)).rejects.toMatchObject({
    status,
  });
  expect(event.request.bodyUsed).toBe(false);
  expect(services.host).not.toHaveBeenCalled();
  expect(services.reserve).not.toHaveBeenCalled();
});

it('rejects a foreign origin before acting on the owner session', async () => {
  const event = request({
    body: reviewed,
    origin: 'https://elsewhere.example',
  });
  await expect(actions.default(event as never)).rejects.toMatchObject({
    status: 403,
  });
  expect(event.request.bodyUsed).toBe(false);
  expect(services.owner).not.toHaveBeenCalled();
  expect(services.host).not.toHaveBeenCalled();
});

it('hides unavailable, issued, or otherwise ineligible historical records', async () => {
  services.preview.mockResolvedValue(null);
  for (const attempt of [
    load(request() as never),
    actions.default(request({ body: reviewed }) as never),
  ])
    await expect(attempt).rejects.toMatchObject({ status: 404 });
  expect(services.reserve).not.toHaveBeenCalled();
});

it.each([
  'pattern-conflict',
  'number-conflict',
  'source-conflict',
] as const)('shows %s and refuses a forced reservation', async (reason) => {
  const preview = { ok: false, reason };
  services.preview.mockResolvedValue({ ...review, preview });
  await expect(load(request() as never)).resolves.toMatchObject({
    review: { reference: review.reference, preview },
  });
  await expect(
    actions.default(request({ body: reviewed }) as never),
  ).resolves.toMatchObject({
    status: 409,
  });
  expect(services.reserve).not.toHaveBeenCalled();
});

it.each([
  { ...reviewed, expectedSourceRevision: 'older' },
  { ...reviewed, expectedSettingsRevision: '9007199254740992' },
  { ...reviewed, arbitraryNumber: 'OTHER-0008' },
])('rejects a malformed or extended confirmation without a host call', async (body) => {
  await expect(
    actions.default(request({ body }) as never),
  ).resolves.toMatchObject({
    status: 400,
    data: { problem: 'invalid' },
  });
  expect(services.host).not.toHaveBeenCalled();
});

it('requires a fresh review when either pinned revision changes', async () => {
  const changed = [
    { ...reviewed, expectedSourceRevision: 'b'.repeat(64) },
    { ...reviewed, expectedSettingsRevision: '1' },
  ];
  for (const body of changed)
    await expect(
      actions.default(request({ body }) as never),
    ).resolves.toMatchObject({
      status: 409,
      data: { problem: 'changed' },
    });
  expect(services.reserve).not.toHaveBeenCalled();
});

it('calls the reservation exactly once with the trusted identity and redirects back', async () => {
  const event = request({ query: '?lang=es', body: reviewed });
  await expect(actions.default(event as never)).rejects.toMatchObject({
    status: 303,
    location: '/m/PurchaseOrder/archived-7?lang=es',
  });
  expect(services.reserve).toHaveBeenCalledExactlyOnceWith(
    principal,
    'PurchaseOrder',
    'archived-7',
    {
      expectedSourceRevision: review.sourceRevision,
      expectedSettingsRevision: review.settingsRevision,
    },
  );
});

it('asks for a new review when a concurrent reservation wins after the preview', async () => {
  services.reserve.mockRejectedValue(
    new EngineError('already reserved', 'refused'),
  );
  await expect(
    actions.default(request({ body: reviewed }) as never),
  ).resolves.toMatchObject({
    status: 409,
    data: { problem: 'changed' },
  });
});
