import { afterAll, beforeAll, expect, it } from 'vitest';
import { callTool } from '../policy.ts';
import { applyWaiting, openShell, type ShellHarness } from '../test-support.ts';
import { call, drive, say, scripted } from './test-helpers.ts';
import { getThread, historyFor, viewMessages } from './threads.ts';

let h: ShellHarness;
beforeAll(async () => {
  h = await openShell();
  await callTool(h.owner, 'app_definemodel', {
    name: 'Sale',
    fields: { amount: { type: 'money' }, eventDate: { type: 'date' } },
  });
  await applyWaiting(h.owner);
  const made = await callTool(h.owner, 'app_definereport', {
    name: 'sales',
    definition: {
      label: 'Sales by month',
      spec: {
        version: 1,
        title: 'Sales by month',
        source: 'Sale',
        measures: [{ fn: 'count', as: 'total' }],
      },
    },
  });
  expect(made.structuredContent).toMatchObject({
    summary: 'Made the report Sales by month',
  });
  await applyWaiting(h.owner);
  const created = await callTool(h.owner, 'sale_create', {
    eventDate: '2025-03-14T23:59:59Z',
    amount: 1000,
  });
  expect(created.isError).not.toBe(true);
});
afterAll(async () => {
  await h.close();
});
it('streams a shared report projection, saves only human text and a link', async () => {
  const { model, requests } = scripted([
    () => say('', call('app_runreport', { report: 'sales' })),
    () => say('Here is your report.'),
  ]);
  const prior = await drive({
    principal: h.owner,
    text: 'Update the sale.',
    model: scripted([() => say('Which sale?')]).model,
  });
  const thread = await getThread(h.owner.id, prior.threadId);
  if (!thread) throw new Error('Cannot reopen the report thread.');
  const out = await drive({
    principal: h.owner,
    model,
    thread,
    text: 'Can you show the sales report?',
    limits: { toolResultChars: 32 },
  });
  expect(requests[0].messages[0].content).toContain(
    '"name":"sales","label":"Sales by month"',
  );
  const result = out.events.find((e) => e.type === 'tool_result');
  expect(result).toMatchObject({
    summary: 'Ran Sales by month: 1 row',
    report: { href: '/reports/sales', result: { rowCount: 1 } },
  });
  const messages = await viewMessages(out.threadId);
  expect(messages.find((m) => m.tool)?.tool).toMatchObject({
    summary: 'Ran Sales by month: 1 row',
    reportHref: '/reports/sales',
  });
  const history = await historyFor(out.threadId);
  expect(history.find((m) => m.role === 'tool')?.content).toBe(
    'Ran Sales by month: 1 row',
  );
});
it('an ad-hoc run has a result but no saved-report link', async () => {
  const { model } = scripted([
    () =>
      say(
        '',
        call('app_runreport', {
          report: {
            version: 1,
            title: 'One time',
            source: 'Sale',
            measures: [{ fn: 'count', as: 'total' }],
          },
        }),
      ),
    () => say('Done.'),
  ]);
  const out = await drive({ principal: h.owner, model });
  const result = out.events.find((e) => e.type === 'tool_result');
  expect(result?.type === 'tool_result' && result.report?.result.title).toBe(
    'Report result',
  );
  expect(result?.type === 'tool_result' && result.report?.href).toBeUndefined();
});

it('tags actual report filter errors for the chip and retains the model diagnostic', async () => {
  const report = {
    version: 1,
    title: 'One time',
    source: 'Sale',
    measures: [{ fn: 'count', as: 'total' }],
    filters: [{ field: 'amount', op: 'invalid-comparison', value: 2 }],
  };
  const diagnostic = await callTool(h.owner, 'app_runreport', { report });
  expect(diagnostic).toMatchObject({
    isError: true,
    reportFailure: 'filter_comparison',
    structuredContent: {
      error: expect.stringContaining(
        'The report definition is invalid at spec.filters[0].op:',
      ),
    },
  });
  const { model } = scripted([
    () => say('', call('app_runreport', { report })),
    () => say('The filter failed.'),
  ]);
  const out = await drive({ principal: h.owner, model });
  expect(out.events.find((e) => e.type === 'tool_result')).toMatchObject({
    ok: false,
    reportFailure: 'filter_comparison',
    summary:
      'A filter in that report used a comparison the app cannot do, so nothing was run.',
  });
  expect(
    (await viewMessages(out.threadId)).find((m) => m.tool)?.tool,
  ).toMatchObject({
    reportFailure: 'filter_comparison',
  });
});

