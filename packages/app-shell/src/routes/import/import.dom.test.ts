import { checkPlan } from '@happyvertical/smrt-spreadsheets/import';
import { toaster } from '@happyvertical/smrt-ui';
import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import {
  businessWorkbook,
  realisticBusinessWorkbook,
} from '../../../test-support/import-workbook.ts';
import ImportReview from '../../lib/components/ImportReview.svelte';
import type { ImportState } from '../../lib/ui/import.ts';
import { page } from '../../test/app-state.ts';
import Settings from '../settings/import/+page.svelte';
import Welcome from '../welcome/+page.svelte';
import { load } from './+page.server.js';
import Page from './+page.svelte';

const { goto, ownerOf } = vi.hoisted(() => ({
  goto: vi.fn<(path: string) => Promise<void>>(async () => {}),
  ownerOf: vi.fn(async () => {}),
}));
vi.mock('$app/navigation', async (original) => ({
  ...(await original<typeof import('$app/navigation')>()),
  goto,
}));
vi.mock('#lib/server/http.js', () => ({
  ownerOf,
  loadError: async (cause: unknown) => {
    throw cause;
  },
}));

let component: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
  page.url = new URL('http://localhost/');
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('recovers an accepted Welcome upload after its initial status read fails', async () => {
  vi.useFakeTimers();
  page.url = new URL('http://localhost/welcome?step=3');
  const current: ImportState = {
    ...ready(),
    state: 'running',
    status: 'running',
    step: 'planning',
    fileName: 'Accepted.xlsx',
    proof: undefined,
  };
  const status = vi.fn(
    async () => new Response(JSON.stringify({ import: current })),
  );
  status
    .mockResolvedValueOnce(new Response('{}', { status: 503 }))
    .mockResolvedValueOnce(new Response('{}', { status: 503 }));
  const send = vi.fn(async (url: string, init?: RequestInit) => {
    if (new URL(url, page.url).pathname === '/api/shell/import') {
      if (init?.method === 'POST') return new Response('{}', { status: 202 });
      return status();
    }
    return new Response(
      JSON.stringify({
        engine: 'api',
        apiReady: true,
        tools: [],
        chatgpt: { signedIn: false, signingIn: false },
      }),
    );
  });
  vi.stubGlobal('fetch', send);
  // A handled destination load error resolves goto, as it does when Kit
  // renders the error page. Capture the load result for the destination mount.
  let loaded: Awaited<ReturnType<typeof load>> | undefined;
  const destination = Promise.withResolvers<void>();
  goto.mockImplementationOnce(async () => {
    loaded = await Promise.resolve(
      load({
        parent: async () => ({ description: {} }),
        fetch: send,
      } as unknown as Parameters<typeof load>[0]),
    ).catch(() => undefined);
    destination.resolve();
  });
  component = mount(Welcome, {
    target: document.body,
    props: { data: { templates: [] } },
  });
  await vi.advanceTimersByTimeAsync(0);
  Array.from(document.querySelectorAll('button'))
    .find((button) => button.textContent?.trim().startsWith('Import data'))
    ?.click();
  await tick();
  const picker = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!picker) throw new Error('Welcome workbook picker did not render');
  const file = new File(['x'], 'Accepted.xlsx');
  Object.defineProperty(picker, 'files', { value: [file] });
  picker.dispatchEvent(new Event('change', { bubbles: true }));
  await vi.advanceTimersByTimeAsync(0);
  expect(goto).toHaveBeenCalledWith('/import');
  await destination.promise;
  expect(loaded).toBeDefined();
  await unmount(component);
  component = mount(Page, {
    target: document.body,
    props: { data: loaded as never, params: {}, form: null },
  });
  await tick();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    'The import status could not be read.',
  );
  expect(document.querySelector('a[href="/import"]')?.textContent).toBe(
    'Try again',
  );
  expect(document.querySelector('input[type="file"]')).toBeNull();

  await vi.advanceTimersByTimeAsync(1000);
  expect(document.querySelector('input[type="file"]')).toBeNull();
  await vi.advanceTimersByTimeAsync(1000);
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(document.body.textContent).toContain('Importing Accepted.xlsx');
  expect(
    send.mock.calls.filter(
      ([, init]) => init?.method === 'POST' && init.body === file,
    ),
  ).toHaveLength(1);
});

