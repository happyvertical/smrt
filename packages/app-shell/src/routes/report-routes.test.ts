import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ReportTimeoutError } from '../engine/errors.ts';
import { runCommand } from '../lib/server/builder.ts';
import { discardChanges, previewChanges } from '../lib/server/changes.ts';
import { hostFor } from '../lib/server/host.ts';
import {
  applyWaiting,
  openShell,
  runAs,
  type ShellHarness,
} from '../lib/server/test-support.ts';
import { REPORT_FAILURE_HEADER } from '../lib/ui/report-failure.ts';
import { hostOwner } from '../test/engine-principal.ts';
import { GET, POST } from './api/shell/reports/[name]/+server.ts';
import { GET as csv } from './api/shell/reports/[name]/csv/+server.ts';

let h: ShellHarness;
const spec = {
  version: 1,
  title: 'Totals',
  source: 'Order',
  dimensions: [{ field: 'customer', as: 'customer' }],
  measures: [{ fn: 'sum', field: 'amount', as: 'total' }],
  chart: { type: 'table' },
};
beforeAll(async () => {
  h = await openShell();
  await runAs(h.owner, async () => {
    await runCommand(
      {
        type: 'defineModel',
        name: 'Customer',
        fields: { name: { type: 'text' } },
      },
      h.owner,
      'live',
    );
    await runCommand(
      {
        type: 'defineModel',
        name: 'Order',
        fields: {
          customer: { type: 'reference', ref: 'Customer' },
          amount: { type: 'money' },
        },
      },
      h.owner,
      'live',
    );
  });
  await applyWaiting(h.owner);
  const host = await hostFor('live');
  const c = await host.create(hostOwner(host), 'Customer', {
    name: 'Acme, "Ltd"',
  });
  await host.create(hostOwner(host), 'Order', { customer: c.id, amount: 1250 });
  await runAs(h.owner, () =>
    runCommand(
      {
        type: 'defineReport',
        name: 'sales',
        definition: { label: 'Sales', spec },
      } as never,
      h.owner,
      'live',
    ),
  );
  await applyWaiting(h.owner);
});
afterAll(async () => {
  await h.close();
});
function event(
  who: typeof h.owner | null,
  _unused = 'live',
  body?: unknown,
  name = 'sales',
) {
  const url = new URL(`http://localhost/api/shell/reports/${name}`);
  return {
    url,
    params: { name },
    request: new Request(url, {
      method: body ? 'POST' : 'GET',
      headers: { origin: url.origin, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    locals: who
      ? { user: { id: who.id }, tenantId: who.tenantId, permissions: [] }
      : { user: null, tenantId: null },
  } as never;
}
it('requires the owner for results, CSV and mutations, including a different tenant', async () => {
  // a member with no grants is staff: the report is not theirs to see (404);
  // renaming or removing is the owner's (403)
  for (const call of [GET, csv, POST])
    for (const who of [null, h.member, h.stranger])
      expect((await call(event(who))).status).toBe(
        who ? (who === h.member && call !== POST ? 404 : 403) : 401,
      );
});
it('runs and exports display labels, money and RFC 4180 quotes', async () => {
  expect((await GET(event(h.owner))).status).toBe(200);
  const response = await csv(event(h.owner));
  expect(response.headers.get('content-type')).toContain('text/csv');
  expect(await response.text()).toContain('"Acme, ""Ltd""",$12.50\r\n');
  expect((await csv(event(h.owner, 'live', undefined, 'missing'))).status).toBe(
    404,
  );
});
it('renames and removes only as changes waiting; preview uses plain words', async () => {
  expect(
    (await POST(event(h.owner, 'live', { action: 'rename', to: 'newSales' })))
      .status,
  ).toBe(200);
  // live still has the old link until the owner applies
  expect((await GET(event(h.owner))).status).toBe(200);
  const { preview } = await runAs(h.owner, () => previewChanges());
  expect(preview.versions.at(-1)?.summary).toContain(
    'Changed the link of report Sales.',
  );
  await runAs(h.owner, () => discardChanges());
  expect(
    (await POST(event(h.owner, 'live', { action: 'remove' }))).status,
  ).toBe(200);
  expect((await POST(event(h.owner, 'live', { action: 'bogus' }))).status).toBe(
    400,
  );
  expect((await GET(event(h.owner))).status).toBe(200);
  await runAs(h.owner, () => discardChanges());
});

it('redacts opaque failures and recognizes the typed timeout for reads and CSV', async () => {
  const host = await hostFor('live');
  const run = vi.spyOn(host, 'runReport');
  try {
    for (const call of [GET, csv]) {
      for (const diagnostic of [
        'SELECT password FROM /private/app.db',
        'report time limit exceeded',
      ]) {
        run.mockRejectedValueOnce(new Error(diagnostic));
        const response = await call(event(h.owner));
        expect(response.status).toBe(400);
        expect(response.headers.get(REPORT_FAILURE_HEADER)).toBe(
          call === GET ? 'changed' : null,
        );
        expect(await response.json()).toEqual({
          error:
            'This report could not run. Its fields may have changed. Ask the assistant to update it.',
        });
      }
      run.mockRejectedValueOnce(new ReportTimeoutError());
      const timeout = await call(event(h.owner));
      expect(timeout.status).toBe(409);
      expect(timeout.headers.get(REPORT_FAILURE_HEADER)).toBe(
        call === GET ? 'timeout' : null,
      );
      expect(await timeout.json()).toEqual({
        error:
          'This report took too long. Try a smaller period or fewer groups.',
      });
    }
  } finally {
    run.mockRestore();
  }
});

it('names truncated CSV downloads as bounded samples without changing the CSV body', async () => {
  const host = await hostFor('live');
  const result = await host.runReport(hostOwner(host), 'sales');
  const run = vi.spyOn(host, 'runReport');
  try {
    run.mockResolvedValueOnce({ ...result, truncated: false });
    const full = await csv(event(h.owner));
    expect(full.headers.get('content-disposition')).toBe(
      'attachment; filename="sales.csv"',
    );
    const body = await full.text();
    run.mockResolvedValueOnce({ ...result, truncated: true });
    const sample = await csv(event(h.owner));
    expect(sample.headers.get('content-disposition')).toBe(
      'attachment; filename="sales-bounded-sample.csv"',
    );
    expect(await sample.text()).toBe(body);
  } finally {
    run.mockRestore();
  }
});