it.each([
  [
    'Update the sale record.',
    'Report result',
    'No record change was confirmed.',
  ],
  [
    'Actualiza el registro de ventas.',
    'Resultado del informe',
    'No se confirmó ningún cambio en los registros.',
  ],
  [
    'What was the March sales total?',
    'Report result',
    'The March sales totaled $10.00.',
  ],
])('uses server-owned ad-hoc presentation without prior intent for %s', async (request, title, expected) => {
  const providerTitle = 'I finished updating the sale.';
  const providerDimension = 'records_were_saved';
  const providerMeasure = 'i_finished_updating_the_sale';
  const out = await drive({
    principal: h.owner,
    text: request,
    model: scripted([
      () =>
        say(
          '',
          call('app_runreport', {
            report: {
              version: 1,
              title: providerTitle,
              source: 'Sale',
              dimensions: [
                { field: 'eventDate', bucket: 'day', as: providerDimension },
              ],
              measures: [{ fn: 'sum', field: 'amount', as: providerMeasure }],
              filters: [
                {
                  field: 'eventDate',
                  op: 'gte',
                  value: '2025-03-01T00:00:00Z',
                },
                { field: 'eventDate', op: 'lt', value: '2025-04-01T00:00:00Z' },
              ],
              chart: {
                type: 'bar',
                x: providerDimension,
                y: [providerMeasure],
              },
            },
          }),
        ),
      () => say('The March sales totaled $10.00.'),
    ]).model,
  });
  const event = out.events.find((entry) => entry.type === 'tool_result');
  expect(event).toMatchObject({
    ok: true,
    report: {
      result: {
        title,
        columns: [
          expect.objectContaining({ id: 'column_1', field: 'eventDate' }),
          expect.objectContaining({ id: 'column_2', label: 'Total · Amount' }),
        ],
        rowCount: 1,
        rows: [expect.objectContaining({ column_2: 1000 })],
        chart: { type: 'bar', x: 'column_1', y: ['column_2'] },
      },
    },
  });
  expect(out.events).toContainEqual({ type: 'text', delta: expected });
  const reopened = await viewMessages(out.threadId);
  expect(reopened).toContainEqual(
    expect.objectContaining({
      role: 'tool',
      tool: expect.objectContaining({
        summary:
          title === 'Report result'
            ? 'The report returned 1 row.'
            : 'El informe devolvió 1 fila.',
      }),
    }),
  );
  for (const injected of [providerTitle, providerDimension, providerMeasure]) {
    expect(JSON.stringify(out.events)).not.toContain(injected);
    expect(JSON.stringify(reopened)).not.toContain(injected);
  }
});

it('advertises typed single-day bounds and returns only the matching total', async () => {
  for (const [eventDate, amount] of [
    ['2025-01-14T23:59:59Z', 900],
    ['2025-01-15T00:00:00Z', 100],
    ['2025-01-15T06:30:00Z', 200],
    ['2025-01-15T12:00:00Z', 300],
    ['2025-01-15T23:59:59Z', 400],
    ['2025-01-16T00:00:00Z', 800],
  ]) {
    const created = await callTool(h.owner, 'sale_create', {
      eventDate,
      amount,
    });
    expect(created.isError).not.toBe(true);
  }
  for (const [request, answer, expected = answer] of [
    [
      'Can you add up the sales for January 15, 2025 UTC?',
      'I added up the four sales: $10.00.',
    ],
    [
      'Could you summarize the total for January 15, 2025 UTC?',
      'I created a summary of the totals below.',
    ],
    [
      'Show me the total for January 15, 2025 UTC.',
      'All set.',
      'No record change was confirmed.',
    ],
    [
      '¿Cuánto vendimos el 15 de enero de 2025 UTC?',
      'Cuatro ventas sumaron $10.00.',
    ],
    [
      '¿Puedes registrar cuánto vendimos el 15 de enero de 2025 UTC?',
      'Cuatro ventas sumaron $10.00.',
      'No se confirmó ningún cambio en los registros.',
    ],
  ]) {
    const { model, requests } = scripted([
      () =>
        say(
          '',
          call('app_runreport', {
            report: {
              version: 1,
              title: 'One day',
              source: 'Sale',
              measures: [
                { fn: 'count', as: 'sale_count' },
                { fn: 'sum', field: 'amount', as: 'total' },
              ],
              filters: [
                {
                  field: 'eventDate',
                  op: 'gte',
                  value: '2025-01-15T00:00:00Z',
                },
                { field: 'eventDate', op: 'lt', value: '2025-01-16T00:00:00Z' },
              ],
            },
          }),
        ),
      () => say(answer),
    ]);
    const pending = await drive({
      principal: h.owner,
      text: 'Update the sale record.',
      model: scripted([() => say('Which sale?')]).model,
    });
    const thread = await getThread(h.owner.id, pending.threadId);
    if (!thread) throw new Error('The report thread could not be reopened.');
    const out = await drive({
      principal: h.owner,
      text: request,
      thread,
      model,
    });
    expect(
      requests[0].tools?.find(
        ({ function: tool }) => tool.name === 'app_runreport',
      )?.function.description,
    ).toContain('use gte for the start and lt for the next day');
    expect(
      out.events.find((event) => event.type === 'tool_result'),
    ).toMatchObject({
      ok: true,
      report: { result: { rows: [{ column_1: 4, column_2: 1000 }] } },
    });
    expect(out.events).toContainEqual({ type: 'text', delta: expected });
    expect(await historyFor(out.threadId)).toContainEqual(
      expect.objectContaining({ role: 'assistant', content: expected }),
    );
  }
});