it('propagates an authorization refusal from the import status endpoint', async () => {
  const fetch = vi.fn(async () => new Response('{}', { status: 403 }));
  await expect(
    load({
      parent: async () => ({ description: {} }),
      fetch,
    } as unknown as Parameters<typeof load>[0]),
  ).rejects.toMatchObject({ status: 403 });
});
function ready(): ImportState {
  const { workbook, plan } = businessWorkbook();
  return {
    id: 'internal-run-id',
    draftId: 'internal-draft-id',
    state: 'done',
    status: 'review',
    step: 'review',
    stopReason: null,
    plan,
    findings: [],
    proof: {
      plan,
      ok: true,
      loaded: { customers: 2, orders: 2 },
      facts: checkPlan(plan, workbook).facts,
      findings: [],
      work: 100,
    },
  };
}
it.each([
  ['rows', 'Each sales row in the workbook becomes one sale with one item.'],
  ['receipts', 'Verified receipt identifiers group workbook rows'],
] as const)('shows one proved Sales review with %s grouping and separate source evidence', async (grouping, groupingText) => {
  const current = ready();
  if (!current.plan || !current.proof)
    throw new Error('Review fixture has no proved plan');
  current.plan = {
    ...current.plan,
    tables: current.plan.tables.map((table) =>
      table.key === 'orders'
        ? {
            ...table,
            label: 'Historical Sales Log',
            fields: [
              ...table.fields.map((field) =>
                field.key === 'total'
                  ? { ...field, label: 'Importe de la hoja' }
                  : field,
              ),
              {
                key: 'recomputed',
                label: 'Revenue when recomputed',
                type: 'money',
                money: { currency: 'CAD', scale: 2 },
                calculated: {
                  op: 'mul',
                  left: { col: 'price' },
                  right: { col: 'quantity' },
                },
              },
            ],
          }
        : table,
    ),
    reports: [
      {
        key: 'historyRevenue',
        label: 'Historical revenue report',
        spec: { source: 'orders' },
      },
      {
        key: 'customers',
        label: 'Customer count',
        spec: { source: 'customers' },
      },
    ],
  };
  current.proof.facts.sums.orders.recomputed = 5250;
  current.proposal = {
    kind: 'salesAndStock',
    stock: { table: 'products', onHand: 'units', rows: 2 },
    history: {
      table: 'orders',
      product: 'product',
      quantity: 'quantity',
      unitPrice: 'unitPrice',
      total: 'recomputed',
      rows: 2,
      revenue: 5250,
    },
    money: { currency: 'CAD', scale: 2 },
    saleModel: 'Sale',
    lineModel: 'SaleItem',
    unifiedSales: {
      sales: grouping === 'rows' ? 2 : 1,
      items: 2,
      grouping,
      sourceTables: ['orders'],
    },
  };
  const send = vi.fn(async (url: string) => {
    const table = new URL(url, 'http://localhost').searchParams.get('table');
    if (table === '@sales')
      return Response.json({
        records: [{ id: 'sale', total: 3325 }],
        labels: {},
        fields: [
          {
            key: 'total',
            label: 'Total',
            type: 'money',
            money: { currency: 'CAD', scale: 2 },
          },
        ],
      });
    if (table === '@sale-items')
      return Response.json({
        records: [{ id: 'line', product: 'private-product-id' }],
        labels: { line: { product: 'Sample product' } },
        fields: [{ key: 'product', label: 'Product', type: 'reference' }],
      });
    return Response.json({ records: [] });
  });
  vi.stubGlobal('fetch', send);
  component = mount(ImportReview, {
    target: document.body,
    props: { current },
  });
  await tick();
  const sale = document.querySelector('section[aria-label="Sales"]');
  expect(sale?.textContent).toContain(groupingText);
  expect(sale?.textContent).toContain(
    `Sales imported: ${grouping === 'rows' ? 2 : 1} · Sale items imported: 2`,
  );
  expect(sale?.textContent).toContain('Imported sales revenue: 52.50 CAD');
  expect(sale?.textContent).toContain('stock balances as provided');
  expect(document.body.textContent).not.toContain('Sales and inventory');
  await vi.waitFor(() => {
    expect(
      sale?.querySelector('table[aria-label="Sales row preview"]')?.textContent,
    ).toContain('33.25 CAD');
    expect(
      sale?.querySelector('table[aria-label="Sale items row preview"]')
        ?.textContent,
    ).toContain('Sample product');
  });
  expect(document.body.textContent).not.toContain('private-product-id');

  const history = document.querySelector(
    'section[aria-label="Historical Sales Log"]',
  );
  const evidence = history?.closest<HTMLDetailsElement>('details');
  if (!evidence) throw new Error('Source evidence is missing');
  expect(evidence.open).toBe(false);
  expect(evidence.textContent).toContain('Workbook source evidence');
  expect(evidence.textContent).toContain('Historical revenue report');
  expect(evidence.textContent).not.toContain('Customer count');
  expect(document.body.textContent).toContain('Customer count');
  expect(history?.textContent).toContain('Importe de la hoja');
  expect(history?.textContent).toContain('Quantity: 5');
  expect(history?.textContent).not.toContain('Revenue when recomputed');
  expect(history?.textContent).not.toMatch(/\d+\.\d{2} CAD/);
  expect(send).not.toHaveBeenCalledWith(
    expect.stringContaining('table=orders'),
  );
  evidence.open = true;
  evidence.dispatchEvent(new Event('toggle'));
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith(expect.stringContaining('table=orders')),
  );
});

