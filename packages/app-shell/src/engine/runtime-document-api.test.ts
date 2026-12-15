import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseRuntimeReportSpec } from '@happyvertical/smrt-reports';
import { importPGlite } from '@happyvertical/sql/pglite';
import { expect, it } from 'vitest';
import { SHIPPED_TEMPLATES } from '../lib/templates/shipped.ts';
import { hostOwner } from '../test/engine-principal.ts';
import {
  type DatabaseConfig,
  type PGliteClient,
  withSchemaAdmin,
} from './db/index.ts';
import { AppHost } from './host.ts';
import { enginePrincipal, MemoryVersionStore } from './index.ts';
import { slugFor } from './permissions.ts';

const template = SHIPPED_TEMPLATES.find(
  ({ id }) => id === 'customers-invoices-cad',
)?.template.definition;
if (!template) throw new Error('Invoice fixture unavailable');

it.each([
  'sqlite',
  'pglite',
] as const)('guards generated document writes and exposes official status on %s', async (kind) => {
  const directory = await mkdtemp(join(tmpdir(), 'app-document-api-'));
  const store = new MemoryVersionStore();
  const schema = `app_doc_${randomUUID().replaceAll('-', '')}`;
  const client =
    kind === 'pglite'
      ? ((await (await importPGlite()).PGlite.create()) as PGliteClient)
      : undefined;
  const database: DatabaseConfig = client
    ? { kind: 'pglite', schema, client }
    : { kind: 'sqlite' };
  if (client)
    await withSchemaAdmin(database, (db) =>
      db.transaction((tx) => tx.query(`CREATE SCHEMA "${schema}"`)),
    );
  const open = () =>
    AppHost.open(directory, {
      database,
      store,
      allowUnfencedStore: true,
      appLimits: { maxRowsPerModel: 5 },
    });
  let host = await open();
  const owner = () => hostOwner(host);
  const approved = { approved: true, author: 'owner' };
  const rest = (method: string, path: string, body?: unknown) =>
    host.rest(
      owner(),
      {
        method,
        url: `/api/${path}`,
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      approved,
    );
  const tool = (name: string, args: Record<string, unknown>) =>
    host.callAppTool(owner(), name, args, approved);
  const header = (customer: unknown, status = 'Draft') => ({
    customer,
    status,
    tax: 0,
    discount: 0,
  });
  const line = (document: unknown, description = 'Crates') => ({
    document,
    description,
    quantity: 1,
    unitPrice: 1000,
  });
  const review = async (id: string) => {
    const result = await host.prepareDocumentIssue(owner(), 'Invoice', id);
    if (!result?.issue) throw new Error('Expected an issue review');
    return {
      attemptId: randomUUID(),
      expectedDraftRevision: result.issue.draftRevision,
      expectedSettingsRevision: result.issue.settingsRevision,
    };
  };
  const issue = (id: string, input: Awaited<ReturnType<typeof review>>) =>
    host.issueDocument(owner(), 'Invoice', id, input);
  try {
    const importedParent = randomUUID();
    const importedLine = randomUUID();
    await host.execute(
      owner(),
      {
        type: 'importTemplate',
        data: {
          format: 1,
          definition: template,
          records: {
            InvoiceLine: [{ id: importedLine, ...line(importedParent) }],
            Invoice: [{ id: importedParent, status: 'Draft' }],
          },
        },
      },
      approved,
    );
    expect(await host.get(owner(), 'InvoiceLine', importedLine)).toMatchObject({
      document: importedParent,
    });
    await host.remove(owner(), 'InvoiceLine', importedLine);
    await host.remove(owner(), 'Invoice', importedParent);
    await host.execute(
      owner(),
      {
        type: 'setBusinessSettings',
        expectedRevision: 0,
        patch: {
          organizationName: 'Willow Field Farm',
          organizationAddress: '12 Fixture Road',
          invoiceTax: { mode: 'none' },
        },
      },
      approved,
    );
    const customer = await host.create(owner(), 'Customer', {
      name: 'Juniper Kitchen',
    });
    const first = String(
      (await host.create(owner(), 'Invoice', header(customer.id))).id,
    );
    const firstLine = String(
      (await host.create(owner(), 'InvoiceLine', line(first))).id,
    );
    const settled = String(
      (await host.create(owner(), 'Invoice', header(customer.id))).id,
    );
    await host.create(owner(), 'InvoiceLine', line(settled));
    await host.update(owner(), 'Invoice', settled, { status: 'Sent' });
    // Approving a bulk load does not permit combining editable and non-draft
    // parents. No row or journal entry is saved when validation fails.
    await expect(
      host.execute(
        owner(),
        {
          type: 'loadRecords',
          model: 'InvoiceLine',
          mode: 'insert',
          rows: [
            line(first, 'Must not persist'),
            line(settled, 'Locked parent'),
          ],
        },
        approved,
      ),
    ).rejects.toThrow(/Only draft documents/);
    expect(await host.list(owner(), 'InvoiceLine')).toHaveLength(2);
    await host.update(owner(), 'Invoice', settled, { status: 'Draft' });
    const originalRequest = await review(first);
    const invoice = await issue(first, originalRequest);
    await issue(settled, await review(settled));

    const candidate = line(randomUUID());
    await expect(rest('POST', 'invoice_lines', candidate)).rejects.toThrow(
      /parent is unavailable/,
    );
    await expect(tool('invoiceline_create', candidate)).rejects.toThrow(
      /parent is unavailable/,
    );
    await expect(
      host.rest(owner(), {
        method: 'DELETE',
        url: `/api/invoice_lines/${firstLine}`,
      }),
    ).rejects.toMatchObject({ code: 'refused' });
    await expect(
      host.callAppTool(owner(), 'invoice_delete', { id: first }),
    ).rejects.toMatchObject({ code: 'refused' });

    const copiedNumber = ` ${invoice.officialNumber.toLowerCase()} `;
    await expect(
      rest('POST', 'invoices', {
        ...header(customer.id),
        number: copiedNumber,
      }),
    ).rejects.toThrow(/reserved/);
    await expect(
      tool('invoice_create', {
        ...header(customer.id),
        number: invoice.officialNumber,
      }),
    ).rejects.toThrow(/reserved/);

    if (client) {
      const guest = enginePrincipal({
        kind: 'guest',
        tenantId: host.tenantId,
        userId: null,
        permissions: [slugFor(host.def, 'Invoice', 'create')],
      });
      const submit = (number: string) =>
        host.guestCreate(guest, 'Invoice', ['number', 'status'], {
          number,
          status: 'Draft',
        });
      await expect(submit(copiedNumber)).resolves.toBeUndefined();
      expect(await host.list(owner(), 'Invoice')).toHaveLength(2);
      await expect(submit('External order #9')).resolves.toBeUndefined();
      const submitted = (await host.list(owner(), 'Invoice')).find(
        ({ number }) => number === 'External order #9',
      );
      if (!submitted)
        throw new Error('Expected the free-form guest submission');
      await host.remove(owner(), 'Invoice', String(submitted.id));
    }

    const created = await rest(
      'POST',
      'invoices/ignored-item-segment',
      header(customer.id),
    );
    expect(created.status).toBe(201);
    const draft = String(JSON.parse(created.body).id);
    await expect(
      host.update(owner(), 'Invoice', draft, { number: copiedNumber }),
    ).rejects.toThrow(/reserved/);
    const createdTool = await tool('invoice_create', header(customer.id));
    expect(createdTool).toMatchObject({
      isError: false,
      structuredContent: { status: 'Draft' },
    });
    expect(
      (await rest('PATCH', `/invoices/${draft}`, { terms: 'Net 30' })).status,
    ).toBe(200);
    expect(
      await tool('invoice_update', { id: draft, terms: 'Net 15' }),
    ).toMatchObject({
      isError: false,
      structuredContent: { terms: 'Net 15' },
    });
    const childPermissions = ['get', 'create', 'update'].map((action) =>
      slugFor(host.def, 'InvoiceLine', action),
    );
    const lineStaff = (permissions: string[], tenantId = host.tenantId) =>
      enginePrincipal({
        kind: 'user',
        userId: randomUUID(),
        tenantId,
        permissions,
      });
    const authorized = lineStaff([
      ...childPermissions,
      slugFor(host.def, 'Invoice', 'get'),
    ]);
    const childOnly = lineStaff(childPermissions);
    await expect(
      host.checkTransactionParentForCreate(
        authorized,
        'InvoiceLine',
        'document',
        draft,
      ),
    ).resolves.toBeUndefined();
    await expect(
      host.checkTransactionParentForCreate(
        childOnly,
        'InvoiceLine',
        'document',
        draft,
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      host.callAppTool(childOnly, 'invoiceline_create', line(draft)),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      host.callAppTool(
        lineStaff(
          [...childPermissions, slugFor(host.def, 'Invoice', 'get')],
          randomUUID(),
        ),
        'invoiceline_create',
        line(draft),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const staffLine = await host.callAppTool(
      authorized,
      'invoiceline_create',
      line(draft, 'Authorized'),
    );
    expect(staffLine.isError).toBe(false);
    const staffLineId = (staffLine.structuredContent as { id: string }).id;
    await expect(
      host.checkTransactionLineParents(authorized, 'InvoiceLine', staffLineId),
    ).resolves.toBeUndefined();
    await expect(
      host.checkTransactionLineParents(childOnly, 'InvoiceLine', staffLineId),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      host.update(childOnly, 'InvoiceLine', staffLineId, {
        description: 'Denied',
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      host.update(authorized, 'InvoiceLine', staffLineId, {
        document: first,
        description: 'Denied',
      }),
    ).rejects.toMatchObject({ code: 'refused' });
    expect(await host.get(owner(), 'InvoiceLine', staffLineId)).toMatchObject({
      document: draft,
      description: 'Authorized',
    });
    await expect(
      host.callAppTool(owner(), 'invoiceline_delete', { id: staffLineId }),
    ).rejects.toMatchObject({ code: 'approval_required' });
    await host.remove(owner(), 'InvoiceLine', staffLineId);

    const createdLine = await tool('invoiceline_create', line(draft));
    expect(createdLine).toMatchObject({
      isError: false,
      structuredContent: { document: draft },
    });
    const draftLine = String(
      (createdLine.structuredContent as { id: string }).id,
    );
    await expect(
      rest('PATCH', `invoices/${first}`, { terms: 'Edited' }),
    ).rejects.toThrow(/immutable/);
    await expect(
      tool('invoiceline_update', { id: firstLine, document: draft }),
    ).rejects.toThrow(/immutable/);
    await expect(
      tool('invoiceline_update', { id: draftLine, document: first }),
    ).rejects.toThrow(/immutable/);
    await expect(rest('POST', 'invoice_lines', line(first))).rejects.toThrow(
      /immutable/,
    );
    await expect(
      rest('POST', 'invoices', [header(customer.id)]),
    ).rejects.toThrow(/immutable/);
    await expect(tool('invoiceline_delete', { id: firstLine })).rejects.toThrow(
      /immutable/,
    );
    expect(await tool('invoiceline_delete', { id: draftLine })).toMatchObject({
      isError: false,
    });

    const staff = enginePrincipal({
      kind: 'user',
      tenantId: host.tenantId,
      userId: 'staff',
      permissions: [
        slugFor(host.def, 'Invoice', 'get'),
        slugFor(host.def, 'Invoice', 'list'),
      ],
    });
    await expect(
      host.callAppTool(staff, 'invoice_update', { id: draft, terms: 'Denied' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      host.create(owner(), 'Invoice', header(customer.id, 'Issued')),
    ).rejects.toThrow(/Issue document/);
    await expect(
      host.update(owner(), 'Invoice', draft, { status: 'Issued' }),
    ).rejects.toThrow(/Issue document/);
    const forgeRest = await rest(
      'POST',
      'invoices',
      header(customer.id, 'Issued'),
    ).catch((e: Error) => e);
    expect(forgeRest instanceof Error || forgeRest.status >= 400).toBe(true);
    const forgeTool = await tool('invoice_update', {
      id: draft,
      status: 'Issued',
    }).catch((e: Error) => e);
    expect(forgeTool instanceof Error || forgeTool.isError).toBe(true);

    expect(
      JSON.parse((await rest('GET', `invoices/${first}`)).body),
    ).toMatchObject({ status: 'Issued', number: invoice.officialNumber });
    const filtered = await rest('GET', 'invoices?status=Issued');
    expect(filtered.status).toBe(200);
    expect(JSON.parse(filtered.body)).toHaveLength(2);
    expect(await tool('invoice_get', { id: first })).toMatchObject({
      structuredContent: { status: 'Issued' },
    });
    expect(
      await tool('invoice_list', { where: { status: 'Issued' } }),
    ).toMatchObject({ structuredContent: { meta: { total: 2 } } });
    expect(
      await host.searchRecords(owner(), 'Invoice', {
        field: 'status',
        query: 'Issued',
        page: 1,
      }),
    ).toMatchObject({ total: 2 });
    expect(
      (
        await host.runReport(
          owner(),
          parseRuntimeReportSpec({
            version: 1,
            title: 'Invoices by status',
            source: 'Invoice',
            dimensions: [{ field: 'status', as: 'status' }],
            measures: [{ fn: 'count', as: 'count' }],
          }),
        )
      ).rows,
    ).toEqual(
      expect.arrayContaining([
        { status: 'Issued', count: 2 },
        { status: 'Draft', count: 2 },
      ]),
    );

    await host.create(owner(), 'InvoiceLine', line(draft));
    const ready = await review(draft);
    const [issuance, write] = await Promise.allSettled([
      issue(draft, ready),
      rest('POST', 'invoice_lines', line(draft, 'Racing row')),
    ]);
    if (issuance.status === 'fulfilled') {
      expect(write).toMatchObject({ status: 'rejected' });
      expect(issuance.value.lines.map(({ subject }) => subject)).toEqual([
        'Crates',
      ]);
    } else {
      expect(issuance.reason).toMatchObject({
        message: expect.stringMatching(/changed/),
      });
      expect(write).toMatchObject({
        status: 'fulfilled',
        value: { status: 201 },
      });
    }
    const legacyNumber = 'INV-0042';
    const revised = String(
      (
        await host.create(owner(), 'Invoice', {
          ...header(customer.id),
          number: legacyNumber,
        })
      ).id,
    );
    const legacyId = String(
      (createdTool.structuredContent as { id: string }).id,
    );
    await host.update(owner(), 'Invoice', legacyId, {
      status: 'Sent',
      number: legacyNumber,
      issued: '2019-01-05',
    });
    const historical = await host.previewOfficialDocumentNumber(
      owner(),
      'Invoice',
      legacyId,
    );
    if (!historical) throw new Error('Expected a reservation review');
    await expect(
      host.adoptOfficialDocumentNumber(owner(), 'Invoice', legacyId, {
        expectedSettingsRevision: historical.settingsRevision,
        expectedSourceRevision: historical.sourceRevision,
      }),
    ).resolves.toBe(legacyNumber);

    // Leave an already-recorded source value alone, including full-row tool
    // updates, while allowing the owner to replace it with a free reference.
    expect(
      await tool('invoice_update', {
        id: revised,
        number: legacyNumber,
        terms: 'Net 7',
      }),
    ).toMatchObject({
      isError: false,
      structuredContent: { number: legacyNumber },
    });
    expect(
      (await rest('PATCH', `invoices/${revised}`, { number: 'Sheet 1 #42' }))
        .status,
    ).toBe(200);
    await expect(
      rest('PATCH', `invoices/${revised}`, { number: legacyNumber }),
    ).rejects.toThrow(/reserved/);
    await expect(
      tool('invoice_update', {
        id: revised,
        number: legacyNumber.toLowerCase(),
      }),
    ).rejects.toThrow(/reserved/);
    await expect(
      host.update(owner(), 'Invoice', revised, { number: legacyNumber }),
    ).rejects.toThrow(/reserved/);
    expect(await host.get(owner(), 'Invoice', revised)).toMatchObject({
      status: 'Draft',
      number: 'Sheet 1 #42',
    });
    const capped = await rest(
      'POST',
      '/invoices/ignored-item-segment',
      header(customer.id),
    );
    expect(capped.status).toBe(403);
    expect(JSON.parse(capped.body)).toMatchObject({ code: 'app_limit' });
    await expect(tool('invoice_create', header(customer.id))).rejects.toThrow(
      /app limit reached/,
    );
    await host.close();

    // Reproduce storage from the previous runtime: genuine reservations
    // already exist but the bound live status still says Draft (or a separate
    // business status). Expected SQL projection does not rewrite the ledger.
    const legacySql =
      "UPDATE u_invoices SET status = CASE WHEN CAST(id AS TEXT) = ? THEN 'Draft' ELSE 'Paid' END WHERE CAST(id AS TEXT) IN (?, ?)";
    if (client) {
      await withSchemaAdmin(database, (db) =>
        db.transaction((tx) =>
          tx.query(legacySql.replace('u_invoices', `"${schema}".u_invoices`), [
            first,
            first,
            settled,
          ]),
        ),
      );
    } else {
      const db = new DatabaseSync(join(directory, 'app.db'));
      try {
        db.prepare(legacySql).run(first, first, settled);
      } finally {
        db.close();
      }
    }
    host = await open();
    expect(await host.get(owner(), 'Invoice', first)).toMatchObject({
      status: 'Issued',
    });
    expect(await host.get(owner(), 'Invoice', settled)).toMatchObject({
      status: 'Paid',
    });
    expect(await host.get(owner(), 'Invoice', revised)).toMatchObject({
      status: 'Draft',
    });
    expect(await issue(first, originalRequest)).toEqual(invoice);
  } finally {
    await host.close();
    await client?.close?.();
    await rm(directory, { recursive: true, force: true });
  }
});