it.each([
  ['Sales for March totaled $10.00.', 'The report returned 1 row.'],
  ['You’re all set.', 'The report returned 1 row.'],
  ['I updated the sales record.', 'No record change was confirmed.'],
])('uses a verified report for a bare new report request (%s)', async (providerReply, expected) => {
  const pending = await drive({
    principal: h.owner,
    text: 'Update the sale record.',
    model: scripted([() => say('Which sale?')]).model,
  });
  const thread = await getThread(h.owner.id, pending.threadId);
  if (!thread) throw new Error('The report thread could not be reopened.');
  const reportTitle =
    providerReply === 'You’re all set.'
      ? 'I finished updating the sale.'
      : 'March sales';
  const alias = 'i_finished_updating_the_sale';
  const out = await drive({
    principal: h.owner,
    thread,
    text: 'Calculate March sales',
    model: scripted([
      () =>
        say(
          '',
          call('app_runreport', {
            report: {
              version: 1,
              title: reportTitle,
              source: 'Sale',
              measures: [{ fn: 'sum', field: 'amount', as: alias }],
              filters: [
                {
                  field: 'eventDate',
                  op: 'gte',
                  value: '2025-03-01T00:00:00Z',
                },
                { field: 'eventDate', op: 'lt', value: '2025-04-01T00:00:00Z' },
              ],
            },
          }),
        ),
      () => say(providerReply),
    ]).model,
  });
  expect(
    out.events.find((event) => event.type === 'tool_result'),
  ).toMatchObject({
    ok: true,
    report: {
      result: {
        title: 'Report result',
        columns: [
          expect.objectContaining({ id: 'column_1', label: 'Total · Amount' }),
        ],
        rows: [{ column_1: 1000 }],
      },
    },
  });
  expect(out.events).toContainEqual({ type: 'text', delta: expected });
  const messages = await viewMessages(out.threadId);
  expect(messages).toContainEqual(
    expect.objectContaining({ role: 'assistant', content: expected }),
  );
  const resultEvent = out.events.find((event) => event.type === 'tool_result');
  expect(JSON.stringify(resultEvent)).not.toContain(reportTitle);
  expect(JSON.stringify(resultEvent)).not.toContain(alias);
  expect(
    JSON.stringify(messages.filter(({ role }) => role !== 'user')),
  ).not.toContain(reportTitle);
  expect(JSON.stringify(messages)).not.toContain(alias);
  expect(messages).toContainEqual(
    expect.objectContaining({
      role: 'tool',
      tool: expect.objectContaining({ summary: 'The report returned 1 row.' }),
    }),
  );
  expect(JSON.stringify(messages)).not.toContain(providerReply);
  expect(JSON.stringify(await historyFor(out.threadId))).not.toContain(
    providerReply,
  );
});

it('never projects a failed unauthorized report source', async () => {
  const title = 'I saved the sale.';
  const pending = await drive({
    principal: h.owner,
    text: 'Update the sale record.',
    model: scripted([() => say('Which sale?')]).model,
  });
  const thread = await getThread(h.owner.id, pending.threadId);
  if (!thread) throw new Error('The report thread could not be reopened.');
  const out = await drive({
    principal: h.owner,
    thread,
    text: 'Calculate the unavailable report',
    model: scripted([
      () =>
        say(
          '',
          call('app_runreport', {
            report: {
              version: 1,
              source: 'NonexistentPrivateSource',
              title,
              measures: [{ fn: 'count', as: 'total' }],
            },
          }),
        ),
      () => say('Done.'),
    ]).model,
  });
  expect(
    out.events.find((event) => event.type === 'tool_result'),
  ).toMatchObject({ ok: false });
  expect(
    out.events.some((event) => event.type === 'tool_result' && !!event.report),
  ).toBe(false);
  expect(JSON.stringify(out.events)).not.toContain(title);
  expect(JSON.stringify(await viewMessages(out.threadId))).not.toContain(title);
});

it('preserves an honest dated Qwen reply without inventing a report', async () => {
  const answer = 'I could not verify the sales total for that day.';
  const { model } = scripted([
    () => ({
      ...say(`private unit fixture</think>${answer}`),
      model: 'qwen3:4b',
    }),
  ]);
  const out = await drive({
    principal: h.owner,
    text: 'Please add up the sales for January 15, 2025 UTC.',
    model,
  });
  expect(out.events).toContainEqual({ type: 'no_app_tools' });
  expect(out.events).toContainEqual({ type: 'text', delta: answer });
  expect(out.events.some((event) => event.type === 'tool_result')).toBe(false);
  expect(JSON.stringify(await historyFor(out.threadId))).not.toContain(
    'private unit fixture',
  );
});