it.each([
  202, 409,
])('shows the latest proposal after a revision request returns %s', async (status) => {
  const current = {
    ...ready(),
    revision: 'review-one',
    design: {
      design: {
        version: 1,
        goal: 'Keep track of customer orders',
        activities: [
          {
            label: 'Look up customers',
            status: 'inferred',
            evidence: [{ table: 'customers' }],
          },
        ],
        questions: ['Who can enter new orders?'],
        models: [],
        tasks: [],
        history: { kind: 'rows' },
      },
      experience: {
        title: 'Order desk',
        navigation: [],
        tasks: [
          {
            id: 'customers',
            label: 'Find customer',
            kind: 'browse',
            model: 'Customer',
          },
        ],
      },
      history: { kind: 'rows' },
      sourceCaptions: [{ sheet: 'Customer Directory', range: 'A1:A1' }],
    },
  } satisfies ImportState;
  const rebuilt = {
    ...current,
    revision: 'review-two',
    design: {
      ...current.design,
      design: { ...current.design.design, goal: 'Give orders priority' },
    },
  };
  const send = vi.fn(async (url: string) => {
    if (url === '/api/shell/import/revise')
      return Response.json(status === 409 ? { reason: 'changed' } : {}, {
        status,
      });
    if (url === '/api/shell/import') return Response.json({ import: rebuilt });
    return Response.json({ records: [] });
  });
  vi.stubGlobal('fetch', send);
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  expect(document.body.textContent).toContain('Proposed app');
  expect(document.body.textContent).toContain('Look up customers · Inferred');
  expect(document.body.textContent).toContain('Find customer');
  expect(document.body.textContent).toContain('Worksheet headings');
  expect(document.body.textContent).toContain('Customer Directory · A1:A1');
  const note =
    document.querySelector<HTMLTextAreaElement>('#workbook-revision');
  if (!note?.form) throw new Error('The revision form is missing');
  note.value = '  Give orders priority  ';
  note.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  note.form.requestSubmit();
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain('Give orders priority');
  });
  expect(document.body.textContent).not.toContain(
    'Keep track of customer orders',
  );
  const revisedNote =
    document.querySelector<HTMLTextAreaElement>('#workbook-revision');
  expect(revisedNote?.value).toBe(
    status === 409 ? '  Give orders priority  ' : '',
  );
  if (status === 409)
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'The proposal changed.',
    );
  expect(send).toHaveBeenCalledWith('/api/shell/import/revise', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: current.id,
      revision: 'review-one',
      note: 'Give orders priority',
    }),
  });
});
it('shows source columns, links, choice and money metadata, cached formula proof and totals with labels', async () => {
  const current = ready();
  current.findings = [
    {
      code: 'calculated-mismatch',
      severity: 'error',
      table: 'orders',
      field: 'total',
      sheet: 'Orders',
      cell: 'D4',
      expected: 2500,
      actual: 2300,
      count: 24,
      message: 'raw_key_not_for_display',
    },
  ];
  component = mount(ImportReview, {
    target: document.body,
    props: { current },
  });
  await tick();
  const text = document.body.textContent ?? '';
  for (const phrase of [
    'Orders',
    'Customers',
    '2 rows read',
    '2 loaded',
    'column B',
    'CAD',
    'Price: 17.50 CAD',
    'link · Customers',
    'matches the workbook',
    'Price × Quantity',
    'Totals proof',
    '24 findings',
    'D4',
  ])
    expect(text).toContain(phrase);
  expect(text).not.toContain('raw_key_not_for_display');
  expect(text).not.toContain('internal-run-id');
});
it.each([
  'before upload',
  'while planning',
])('keeps caveat paragraphs off the page %s', async (stage) => {
  const current =
    stage === 'before upload'
      ? null
      : { ...ready(), state: 'running', status: 'running', step: 'planning' };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ import: current }))),
  );
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  expect(document.body.textContent).not.toContain('A large workbook can take');
  expect(document.body.textContent).not.toContain('can each take a while');
});
it('offers Review, Apply and Discard after proof', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ import: ready() }))),
  );
  component = mount(Page, {
    target: document.body,
    props: { data: { current: ready() } as never, params: {}, form: null },
  });
  await tick();
  expect(
    document.querySelector<HTMLAnchorElement>('a[href="/changes"]')
      ?.textContent,
  ).toBe('Review');
  expect(document.body.textContent).toContain('Discard import');
  expect(document.body.textContent).not.toContain('Live/Draft');
  expect(document.body.textContent).toContain('passed its checks');
  expect(document.body.textContent).not.toContain('still needs your approval');
  // The previous proof sits in the sheet cards: no bullets or section headings.
  expect(document.querySelector('h3')).toBeNull();
  for (const card of document.querySelectorAll(
    'section[aria-label="Orders"], section[aria-label="Customers"]',
  ))
    expect(card.querySelector('ul')).toBeNull();
  expect(document.querySelector('input[type="file"]')).toBeNull();
});
it('refreshes the layout after digest-pinned Apply before announcing success', async () => {
  const navigation = Promise.withResolvers<void>();
  goto.mockReturnValueOnce(navigation.promise);
  const announce = vi.spyOn(toaster, 'success');
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
    url === '/api/shell/changes/apply'
      ? new Response(JSON.stringify({ id: 'a', status: 'approved' }))
      : new Response(JSON.stringify({ import: ready() })),
  );
  vi.stubGlobal('fetch', fetchMock);
  const { changes } = await import('../../test/changes-fixtures.ts');
  component = mount(Page, {
    target: document.body,
    props: {
      data: {
        current: ready(),
        changes: changes({ digest: 'pinned' }),
      } as never,
      params: {},
      form: null,
    },
  });
  await tick();
  expect(document.body.textContent).not.toMatch(/draft|publish/i);
  const apply = [...document.querySelectorAll('button')].find((b) =>
    /^Apply 2 changes$/.test(b.textContent?.trim() ?? ''),
  )!;
  expect(apply).toBeTruthy();
  expect(document.querySelector('a[href="/changes"]')?.textContent).toBe(
    'Review',
  );
  apply.click();
  await vi.waitFor(() =>
    expect(
      fetchMock.mock.calls.some(([u]) => u === '/api/shell/changes/apply'),
    ).toBe(true),
  );
  const call = fetchMock.mock.calls.find(
    ([u]) => u === '/api/shell/changes/apply',
  )!;
  expect(JSON.parse(String(call[1]?.body))).toMatchObject({
    expect: 'pinned',
    generation: 3,
  });
  await vi.waitFor(() =>
    expect(goto).toHaveBeenCalledWith('/', { invalidateAll: true }),
  );
  expect(apply.disabled).toBe(true);
  expect(announce).not.toHaveBeenCalled();
  navigation.resolve();
  await vi.waitFor(() => expect(announce).toHaveBeenCalled());
});
const historyOptions: NonNullable<ImportState['importDecisions']> = {
  version: 1,
  saleHistory: {
    pairId: 'history-and-stock',
    sourceLabel: 'Sales History',
    buyerColumns: [
      {
        id: 'buyer',
        label: 'Customer or channel',
        alwaysSeparateBuyers: ['Saturday Market', 'Farm Stand'],
        separateBuyers: [
          { key: 'wholesale', label: 'Wholesale account' },
          { key: 'counter', label: 'Counter account' },
        ],
      },
    ],
    dateColumns: [{ id: 'date', label: 'Sale date' }],
    combinations: [
      {
        buyerColumn: 'buyer',
        dateColumn: 'date',
        preview: {
          sourceRows: 7,
          sales: 3,
          groupedSales: 2,
          groupedRows: 6,
          separateRows: 1,
          largestGroup: 4,
          groupSizes: [
            { items: 4, groups: 1 },
            { items: 2, groups: 1 },
          ],
          samples: [
            {
              buyerKey: 'wholesale',
              buyer: 'Wholesale account',
              date: '2026-02-03',
              items: 2,
            },
            {
              buyerKey: 'counter',
              buyer: 'Counter account',
              date: '2026-02-03',
              items: 4,
            },
          ],
        },
        buyerEffects: [
          {
            key: 'wholesale',
            groupedRows: 2,
            groups: 1,
            sizes: [{ items: 2, groups: 1 }],
          },
          {
            key: 'counter',
            groupedRows: 4,
            groups: 1,
            sizes: [{ items: 4, groups: 1 }],
          },
        ],
      },
    ],
  },
};

it('previews only affirmatively selected buyers, then checks the revised policy before Apply', async () => {
  const current: ImportState = {
    ...ready(),
    revision: 'sales-rows',
    canRequestRevision: true,
    importDecisions: historyOptions,
    saleHistoryDecision: { strategy: 'rows' },
  };
  const pending = Promise.withResolvers<Response>();
  const send = vi.fn(async (url: string, _init?: RequestInit) =>
    url === '/api/shell/import/revise'
      ? pending.promise
      : Response.json({
          import: { ...current, status: 'running', state: 'running' },
        }),
  );
  vi.stubGlobal('fetch', send);
  const { changes } = await import('../../test/changes-fixtures.ts');
  component = mount(Page, {
    target: document.body,
    props: {
      data: { current, changes: changes() } as never,
      params: {},
      form: null,
    },
  });
  await tick();
  const decision = document.querySelector<HTMLFormElement>(
    '[data-smrt-component="AppShellImportDecisions"]',
  )!;
  const separate = decision.querySelector<HTMLInputElement>(
    'input[value="rows"]',
  )!;
  const group = decision.querySelector<HTMLInputElement>(
    'input[value="customer-date"]',
  )!;
  const save = decision.querySelector<HTMLButtonElement>(
    'button[type="submit"]',
  )!;
  const apply = [...document.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Apply 2 changes',
  )!;
  expect(separate.checked).toBe(true);
  expect(decision.textContent).toContain('no verified receipt numbers');
  expect(document.querySelector('#workbook-revision')).not.toBeNull();
  expect(decision.textContent).toContain('One sale per row: 7 sales');
  expect(save.disabled).toBe(true);
  expect(apply.disabled).toBe(false);

  group.click();
  await tick();
  expect(decision.querySelector('[role="status"]')?.textContent).toContain(
    'Projected sales: 7 · Grouped sales: 0 · Individual rows: 7',
  );
  expect(decision.textContent).toContain(
    'Rows for Saturday Market and Farm Stand always stay separate because these labels describe sales channels.',
  );
  expect(
    Array.from(decision.querySelectorAll('fieldset label')).some((label) =>
      /Saturday Market|Farm Stand/.test(label.textContent ?? ''),
    ),
  ).toBe(false);
  expect(save.disabled).toBe(true);
  expect(apply.disabled).toBe(true);
  separate.click();
  await tick();
  expect(apply.disabled).toBe(false);

  group.click();
  await tick();
  const wholesale = decision.querySelector<HTMLInputElement>(
    'input[value="wholesale"]',
  )!;
  const counter = decision.querySelector<HTMLInputElement>(
    'input[value="counter"]',
  )!;
  expect(counter.checked).toBe(false);
  wholesale.click();
  await tick();
  expect(decision.querySelector('[role="status"]')?.textContent).toContain(
    'Projected sales: 6 · Grouped sales: 1 · Individual rows: 5',
  );
  expect(decision.querySelector('ul')?.textContent).toContain(
    'Wholesale account · 2026-02-03 · 2 items',
  );
  expect(decision.querySelector('ul')?.textContent).not.toContain(
    'Counter account',
  );
  expect(save.disabled).toBe(false);
  decision.requestSubmit();
  await tick();
  expect(wholesale.disabled || wholesale.closest('fieldset')?.disabled).toBe(
    true,
  );
  expect(apply.disabled).toBe(true);
  expect(document.activeElement).toBe(document.querySelector('h1'));
  pending.resolve(Response.json({}, { status: 202 }));
  await vi.waitFor(() => expect(document.body.contains(decision)).toBe(false));
  expect(send.mock.calls.filter(([, init]) => init?.method === 'POST')).toEqual(
    [
      [
        '/api/shell/import/revise',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            id: current.id,
            revision: 'sales-rows',
            saleHistory: {
              strategy: 'customer-date',
              pairId: 'history-and-stock',
              buyerColumn: 'buyer',
              dateColumn: 'date',
              separateBuyerKeys: ['counter'],
            },
          }),
        },
      ],
    ],
  );
});

