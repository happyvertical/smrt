import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseRuntimeReportSpec } from '@happyvertical/smrt-reports';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Command } from '../../engine/index.ts';
import { GET } from '../../routes/api/shell/help/context/+server.ts';
import { type ContextHelpReply, helpContextForRoute } from '../help.ts';
import { ModelAccessGrant } from '../objects/ModelAccessGrant.ts';
import { ASSISTANT_SCOPE } from './assistant/scope.ts';
import { runCommand } from './builder.ts';
import { closeHost, hostFor } from './host.ts';
import { resetProductManual } from './manual.ts';
import { principalFor } from './owner.ts';
import { callTool } from './policy.ts';
import {
  applyWaiting,
  openShell,
  runAs,
  type ShellHarness,
} from './test-support.ts';

let shell: ShellHarness;
const owner = () => shell.owner;
const member = () => shell.member;
const commands = (...items: Command[]) =>
  runAs(owner(), async () => {
    for (const command of items) await runCommand(command, owner());
  });

async function request(
  query: string,
  principal: { id: string; tenantId: string } | null,
) {
  const url = new URL(`http://localhost/api/shell/help/context?${query}`);
  return GET({
    request: new Request(url),
    url,
    locals: principal
      ? { user: { id: principal.id }, tenantId: principal.tenantId }
      : {},
  } as Parameters<typeof GET>[0]);
}

async function read(
  query: string,
  principal = owner(),
): Promise<ContextHelpReply> {
  const response = await request(query, principal);
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  return response.json();
}

beforeAll(async () => {
  shell = await openShell();
  writeFileSync(
    join(shell.dir, '01-usage.md'),
    '# Use this app\n\n## Reports\n\nOpen reports to review totals.\n',
  );
  process.env.SMRT_APP_SHELL_MANUAL_DIR = shell.dir;
  resetProductManual();

  await commands(
    {
      type: 'defineModel',
      name: 'Customer',
      label: 'Restricted customers',
      fields: { name: { type: 'text' } },
    },
    {
      type: 'defineModel',
      name: 'Sale',
      label: 'Sales',
      fields: {
        day: { type: 'date', required: true },
        total: { type: 'money', money: { currency: 'CAD', scale: 2 } },
        note: { type: 'text' },
        choice: { type: 'choice', choices: ['Private configured choice'] },
        customer: {
          type: 'reference',
          ref: 'Customer',
          label: 'Restricted customer profile',
        },
        hiddenNote: { type: 'text', label: 'Hidden note label' },
      },
    },
    { type: 'hideField', model: 'Sale', field: 'hiddenNote' },
    {
      type: 'setAppExperience',
      experience: {
        title: 'Application',
        description: 'Freeform private business description',
        navigation: [],
        tasks: [
          {
            id: 'browse-sales',
            kind: 'browse',
            label: 'Browse sales',
            model: 'Sale',
          },
          {
            id: 'new-sale',
            kind: 'create',
            label: 'Add a sale',
            model: 'Sale',
          },
          {
            id: 'customers',
            kind: 'browse',
            label: 'Browse private customers',
            model: 'Customer',
          },
        ],
      },
    },
    {
      type: 'defineReport',
      name: 'salesByMonth',
      definition: {
        label: 'Sales by month',
        description: 'Freeform report secrets',
        spec: parseRuntimeReportSpec({
          version: 1,
          title: 'Monthly sales',
          source: 'Sale',
          dimensions: [{ field: 'day', bucket: 'month' }],
          measures: [{ fn: 'sum', field: 'total' }],
          filters: [
            { field: 'note', op: 'eq', value: 'Protected filter literal' },
          ],
        }),
      },
    },
  );
  await applyWaiting(owner());
  await runAs(owner(), async () => {
    const host = await hostFor('live');
    await host.create(principalFor(owner(), host.def), 'Sale', {
      day: '2026-12-15',
      total: 2500,
      note: 'Actual record content',
    });
  });
}, 60_000);

afterAll(async () => {
  delete process.env.SMRT_APP_SHELL_MANUAL_DIR;
  resetProductManual();
  await shell.close();
});

