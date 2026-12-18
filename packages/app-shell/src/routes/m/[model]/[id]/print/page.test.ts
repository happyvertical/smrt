import { error } from '@sveltejs/kit';
import { beforeEach, expect, it, vi } from 'vitest';
import type { TransactionDocument } from '#lib/ui/transaction-document.js';
import { load } from './+page.server.js';

const service = vi.hoisted(() => ({
  caller: vi.fn(),
  host: vi.fn(),
  read: vi.fn(),
  options: vi.fn(),
}));

vi.mock('#lib/server/http.js', () => ({
  assertNativeRecordId: vi.fn(async () => {}),
  callerOf: service.caller,
  ident: (value: string) => value,
  loadError: async (cause: { status: 401 | 403 }) => error(cause.status),
  nativeText: async () => 'Transaction unavailable.',
}));
vi.mock('#lib/server/host.js', () => ({ hostFor: service.host }));
vi.mock('#lib/server/transactions.js', () => ({
  readTransactionDocument: service.read,
}));
vi.mock('#lib/server/invoice-preparation.js', () => ({
  readInvoiceDraftOptions: service.options,
}));

const sale = {
  kind: 'sale',
  model: 'Sales',
  id: 'sale-1',
  title: 'Sale',
  printable: true,
  archived: false,
  postingState: 'posted',
  header: { counterparty: 'Juniper Farm' },
  lines: [],
  totals: { total: { currency: 'CAD', amountMinor: '100', scale: 2 } },
  issues: [],
} satisfies TransactionDocument;

const owner = { kind: 'owner', principal: { id: 'owner-1' } };
const staff = { kind: 'staff', principal: { id: 'staff-1' } };
const runtime = { describe: () => ({ models: {} }) };

function request(query = '') {
  return {
    url: new URL(`http://shell/m/Sales/sale-1/print${query}`),
    params: { model: 'Sales', id: 'sale-1' },
    depends: vi.fn(),
    setHeaders: vi.fn(),
    parent: async () => ({ i18n: { locale: 'en' } }),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  service.caller.mockResolvedValue(owner);
  service.host.mockResolvedValue(runtime);
  service.read.mockResolvedValue(sale);
});

it('rejects callers without a session before accessing the live host', async () => {
  service.caller.mockRejectedValue({ status: 401 });
  const event = request();
  await expect(load(event as never)).rejects.toMatchObject({ status: 401 });
  expect(service.host).not.toHaveBeenCalled();
  expect(service.read).not.toHaveBeenCalled();
});

it('uses the authenticated staff identity for the read and returns no unsafe projection', async () => {
  service.caller.mockResolvedValue(staff);
  service.read.mockResolvedValue({
    ...sale,
    printable: false,
    issues: ['lines-unavailable'],
  });
  const event = request('?paper=a4&lang=es');
  const result = await load(event as never);
  expect(service.host).toHaveBeenCalledExactlyOnceWith('live');
  expect(service.read).toHaveBeenCalledExactlyOnceWith(
    runtime,
    staff,
    'Sales',
    'sale-1',
  );
  expect(event.setHeaders).toHaveBeenCalledWith({
    'cache-control': 'private, no-store',
  });
  expect(result).toMatchObject({
    document: null,
    issues: ['lines-unavailable'],
    paper: 'a4',
    backHref: '/m/Sales/sale-1?lang=es',
  });
  expect(JSON.stringify(result)).not.toContain('Juniper Farm');
});

it('preserves the checked list context through print and both paper links', async () => {
  const origin =
    '/m/Sales?searchField=buyer&q=Juniper+Farm&sort=date%3Adesc&page=2';
  const encoded = encodeURIComponent(origin);
  const result = await load(request(`?lang=es&returnTo=${encoded}`) as never);
  expect(result).toMatchObject({
    backHref: `/m/Sales/sale-1?lang=es&returnTo=${encoded}`,
    paperHrefs: {
      a4: `/m/Sales/sale-1/print?lang=es&returnTo=${encoded}&paper=a4`,
      letter: `/m/Sales/sale-1/print?lang=es&returnTo=${encoded}&paper=letter`,
    },
  });
});

it.each([
  'https://example.test',
  '/m/Other?sort=date',
  '/m/Sales/wrong',
])('discards an unrelated print return %s', async (origin) => {
  const result = await load(
    request(`?returnTo=${encodeURIComponent(origin)}`) as never,
  );
  expect(result).toMatchObject({
    backHref: '/m/Sales/sale-1',
    paperHrefs: {
      a4: '/m/Sales/sale-1/print?paper=a4',
      letter: '/m/Sales/sale-1/print?paper=letter',
    },
  });
});

it('returns the same 404 for missing records and records outside the caller scope', async () => {
  service.read.mockResolvedValue(null);
  await expect(load(request() as never)).rejects.toMatchObject({
    status: 404,
    body: { message: 'Transaction unavailable.' },
  });
});

it('prepares invoice only from an owner-authorized printable sale', async () => {
  const event = request('?draft=invoice');
  service.caller.mockResolvedValue(staff);
  await expect(load(event as never)).rejects.toMatchObject({ status: 404 });
  expect(service.host).not.toHaveBeenCalled();
  expect(service.options).not.toHaveBeenCalled();

  service.caller.mockResolvedValue(owner);
  service.read.mockResolvedValueOnce({ ...sale, postingState: 'draft' });
  await expect(load(event as never)).rejects.toMatchObject({ status: 404 });
  expect(service.options).not.toHaveBeenCalled();

  service.options.mockResolvedValue({ invoices: [], template: null });
  await expect(load(event as never)).resolves.toMatchObject({
    draftInvoice: { sale, invoices: [], template: null },
  });
  expect(service.options).toHaveBeenCalledExactlyOnceWith(
    runtime,
    owner.principal,
    sale,
  );
});