it('keeps verified receipt grouping ahead of tentative customer-date options', async () => {
  const current: ImportState = {
    ...ready(),
    revision: 'receipts',
    importDecisions: historyOptions,
    proposal: {
      kind: 'salesAndStock',
      stock: { table: 'products', onHand: 'units', rows: 2 },
      history: {
        table: 'orders',
        product: 'product',
        quantity: 'quantity',
        unitPrice: 'unitPrice',
        total: 'total',
        rows: 7,
        revenue: 5250,
      },
      money: { currency: 'CAD', scale: 2 },
      saleModel: 'Sale',
      lineModel: 'SaleItem',
      unifiedSales: {
        sales: 3,
        items: 7,
        grouping: 'receipts',
        sourceTables: ['orders'],
      },
    },
  };
  await mountPage(current);
  expect(document.body.textContent).toContain(
    'Verified receipt identifiers group workbook rows',
  );
  expect(
    document.querySelector('[data-smrt-component="AppShellImportDecisions"]'),
  ).toBeNull();
});

it('reopens the selected grouping and sends a structured correction to separate rows', async () => {
  const current: ImportState = {
    ...ready(),
    revision: 'sales-grouped',
    importDecisions: historyOptions,
    saleHistoryDecision: {
      strategy: 'customer-date',
      pairId: 'history-and-stock',
      buyerColumn: 'buyer',
      dateColumn: 'date',
      separateBuyerKeys: ['counter'],
    },
  };
  const send = vi.fn(async (url: string, _init?: RequestInit) =>
    url === '/api/shell/import/revise'
      ? Response.json({ reason: 'changed' }, { status: 409 })
      : Response.json({
          import: {
            ...current,
            revision: 'sales-newer',
            importDecisions: undefined,
          },
        }),
  );
  vi.stubGlobal('fetch', send);
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  const decision = document.querySelector<HTMLFormElement>(
    '[data-smrt-component="AppShellImportDecisions"]',
  )!;
  expect(
    decision.querySelector<HTMLInputElement>('input[value="customer-date"]')
      ?.checked,
  ).toBe(true);
  expect(
    decision.querySelector<HTMLInputElement>('input[value="wholesale"]')
      ?.checked,
  ).toBe(true);
  expect(
    decision.querySelector<HTMLInputElement>('input[value="counter"]')?.checked,
  ).toBe(false);
  decision.querySelector<HTMLInputElement>('input[value="rows"]')?.click();
  await tick();
  decision.requestSubmit();
  await vi.waitFor(() => expect(document.body.contains(decision)).toBe(false));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    'The proposal changed.',
  );
  expect(
    send.mock.calls.find(([url]) => url === '/api/shell/import/revise')?.[1]
      ?.body,
  ).toBe(
    JSON.stringify({
      id: current.id,
      revision: 'sales-grouped',
      saleHistory: { strategy: 'rows' },
    }),
  );
});