describe('live contextual Help', () => {
  it('projects one bounded view with tasks, visible fields and real manual links', async () => {
    const detail = await read('view=detail&name=Sale');
    expect(detail.chapter).toMatchObject({
      view: 'detail',
      title: 'Sales',
      href: '/m/Sale',
      tasks: [
        { label: 'Browse sales', href: '/m/Sale' },
        { label: 'Add a sale', href: '/m/Sale/new' },
      ],
      fields: expect.arrayContaining([
        expect.objectContaining({ label: 'Total', currency: 'CAD' }),
        expect.objectContaining({ label: 'Day', required: true }),
      ]),
    });
    const report = await read('view=report&name=salesByMonth');
    expect(report).toMatchObject({
      chapter: {
        title: 'Sales by month',
        report: {
          source: { label: 'Sales', href: '/m/Sale' },
          dimensions: [{ field: 'Day', bucket: 'month' }],
          measures: [{ fn: 'sum', field: 'Total', currency: 'CAD' }],
          filtered: true,
        },
      },
      manual: { label: 'Reports', href: '/help/usage#reports' },
    });
    expect(JSON.stringify([detail, report])).not.toMatch(
      /Hidden note label|Actual record content|Private configured choice|Freeform|Protected filter literal/,
    );
  });

  it('rechecks current grants and leaves the bundled manual owner-only', async () => {
    expect((await read('view=detail&name=Sale', member())).chapter).toBeNull();
    await runAs(owner(), () => ModelAccessGrant.grant('Sale', 'read'));
    const detail = await read('view=detail&name=Sale', member());
    expect(detail.manual).toBeNull();
    expect(detail.chapter?.tasks.map(({ label }) => label)).toEqual([
      'Browse sales',
    ]);
    expect(JSON.stringify(detail)).not.toMatch(
      /Restricted customer|Browse private customers/,
    );
    expect((await read('view=new&name=Sale', member())).chapter).toBeNull();
    expect(
      (await read('view=report&name=salesByMonth', member())).chapter,
    ).toBeNull();
    await runAs(owner(), () => ModelAccessGrant.grant('Customer', 'read'));
    const report = await read('view=report&name=salesByMonth', member());
    expect(report.chapter?.report).toEqual({
      source: { label: 'Sales', href: '/m/Sale' },
    });
    await shell.db.query(
      "UPDATE model_access_grants SET model_stamp = 'stale'",
    );
    expect((await read('view=detail&name=Sale', member())).chapter).toBeNull();
  });

  it('does not derive Help from changes waiting and follows publish, rename, and reopen', async () => {
    const original = (await read('view=detail&name=Sale')).chapter;
    await commands(
      {
        type: 'addField',
        model: 'Sale',
        field: 'reviewNumber',
        definition: { type: 'integer' },
      },
      { type: 'renameField', model: 'Sale', from: 'note', to: 'memo' },
      { type: 'renameReport', from: 'salesByMonth', to: 'monthlySales' },
    );
    expect((await read('view=detail&name=Sale')).chapter).toEqual(original);
    expect((await read('view=report&name=monthlySales')).chapter).toBeNull();
    await applyWaiting(owner());
    const published = (await read('view=detail&name=Sale')).chapter;
    expect(published?.version).toBeGreaterThan(original?.version ?? 0);
    expect(published?.fields.map(({ label }) => label)).toContain('Memo');
    expect(published?.fields.map(({ label }) => label)).not.toContain('Note');
    expect((await read('view=report&name=salesByMonth')).chapter).toBeNull();
    expect(
      (await read('view=report&name=monthlySales')).chapter?.report,
    ).toBeDefined();

    await runAs(owner(), closeHost);
    expect((await read('view=detail&name=Sale')).chapter).toEqual(published);
  });

  it('refuses guests, other tenants and unrecognized context options', async () => {
    expect((await request('view=list&name=Sale', null)).status).toBe(401);
    expect(
      (await request('view=list&name=Sale', { ...owner(), tenantId: 'other' }))
        .status,
    ).toBe(403);
    for (const qs of [
      'view=list&name=Sale&target=draft',
      'view=list&name=https%3A%2F%2Fevil.test',
      'view=reports&name=Sale',
      'view=list&name=Sale&name=Customer',
    ])
      expect((await request(qs, owner())).status).toBe(400);
  });

  it('makes the same current chapter available to the owner assistant only', async () => {
    const context = { view: 'detail', name: 'Sale' };
    const expected = (await read('view=detail&name=Sale')).chapter;
    const reply = await callTool(
      owner(),
      'manual_search',
      { context },
      { ...ASSISTANT_SCOPE, contextualHelp: true },
    );
    expect(reply.structuredContent).toEqual({ chapter: expected });
    expect(reply.assistantHistory).toBe('transient');
    await expect(
      callTool(owner(), 'manual_search', { context }, ASSISTANT_SCOPE),
    ).rejects.toThrow(/unavailable/);
    await expect(
      callTool(owner(), 'manual_search', { context }),
    ).rejects.toThrow(/unavailable/);
    await expect(
      callTool(member(), 'manual_search', { context }, ASSISTANT_SCOPE),
    ).rejects.toThrow();
    await expect(
      callTool(
        owner(),
        'manual_search',
        { context: { ...context, record: 'private' } },
        { ...ASSISTANT_SCOPE, contextualHelp: true },
      ),
    ).rejects.toThrow(/invalid Help context/);
  });
});

it('maps the page route without its record ID, task query, or external URLs', () => {
  expect(
    helpContextForRoute('/m/[model]/[id]', {
      model: 'Sale',
      id: 'private-record',
    } as never),
  ).toEqual({ view: 'detail', name: 'Sale' });
  expect(helpContextForRoute('/m/[model]/new', { model: 'Sale' })).toEqual({
    view: 'new',
    name: 'Sale',
  });
  expect(
    helpContextForRoute('/reports/[name]', { name: 'monthlySales' }),
  ).toEqual({ view: 'report', name: 'monthlySales' });
  expect(
    helpContextForRoute('/m/[model]/[id]/print', { model: 'Sale' }),
  ).toBeNull();
  expect(
    helpContextForRoute('/m/[model]', { model: '../settings' }),
  ).toBeNull();
});