it('a stale digest on Apply says to review again, in plain words', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/api/shell/changes/apply'
        ? new Response(JSON.stringify({ error: 'stale' }), { status: 409 })
        : new Response(JSON.stringify({ import: ready() })),
    ),
  );
  const { changes } = await import('../../test/changes-fixtures.ts');
  component = mount(Page, {
    target: document.body,
    props: {
      data: { current: ready(), changes: changes() } as never,
      params: {},
      form: null,
    },
  });
  await tick();
  [...document.querySelectorAll('button')]
    .find((b) => /^Apply/.test(b.textContent?.trim() ?? ''))!
    .click();
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain(
      'These changes were different when you last looked',
    ),
  );
});
it('holds a new import while other changes wait, in plain words with a link', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ import: null }))),
  );
  const { changes } = await import('../../test/changes-fixtures.ts');
  component = mount(Page, {
    target: document.body,
    props: {
      data: { current: null, changes: changes() } as never,
      params: {},
      form: null,
    },
  });
  await tick();
  expect(document.body.textContent).toContain(
    'You have 2 changes waiting. Apply or discard them before importing a workbook.',
  );
  expect(document.querySelector('a[href="/changes"]')).toBeTruthy();
  expect(
    document.querySelector<HTMLInputElement>('input[type="file"]')!.disabled,
  ).toBe(true);
});
it('shows saved budget-stop progress with Resume and Cancel, and preserves the server refusal', async () => {
  const current = {
    ...ready(),
    state: 'stopped',
    status: 'loading',
    step: 'loading',
    stopReason: 'max_tokens',
  };
  const send = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          error: 'This import cannot resume within its remaining budget.',
        }),
        { status: 409 },
      ),
  );
  vi.stubGlobal('fetch', send);
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  const resume = Array.from(document.querySelectorAll('button')).find((b) =>
    b.textContent?.includes('Resume'),
  )!;
  resume.click();
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
  expect(send).toHaveBeenCalledWith('/api/shell/import/resume', {
    method: 'POST',
  });
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    'cannot resume',
  );
  expect(document.body.textContent).toContain('Cancel import');
});
it('provides an accessible file picker/drop zone and refuses non-workbooks before upload', async () => {
  const send = vi.fn();
  vi.stubGlobal('fetch', send);
  component = mount(Page, {
    target: document.body,
    props: { data: { current: null } as never, params: {}, form: null },
  });
  await tick();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', {
    value: [new File(['x'], 'notes.txt')],
  });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await tick();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    '.xlsx',
  );
  expect(send).not.toHaveBeenCalled();
  expect(
    document.querySelector('[aria-label="Workbook drop zone"]'),
  ).toBeTruthy();
});
it('saves a number setting through the owner route and shows its outcome', async () => {
  const send = vi.fn(
    async () => new Response(JSON.stringify({ maxCells: 1200 })),
  );
  vi.stubGlobal('fetch', send);
  component = mount(Settings, {
    target: document.body,
    props: { data: { maxCells: 1200 } as never, params: {}, form: null },
  });
  await tick();
  const input = document.querySelector<HTMLInputElement>(
    'input[type="number"]',
  )!;
  expect(input.min).toBe('1000');
  expect(input.max).toBe('2000000');
  document
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
  expect(send).toHaveBeenCalledWith(
    '/api/shell/import/settings',
    expect.objectContaining({ body: JSON.stringify({ maxCells: 1200 }) }),
  );
  expect(document.body.textContent).toContain('Import limit saved.');
});
it.each([
  ['engine_transport', 'Check your network connection', false],
  ['engine_timeout', 'did not respond in time', false],
  ['engine_auth', 'Check your AI sign-in or API key', true],
  ['engine_setup', 'Connect an AI in Settings', true],
  ['engine_limit', 'reached a usage or request limit', false],
  ['engine_unknown', 'could not finish planning this import', false],
  ['engine_connection', 'could not finish planning this import', false],
] as const)('explains %s and retries the saved upload', async (noteReason, explanation, settings) => {
  const current: ImportState = {
    ...ready(),
    state: 'failed',
    status: 'failed',
    step: 'failed',
    reason: 'engine',
    noteReason,
    note: 'Raw provider text: https://private.invalid?key=fixture',
    findings: [],
    plan: undefined,
    proof: undefined,
  };
  const send = vi.fn(
    async () => new Response(JSON.stringify({ import: current })),
  );
  vi.stubGlobal('fetch', send);
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  expect(document.body.textContent).toContain(explanation);
  expect(document.body.textContent).toContain('Your workbook is saved.');
  expect(document.body.textContent).not.toContain('private.invalid');
  expect(document.body.textContent).not.toContain(
    'Your AI could not be reached',
  );
  expect(document.body.textContent).not.toContain('AI is planning the import');
  expect(document.body.textContent).not.toContain('findings below');
  expect(!!document.querySelector('a[href="/settings/assistant"]')).toBe(
    settings,
  );
  Array.from(document.querySelectorAll('button'))
    .find((b) => b.textContent === 'Try again')
    ?.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
  expect(send).toHaveBeenCalledWith('/api/shell/import/retry', {
    method: 'POST',
  });
  expect(send).not.toHaveBeenCalledWith(
    '/api/shell/import',
    expect.objectContaining({ method: 'POST' }),
  );
});
it.each([
  true,
  false,
])('only refers to findings when workbook findings exist (%s)', async (findings) => {
  const current: ImportState = {
    ...ready(),
    state: 'failed',
    status: 'failed',
    reason: 'workbook',
    findings: findings
      ? [
          {
            code: 'required-blank',
            severity: 'error',
            sheet: 'Orders',
            cell: 'A6',
            count: 1,
            message: 'internal_key',
          },
        ]
      : [],
    proof: undefined,
  };
  vi.stubGlobal('fetch', vi.fn());
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  expect(document.body.textContent?.includes('findings below')).toBe(findings);
  expect(document.body.textContent).not.toContain('internal_key');
  expect(document.body.textContent).not.toContain('Try again');
});
it.each([
  'max_tokens',
  'max_duration',
])('offers resume when the time or work budget stops the run (%s)', async (stopReason) => {
  const current = {
    ...ready(),
    state: 'stopped',
    status: 'paused',
    reason: 'budget',
    stopReason,
  };
  vi.stubGlobal('fetch', vi.fn());
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  expect(document.body.textContent).toContain('time or work limit');
  expect(document.body.textContent).toContain('Resume import');
  expect(document.body.textContent).not.toContain('findings below');
});
it('submits the explicit history choice for the current failed revision', async () => {
  const current: ImportState = {
    ...ready(),
    plannerVersion: 2,
    revision: 'grouped',
    canKeepHistoryRows: true,
    status: 'failed',
    state: 'failed',
    step: 'binding',
    reason: 'plan',
    proof: undefined,
  };
  const revised: ImportState = {
    ...current,
    revision: 'separate',
    state: 'running',
    status: 'running',
    canKeepHistoryRows: undefined,
  };
  const send = vi.fn(async (url: string) =>
    url === '/api/shell/import/revise'
      ? Response.json({ ok: true })
      : Response.json({ import: revised }),
  );
  vi.stubGlobal('fetch', send);
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  const choice = [...document.querySelectorAll('button')].find(
    (button) => button.textContent === 'Keep historical rows separate',
  );
  if (!choice) throw new Error('The history recovery choice did not render');
  choice.click();
  await vi.waitFor(() => {
    expect(choice.isConnected).toBe(false);
    expect(document.body.textContent).toContain('Mapping workbook data');
  });
  expect(send).toHaveBeenCalledWith('/api/shell/import/revise', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: current.id,
      revision: 'grouped',
      choice: 'keep-history-rows',
    }),
  });
  expect(document.body.textContent).not.toContain('Apply the import');
});

const operationChoices = [
  {
    id: 'offered-sale',
    kind: 'sale',
    sourceLabel: 'Sales History',
    targetLabel: 'Opening Stock',
  },
  {
    id: 'offered-related',
    kind: 'related',
    sourceLabel: 'Inspections',
    targetLabel: 'Equipment',
  },
] satisfies NonNullable<ImportState['operationChoices']>;

it.each([
  {
    status: 'review',
    selectedTitle: 'Record a sale',
    choice: 'offered-sale',
    responseStatus: 202,
  },
  {
    status: 'failed',
    selectedTitle: 'Add Inspections to Equipment',
    choice: 'offered-related',
    responseStatus: 409,
  },
])('submits only the selected task for the current $status revision', async ({
  status,
  selectedTitle,
  choice,
  responseStatus,
}) => {
  const current: ImportState = {
    ...ready(),
    plannerVersion: 2,
    revision: 'first',
    status,
    ...(status === 'failed' && {
      state: 'failed',
      step: 'binding',
      reason: 'plan',
      proof: undefined,
    }),
    canRequestRevision: true,
    canKeepHistoryRows: true,
    operationChoices,
  };
  const next: ImportState = {
    ...current,
    revision: 'second',
    state: 'running',
    status: 'running',
    step: 'binding',
    proof: undefined,
    operationChoices: undefined,
  };
  const pending = Promise.withResolvers<Response>();
  const send = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === '/api/shell/import/revise') return pending.promise;
    if (url === '/api/shell/import') return Response.json({ import: next });
    return Response.json({ records: [] });
  });
  vi.stubGlobal('fetch', send);
  const { changes } = await import('../../test/changes-fixtures.ts');
  component = mount(Page, {
    target: document.body,
    props: {
      data: {
        current,
        ...(status === 'review' && { changes: changes() }),
      } as never,
      params: {},
      form: null,
    },
  });
  await tick();
  const button = (title: string) =>
    [...document.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === title,
    );
  const sale = button('Record a sale');
  const related = button('Add Inspections to Equipment');
  const selected = button(selectedTitle);
  if (!sale || !related || !selected)
    throw new Error('Task choices did not render');
  const saleDescription = sale.getAttribute('aria-describedby');
  expect(
    saleDescription && document.getElementById(saleDescription)?.textContent,
  ).toContain('Sales History and Opening Stock');
  expect(document.body.textContent).toContain(
    status === 'review' ? 'Ask for a revision' : 'Clarify what you need',
  );
  expect(button('Keep historical rows separate')).toBeDefined();
  const apply = button('Apply 2 changes');
  expect(apply?.disabled).toBe(status === 'review' ? false : undefined);

  selected.focus();
  selected.click();
  await tick();
  expect(document.activeElement).toBe(document.querySelector('h1'));
  expect(document.body.textContent).toContain('Rebuilding the proposal');
  expect(sale.disabled).toBe(true);
  expect(related.disabled).toBe(true);
  expect(apply?.disabled).toBe(status === 'review' ? true : undefined);
  expect(document.querySelector('table[aria-label*="Orders"]')).not.toBeNull();
  sale.click();
  related.click();
  apply?.click();
  pending.resolve(
    Response.json(responseStatus === 409 ? { reason: 'changed' } : {}, {
      status: responseStatus,
    }),
  );

  await vi.waitFor(() => {
    expect(document.body.textContent).toContain('Mapping workbook data');
    expect(button('Record a sale')).toBeUndefined();
    expect(button('Add Inspections to Equipment')).toBeUndefined();
  });
  if (responseStatus === 409)
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'The proposal changed.',
    );
  expect(send.mock.calls.filter(([, init]) => init?.method === 'POST')).toEqual(
    [
      [
        '/api/shell/import/revise',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: current.id, revision: 'first', choice }),
        },
      ],
    ],
  );
});

it.each([
  { revision: 'unsupported', operationChoices: undefined },
  { revision: undefined, operationChoices },
])('keeps task choices out of a review without an eligible revision (%j)', async (eligibility) => {
  const current = { ...ready(), ...eligibility };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ records: [] })),
  );
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  expect(document.body.textContent).not.toContain('Tasks you can add');
  expect(document.body.textContent).not.toContain('Record a sale');
  expect(document.body.textContent).not.toContain(
    'Add Inspections to Equipment',
  );
});

function failedPlan(planningFailure: string) {
  return {
    ...ready(),
    plannerVersion: 2,
    revision: 'first-attempt',
    canRequestRevision: true,
    status: 'failed',
    state: 'failed',
    step: 'designing',
    reason: 'plan',
    planningFailure,
    note: 'Internal validation detail: refusing unsupported tasks[0]',
    proof: undefined,
    plan: undefined,
    design: undefined,
  } as const;
}

it('puts clarification before retry and uses the retained workbook', async () => {
  const current = failedPlan('unverified-tasks');
  const send = vi.fn(async (url: string, _init?: RequestInit) =>
    url === '/api/shell/import/revise'
      ? Response.json({}, { status: 202 })
      : Response.json({
          import: { ...current, status: 'running', state: 'running' },
        }),
  );
  vi.stubGlobal('fetch', send);
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  expect(
    document.querySelector('label[for="workbook-revision"]')?.textContent,
  ).toBe('Clarify what you need');
  const note =
    document.querySelector<HTMLTextAreaElement>('#workbook-revision');
  const retry = [...document.querySelectorAll('button')].find(
    (button) => button.textContent === 'Try again',
  );
  if (!note?.form || !retry)
    throw new Error('Clarification and retry did not render');
  expect(
    note.compareDocumentPosition(retry) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(retry.classList.contains('smrt-app-shell__btn-primary')).toBe(false);
  expect(document.body.textContent).toContain('which sheet or columns you use');
  expect(document.body.textContent).not.toContain('tasks[0]');
  note.value = 'Record inspections using the Equipment sheet.';
  note.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  note.form.requestSubmit();
  await vi.waitFor(() => {
    expect(document.querySelector('#workbook-revision')).toBeNull();
  });
  expect(send.mock.calls.filter(([, init]) => init?.method === 'POST')).toEqual(
    [
      [
        '/api/shell/import/revise',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            id: current.id,
            revision: current.revision,
            note: note.value,
          }),
        },
      ],
    ],
  );
  expect(document.body.textContent).not.toContain('Apply the import');
});

it.each([
  ['invalid-format', 'returned a response the import could not read'],
  ['unsupported-source', 'Identify the worksheet and columns'],
  ['unverified-design', 'verify the proposed app against the workbook'],
  ['unverified-binding', 'Name the sheets and columns'],
  ['currency-required', 'Add an explicit currency code'],
  ['currency-conflict', 'Correct the codes in the currency columns'],
  ['unknown-code', 'The assistant could not plan this workbook'],
])('guides recovery from %s without sending internal details or assuming a currency', async (reason, guidance) => {
  await mountPage({
    ...failedPlan(reason),
    ...(reason === 'currency-conflict' ? { canSpecifyCurrency: true } : {}),
  } as ImportState);
  const progress = document.querySelector(
    '[data-smrt-component="ImportProgress"]',
  );
  const detail = progress?.querySelector(
    '[role="status"] [data-smrt-part="description"]',
  );
  expect(detail?.textContent).toContain(guidance);
  expect(document.body.textContent).not.toContain('tasks[0]');
  expect(document.querySelector('#workbook-currency')).toBeNull();
  if (reason === 'currency-conflict') {
    expect(document.querySelector('#workbook-revision')).toBeNull();
    expect(document.body.textContent).not.toContain('Try again');
    expect(document.querySelector('input[type="file"]')).not.toBeNull();
  }
});

it.each([
  'clarification',
  'failed',
])('answers the currency question for the exact %s workbook revision', async (status) => {
  const current = {
    ...failedPlan('currency-required'),
    status,
    canSpecifyCurrency: true,
    step: 'binding',
  };
  const pending = Promise.withResolvers<Response>();
  const send = vi.fn(async (url: string, _init?: RequestInit) =>
    url === '/api/shell/import/revise'
      ? pending.promise
      : Response.json({
          import: { ...current, status: 'running', state: 'running' },
        }),
  );
  vi.stubGlobal('fetch', send);
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  expect(document.body.textContent).toContain(
    'What currency is in your workbook?',
  );
  expect(
    document.querySelector('[data-smrt-component="ImportProgress"]'),
  ).toBeNull();
  expect(document.body.textContent).not.toContain('Try again');
  const code = document.querySelector<HTMLInputElement>('#workbook-currency');
  const note =
    document.querySelector<HTMLTextAreaElement>('#workbook-revision');
  const form = code?.form;
  const confirm = form?.querySelector('button');
  if (!code || !note || !form || !confirm)
    throw new Error('Failure recovery forms did not render');
  expect(code.labels?.[0]?.textContent).toBe('Workbook currency code');
  expect(code.value).toBe('');
  expect(confirm.disabled).toBe(true);
  expect(
    code.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  code.value = 'C1';
  code.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  expect(confirm.disabled).toBe(true);
  expect(send).not.toHaveBeenCalled();
  code.value = ' eur ';
  code.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  expect(confirm.disabled).toBe(false);
  form.requestSubmit();
  await tick();
  expect(code.disabled).toBe(true);
  expect(note.disabled).toBe(true);
  pending.resolve(Response.json({}, { status: 202 }));
  await vi.waitFor(() => {
    expect(document.querySelector('#workbook-currency')).toBeNull();
  });
  expect(send.mock.calls.filter(([, init]) => init?.method === 'POST')).toEqual(
    [
      [
        '/api/shell/import/revise',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            id: current.id,
            revision: current.revision,
            currency: 'EUR',
          }),
        },
      ],
    ],
  );
  expect(document.body.textContent).not.toContain('Apply the import');
});

it.each([
  'failed',
  'review',
] as const)('requests sales setup for the exact %s revision', async (status) => {
  const current = {
    ...failedPlan('unverified-design'),
    status,
    ...(status === 'review' && { state: 'done', step: 'review', reason: null }),
    saleSetups: [
      {
        id: 'retail',
        sourceLabel: 'Retail History',
        targetLabel: 'Warehouse',
        balances: [{ id: 'available', label: 'Available units' }],
      },
      {
        id: 'wholesale',
        sourceLabel: 'Wholesale History',
        targetLabel: 'Warehouse',
        balances: [
          { id: 'opening', label: 'Opening count' },
          { id: 'physical', label: 'Physical count' },
        ],
      },
    ],
  };
  const send = vi.fn(async (url: string, _init?: RequestInit) =>
    url === '/api/shell/import/revise'
      ? Response.json({}, { status: 202 })
      : Response.json({
          import: { ...current, status: 'running', state: 'running' },
        }),
  );
  vi.stubGlobal('fetch', send);
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  const pair = document.querySelector<HTMLSelectElement>('#workbook-sale-pair');
  const balance = document.querySelector<HTMLSelectElement>(
    '#workbook-sale-balance',
  );
  const currency = document.querySelector<HTMLInputElement>(
    '#workbook-sale-currency',
  );
  const form = pair?.form;
  const submit = form?.querySelector('button');
  if (!pair || !balance || !currency || !form || !submit)
    throw new Error('Sales setup form did not render');
  expect(form.textContent).toContain(
    'Each workbook sales line is preserved individually.',
  );
  expect(form.textContent).toContain('Wholesale History with Warehouse');
  expect(submit.disabled).toBe(true);
  expect(balance.disabled).toBe(true);
  pair.value = 'wholesale';
  pair.dispatchEvent(new Event('change', { bubbles: true }));
  await tick();
  expect(balance.value).toBe('');
  expect(balance.textContent).toContain('Physical count');
  balance.value = 'physical';
  balance.dispatchEvent(new Event('change', { bubbles: true }));
  currency.value = 'gbp';
  currency.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  expect(submit.disabled).toBe(false);
  form.requestSubmit();
  await vi.waitFor(() => {
    expect(document.querySelector('#workbook-sales-setup')).toBeNull();
  });
  expect(send.mock.calls.filter(([, init]) => init?.method === 'POST')).toEqual(
    [
      [
        '/api/shell/import/revise',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            id: current.id,
            revision: current.revision,
            saleSetup: { id: 'wholesale', onHand: 'physical', currency: 'GBP' },
          }),
        },
      ],
    ],
  );
});
it('shows measured elapsed time separately for designing and mapping', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-01T12:00:00Z'));
  const began = Date.now();
  const current: ImportState = {
    ...ready(),
    plannerVersion: 2,
    state: 'running',
    status: 'running',
    step: 'designing',
    progress: [{ stage: 'designing', at: began }],
    proof: undefined,
    plan: undefined,
  };
  let next = current;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ import: next })),
  );
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  const active = () => document.querySelector('[aria-current="step"]');
  await vi.advanceTimersByTimeAsync(2000);
  expect(active()?.textContent).toContain('Designing your app');
  expect(active()?.textContent).toContain('2 seconds elapsed');
  expect(active()?.textContent).not.toContain('Mapping workbook data');

  next = {
    ...current,
    step: 'binding',
    progress: [
      { stage: 'designing', at: began },
      { stage: 'binding', at: Date.now() },
    ],
  };
  await vi.advanceTimersByTimeAsync(1000);
  expect(active()?.textContent).toContain('Mapping workbook data');
  expect(active()?.textContent).toContain('1 second elapsed');
  expect(document.body.textContent).not.toContain('AI is planning the import');
});
it('polls each reported stage and identifies AI planning with elapsed time', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-01T12:00:00Z'));
  const began = Date.now();
  const current: ImportState = {
    ...ready(),
    state: 'running',
    status: 'running',
    step: 'reading',
    progress: [{ stage: 'reading', at: began }],
    proof: undefined,
    plan: undefined,
  };
  let next = current;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ import: next }))),
  );
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  for (const [stage, label] of [
    ['planning', 'AI is planning the import'],
    ['checking', 'Checking the plan'],
    ['loading', 'Loading your data'],
    ['proving', 'Proving the loaded data'],
  ]) {
    next = {
      ...next,
      step: stage,
      progress: [...next.progress!, { stage, at: began }],
    };
    await vi.advanceTimersByTimeAsync(1000);
    await tick();
    expect(
      document.querySelector('[aria-current="step"] .smrt-stepper__label')
        ?.textContent,
    ).toBe(label);
    if (stage === 'planning')
      expect(document.body.textContent).toContain(
        'Still working · 1 second elapsed',
      );
    else
      expect(document.body.textContent).not.toContain(
        'AI is planning the import',
      );
  }
  expect(
    document.querySelector('nav[aria-label="Import progress"]')?.textContent,
  ).toContain('Reading the workbook');
  expect(document.body.textContent).not.toContain('MiB');
});

it('shows the localized currency correction and a file picker for a refused workbook', async () => {
  const current: ImportState = {
    ...ready(),
    state: 'failed',
    status: 'failed',
    reason: 'workbook',
    note: 'app_shell.workbook_design.currency_missing',
    proof: undefined,
  };
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  expect(document.body.textContent).toContain('Add an explicit currency code');
  expect(document.body.textContent).toContain('Upload the corrected file');
  expect(document.querySelector('input[type="file"]')).not.toBeNull();
  expect(document.body.textContent).not.toContain('currency_missing');
});

it('offers a saved-file retry for a refused plan without blaming settings or showing validator paths', async () => {
  const current: ImportState = {
    ...ready(),
    state: 'failed',
    status: 'failed',
    reason: 'plan',
    note: 'The assistant could not work out a plan for this workbook. It stumbled on translating a formula. Your workbook is saved. Try again to ask for a new plan.',
    proof: undefined,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ import: current }))),
  );
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  expect(document.body.textContent).toContain('translating a formula');
  expect(document.body.textContent).toContain('Try again');
  expect(document.body.textContent).not.toContain('findings below');
  expect(document.body.textContent).not.toContain('tables[0].fields');
  expect(document.body.textContent).not.toContain('invalid-expression');
  expect(document.querySelector('a[href="/settings/assistant"]')).toBeNull();
});
it('lists untranslated formulas and explains their saved values will not recalculate', async () => {
  const current: ImportState = {
    ...ready(),
    untranslatedFormulas: [
      {
        table: 'orders',
        field: 'total',
        sheet: 'Orders',
        column: 4,
        count: 42,
        examples: [{ cell: 'D4', formula: 'SUMIF(A4:A5,"Ada",B4:B5)' }],
      },
    ],
  };
  component = mount(ImportReview, {
    target: document.body,
    props: { current },
  });
  await tick();
  for (const text of [
    'Formulas not translated',
    'Orders',
    'Total',
    'column D',
    'SUMIF',
    '42 formulas',
    'will not recalculate',
  ])
    expect(document.body.textContent).toContain(text);
});

it('keeps year checks in the proof without presenting years as a useful total', async () => {
  const { workbook, plan } = realisticBusinessWorkbook();
  const current = ready();
  current.plan = plan;
  current.proof!.plan = plan;
  current.proof!.loaded = { customers: 8, orders: 42 };
  current.proof!.facts = checkPlan(plan, workbook).facts;
  const sums = structuredClone(current.proof!.facts.sums);
  component = mount(ImportReview, {
    target: document.body,
    props: { current },
  });
  await tick();
  const text = document.body.textContent ?? '';
  expect(text).toContain('Unit price × Quantity');
  expect(text).toContain('Quantity:');
  expect(text).toContain('Unit price: 635.25 CAD');
  expect(text).not.toContain('Year:');
  expect(text).not.toContain('85,092');
  expect(current.proof!.facts.sums).toEqual(sums);
  expect(sums.orders.year).toBe(2026 * 42);
});
it('names the running import actions Pause import and Cancel import, never a bare Stop', async () => {
  const current: ImportState = {
    ...ready(),
    state: 'running',
    status: 'running',
    step: 'planning',
    progress: [{ stage: 'planning', at: Date.now() }],
    proof: undefined,
    plan: undefined,
  };
  vi.stubGlobal('fetch', vi.fn());
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
  const labels = [...document.querySelectorAll('button')].map((b) =>
    b.textContent?.trim(),
  );
  expect(labels).toContain('Pause import');
  expect(labels).toContain('Cancel import');
  expect(labels).not.toContain('Stop');
});

const running = (
  step: string,
  extra: Partial<ImportState> = {},
): ImportState => ({
  ...ready(),
  state: 'running',
  status: 'running',
  step,
  proof: undefined,
  plan: undefined,
  progress: [{ stage: step, at: Date.now() }],
  ...extra,
});
const mountPage = async (current: ImportState) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ import: current }))),
  );
  component = mount(Page, {
    target: document.body,
    props: { data: { current } as never, params: {}, form: null },
  });
  await tick();
};
const bar = (label = 'Import progress') =>
  document.querySelector(`div[role="progressbar"][aria-label="${label}"]`);

it('titles the run with the file name and shows the counts it has, with a determinate bar while loading', async () => {
  await mountPage(
    running('loading', {
      fileName: 'Orders 2026.xlsx',
      counts: { sheets: 3, rows: 1200, tables: 2, planned: 1000, loaded: 250 },
    }),
  );
  const text = document.body.textContent ?? '';
  expect(document.querySelector('h2')?.textContent).toBe(
    'Importing Orders 2026.xlsx',
  );
  expect(text).toContain('Sheets: 3 · Rows: 1,200');
  expect(text).toContain('Tables: 2 · Records: 1,000');
  expect(text).toContain('Records loaded: 250 of 1,000');
  expect(text).not.toContain('A large workbook can take');
  expect(text).not.toContain('second');
  // Two finished stages and a quarter of the third.
  const current = document.querySelector('[aria-current="step"]');
  expect(
    current
      ?.querySelector('[role="progressbar"]')
      ?.getAttribute('aria-valuenow'),
  ).toBe('25');
  expect(bar()?.getAttribute('aria-valuenow')).toBe('65');
});
it('is indeterminate and counts seconds only where nothing is measurable', async () => {
  await mountPage(running('planning', { counts: { sheets: 1, rows: 10 } }));
  const current = document.querySelector('[aria-current="step"]');
  const stepBar = current?.querySelector('[role="progressbar"]');
  expect(stepBar).toBeTruthy();
  expect(stepBar?.hasAttribute('aria-valuenow')).toBe(false);
  // The overall bar only moves on finished stages.
  expect(bar()?.getAttribute('aria-valuenow')).toBe('20');
});
it('shows the success state with the review action when the import passed its checks', async () => {
  await mountPage({
    ...ready(),
    counts: { tables: 2, planned: 4, loaded: 4, proved: 2 },
  });
  expect(document.querySelector('h2')?.textContent).toBe(
    'Ready to review — passed its checks',
  );
  expect(bar()?.getAttribute('aria-valuenow')).toBe('100');
  expect(document.body.textContent).toContain('Tables checked: 2 of 2');
  expect(document.querySelector('a[href="/changes"]')?.textContent).toBe(
    'Review',
  );
  expect(document.querySelector('[aria-current="step"]')).toBeNull();
});
it('marks the failed stage and announces the reason separately from its title', async () => {
  await mountPage(
    running('loading', {
      state: 'failed',
      status: 'failed',
      reason: 'engine',
      counts: { tables: 2, planned: 10, loaded: 4 },
      progress: [
        { stage: 'planning', at: 1 },
        { stage: 'loading', at: 2 },
        { stage: 'failed', at: 3 },
      ],
    }),
  );
  const status = document.querySelector(
    '[data-state="failed"] [role="status"]',
  );
  expect(status?.querySelector('h2')?.textContent).toBe(
    'The import could not finish',
  );
  const failedStep = document.querySelector('.smrt-stepper__failed');
  expect(failedStep?.textContent).toContain('Loading your data');
  expect(failedStep?.querySelector('.smrt-stepper__detail')).toBeNull();
  expect(failedStep?.querySelector('.smrt-stepper__sr')?.textContent).toBe(
    ', failed',
  );
  expect(status?.querySelector('p')?.textContent).toContain(
    'could not finish planning this import',
  );
  expect(failedStep?.querySelector('[role="progressbar"]')).toBeNull();
  expect(document.body.textContent).toContain('Try again');
});
