import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import {
  type AppDefinition,
  AppHost,
  type Command,
  createSqliteChangeEngine,
  enginePrincipal,
  MemoryVersionStore,
  type Template,
  type TransactionBinding,
  validate,
} from './index.ts';
import { slugFor } from './permissions.ts';
import { onPglite } from './pglite-env.ts';

const money = { type: 'money', money: { currency: 'CAD', scale: 2 } } as const;
const legacy: AppDefinition = {
  format: 1,
  name: 'Field office',
  recipes: [],
  models: {
    Dispatch: {
      fields: {
        vendor: { type: 'text' },
        journalValue: money,
        opened: { type: 'date' },
      },
    },
    Detail: {
      fields: {
        ledger: { type: 'reference', ref: 'Dispatch' },
        unrelated: { type: 'reference', ref: 'Detail' },
        description: { type: 'text' },
        count: { type: 'integer' },
        rate: money,
        extended: money,
      },
    },
  },
};
const binding: TransactionBinding = {
  kind: 'purchase-order',
  model: 'Dispatch',
  header: { counterparty: 'vendor', total: 'journalValue', date: 'opened' },
  lines: {
    model: 'Detail',
    parentField: 'ledger',
    subject: 'description',
    quantity: 'count',
    unitPrice: 'rate',
    amount: 'extended',
  },
};
const define: Command = { type: 'defineTransaction', definition: binding };
const author = { author: 'tester', approved: true } as const;

async function withApp(
  test: (host: AppHost, directory: string) => Promise<void>,
) {
  const directory = await mkdtemp(join(tmpdir(), 'engine-transaction-'));
  const host = await AppHost.open(join(directory, 'live'), {
    store: new MemoryVersionStore(),
  });
  try {
    await host.execute(
      hostOwner(host),
      {
        type: 'importTemplate',
        data: { format: 1, definition: legacy },
      },
      { author: 'tester' },
    );
    await test(host, directory);
  } finally {
    await host.close();
    await rm(directory, { recursive: true, force: true });
  }
}

it('validates only explicit visible fields and compatible money on distinct models', () => {
  expect(validate(legacy)).toEqual([]);
  for (const kind of ['sale', 'order', 'invoice', 'purchase-order'] as const)
    expect(
      validate({ ...legacy, transactions: [{ ...binding, kind }] }),
    ).toEqual([]);

  const invalid = (patch: unknown) =>
    validate({ ...legacy, transactions: [patch] }).join('\n');
  expect(invalid({ ...binding, model: 'dispatch' })).toContain('generated');
  expect(invalid({ ...binding, kind: 'purchaseOrder' })).toContain(
    'transaction kind',
  );
  expect(invalid({ ...binding, send: true })).toContain('transaction kind');
  expect(invalid({ ...binding, header: { paid: 'opened' } })).toContain(
    "invalid role 'paid'",
  );
  expect(invalid({ ...binding, header: { total: 'vendor' } })).toContain(
    'visible money',
  );
  expect(
    invalid({
      ...binding,
      lines: { ...binding.lines, parentField: 'unrelated' },
    }),
  ).toContain('must reference Dispatch');
  expect(invalid({ ...binding, lines: { model: 'Detail' } })).toContain(
    'lines need',
  );
  expect(validate({ ...legacy, transactions: [binding, binding] })).toContain(
    'duplicate transaction binding for Dispatch',
  );

  for (const rate of [
    { type: 'money' as const, hidden: true, money: money.money },
    { type: 'money' as const },
    { type: 'money' as const, money: { currency: 'USD', scale: 2 } },
    { type: 'money' as const, money: { currency: 'CAD', scale: 3 } },
  ]) {
    const def = structuredClone(legacy);
    def.models.Detail.fields.rate = rate;
    expect(validate({ ...def, transactions: [binding] }).join()).toMatch(
      /Detail\.rate/,
    );
  }
});

it('validates disabled view markers and removes them when their model is removed', async () => {
  for (const invalid of ['Dispatch', ['Missing'], ['Dispatch', 'Dispatch']])
    expect(
      validate({ ...legacy, transactionViewDisabled: invalid }).join(),
    ).toContain('distinct generated model names');
  expect(
    validate({
      ...legacy,
      transactions: [binding],
      transactionViewDisabled: ['Dispatch'],
    }).join(),
  ).toContain('both enabled and disabled');
  await withApp(async (host) => {
    const actor = hostOwner(host);
    await host.execute(actor, define, author);
    await host.execute(
      actor,
      { type: 'removeTransaction', model: 'Dispatch' },
      author,
    );
    expect(host.def.transactionViewDisabled).toEqual(['Dispatch']);
    await host.execute(actor, { type: 'removeModel', model: 'Detail' }, author);
    await host.execute(
      actor,
      { type: 'removeModel', model: 'Dispatch' },
      author,
    );
    expect(host.def.transactionViewDisabled).toBeUndefined();
    await host.execute(actor, { type: 'undo' }, author);
    expect(host.def.transactionViewDisabled).toEqual(['Dispatch']);
  });
});

it('allows a compatible bound quantity conversion and explains an invalid conversion', async () => {
  await withApp(async (host) => {
    const actor = hostOwner(host);
    await host.execute(actor, define, author);
    const command = {
      type: 'changeFieldType',
      model: 'Detail',
      field: 'count',
    } as const;
    await expect(
      host.execute(actor, { ...command, to: { type: 'text' } }, author),
    ).rejects.toThrow(
      /transaction view for Dispatch: Detail.count must be a visible number or integer field for quantity/,
    );
    await host.execute(actor, { ...command, to: { type: 'number' } }, author);
    expect(host.describe().models.Detail.fields.count.type).toBe('number');
    expect(host.describe().transactions).toEqual([binding]);
  });
});

it('requires approval, carries exact roles through rename and round-trips the definition', async () => {
  await withApp(async (host, directory) => {
    const actor = hostOwner(host);
    expect(host.describe().transactions).toBeUndefined();
    await expect(
      host.execute(actor, define, { author: 'tester' }),
    ).rejects.toMatchObject({ code: 'approval_required' });
    expect(host.describe().transactions).toBeUndefined();
    await host.execute(actor, define, author);
    expect(host.describe().transactions).toEqual([binding]);

    await expect(
      host.execute(
        actor,
        { type: 'hideField', model: 'Detail', field: 'rate' },
        author,
      ),
    ).rejects.toThrow(/transaction view for Dispatch/);
    await host.execute(
      actor,
      {
        type: 'renameField',
        model: 'Detail',
        from: 'ledger',
        to: 'dispatchLink',
      },
      author,
    );
    await host.execute(
      actor,
      {
        type: 'renameField',
        model: 'Dispatch',
        from: 'journalValue',
        to: 'documentTotal',
      },
      author,
    );
    const expected = {
      ...binding,
      header: { ...binding.header, total: 'documentTotal' },
      lines: { ...binding.lines, parentField: 'dispatchLink' },
    };
    expect(host.describe().transactions).toEqual([expected]);

    const data = (await host.execute(
      actor,
      { type: 'exportTemplate' },
      author,
    )) as Template;
    const restored = await AppHost.open(join(directory, 'restored'), {
      store: new MemoryVersionStore(),
    });
    try {
      const importCommand: Command = {
        type: 'importTemplate',
        data: JSON.parse(JSON.stringify(data)),
      };
      await expect(
        restored.execute(hostOwner(restored), importCommand, {
          author: 'tester',
        }),
      ).rejects.toMatchObject({ code: 'approval_required' });
      await restored.execute(hostOwner(restored), importCommand, author);
      expect(restored.describe().transactions).toEqual([expected]);
    } finally {
      await restored.close();
    }
  });
});

it.skipIf(onPglite)(
  'a changed draft mapping needs a new checked approval before publication',
  async () => {
    await withApp(async (live, directory) => {
      const actor = hostOwner(live);
      const engine = createSqliteChangeEngine();
      const rebuilt = await engine.rebuild(actor, live, {
        draftDir: join(directory, 'draft'),
        store: new MemoryVersionStore(),
        author: author.author,
        commands: [{ key: 'transaction', command: define }],
      });
      try {
        expect(rebuilt.blockers).toEqual([]);
        const first = await engine.checkBatch(actor, live, rebuilt.draft);
        expect(first.ok).toBe(true);
        const newer = { ...binding, kind: 'invoice' } as const;
        await rebuilt.draft.execute(
          actor,
          { type: 'defineTransaction', definition: newer },
          author,
        );
        await expect(
          engine.publishDraft(actor, live, rebuilt.draft, {
            ...author,
            expect: first.engineDigest as string,
          }),
        ).rejects.toThrow();
        expect(live.describe().transactions).toBeUndefined();
        const checked = await engine.checkBatch(actor, live, rebuilt.draft);
        expect(checked.engineDigest).not.toBe(first.engineDigest);
        await engine.publishDraft(actor, live, rebuilt.draft, {
          ...author,
          expect: checked.engineDigest as string,
        });
        expect(live.describe().transactions).toEqual([newer]);
      } finally {
        await rebuilt.draft.discard();
      }
    });
  },
);

it('reads only related rows under both read grants, including overflow and empty parents', async () => {
  await withApp(async (host) => {
    const actor = hostOwner(host);
    const parent = String(
      (await host.create(actor, 'Dispatch', { vendor: 'North' })).id,
    );
    const other = String(
      (await host.create(actor, 'Dispatch', { vendor: 'South' })).id,
    );
    const empty = String(
      (await host.create(actor, 'Dispatch', { vendor: 'East' })).id,
    );
    const expectedIds = [];
    for (let n = 0; n < 3; n++) {
      const row = await host.create(actor, 'Detail', {
        ledger: parent,
        description: `Item ${n}`,
      });
      expectedIds.push({ id: row.id, createdAt: row.createdAt });
    }
    expectedIds.sort(
      (a, b) =>
        String(a.createdAt).localeCompare(String(b.createdAt)) ||
        String(a.id).localeCompare(String(b.id)),
    );
    await host.execute(
      actor,
      {
        type: 'loadRecords',
        model: 'Detail',
        mode: 'insert',
        rows: Array.from({ length: 1001 }, (_, n) => ({
          ledger: other,
          description: `Unrelated ${n}`,
        })),
      },
      author,
    );
    const capped = await host.list(actor, 'Detail', 1000);
    expect(capped).toHaveLength(1000);
    expect(capped.every((row) => row.ledger === other)).toBe(true);

    const list = slugFor(host.def, 'Detail', 'list');
    const get = slugFor(host.def, 'Dispatch', 'get');
    const staff = (permissions: string[], tenantId = actor.tenantId) =>
      enginePrincipal({ kind: 'user', tenantId, userId: 'staff', permissions });
    const reader = staff([list, get]);
    const related = await host.listRelatedExact(
      reader,
      'Detail',
      'ledger',
      parent,
      2,
    );
    expect(related.rows.map((row) => row.id)).toEqual(
      expectedIds.slice(0, 2).map(({ id }) => id),
    );
    expect(related.overflow).toBe(true);
    expect(
      (await host.listRelatedExact(reader, 'Detail', 'ledger', parent, 3))
        .overflow,
    ).toBe(false);
    expect(
      await host.listRelatedExact(reader, 'Detail', 'ledger', empty, 1000),
    ).toEqual({ rows: [], overflow: false });
    await expect(
      host.listRelatedExact(reader, 'Detail', 'ledger', randomUUID(), 2),
    ).rejects.toThrow(/no Dispatch/);
    await expect(
      host.listRelatedExact(reader, 'Detail', 'description', parent, 2),
    ).rejects.toThrow(/visible reference/);
    await expect(
      host.listRelatedExact(reader, 'Detail', 'ledger', parent, 1001),
    ).rejects.toThrow(/limit/);
    for (const denied of [
      staff([list]),
      staff([get]),
      staff([list, get], randomUUID()),
    ])
      await expect(
        host.listRelatedExact(denied, 'Detail', 'ledger', parent, 2),
      ).rejects.toMatchObject({ code: 'forbidden' });
    await host.execute(
      actor,
      { type: 'hideField', model: 'Detail', field: 'ledger' },
      author,
    );
    await expect(
      host.listRelatedExact(reader, 'Detail', 'ledger', parent, 2),
    ).rejects.toThrow(/visible reference/);
  });
});

it('removes a binding with fresh approval, keeps records and unlocks its fields', async () => {
  await withApp(async (host) => {
    const actor = hostOwner(host);
    const command = { type: 'removeTransaction', model: 'Dispatch' } as const;
    const removeField = {
      type: 'removeField',
      model: 'Detail',
      field: 'rate',
    } as const;
    const parent = String(
      (await host.create(actor, 'Dispatch', { vendor: 'North' })).id,
    );
    await host.create(actor, 'Detail', {
      ledger: parent,
      description: 'Valve',
      rate: 200,
    });
    await host.execute(actor, define, author);
    const reviewed = await host.plan(command);
    expect(reviewed).toMatchObject({
      risky: true,
      preview: { definition: binding },
    });
    await expect(
      host.execute(actor, command, { author: 'tester' }),
    ).rejects.toMatchObject({ code: 'approval_required' });
    const staff = enginePrincipal({
      kind: 'user',
      tenantId: actor.tenantId,
      userId: 'staff',
    });
    await expect(host.execute(staff, command, author)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(host.execute(actor, removeField, author)).rejects.toThrow(
      /transaction view for Dispatch/,
    );
    await expect(
      host.execute(actor, { type: 'removeModel', model: 'Detail' }, author),
    ).rejects.toThrow(/transaction views for Dispatch/);
    expect(host.describe().transactions).toEqual([binding]);

    const rebound = { ...binding, kind: 'invoice' } as const;
    await host.execute(
      actor,
      { type: 'defineTransaction', definition: rebound },
      author,
    );
    await expect(
      host.execute(actor, command, {
        ...author,
        reviewedPreview: reviewed.preview,
      }),
    ).rejects.toThrow(/changed since review/);
    expect(host.describe().transactions).toEqual([rebound]);
    await host.execute(actor, command, author);
    expect(host.describe().transactions).toBeUndefined();
    expect((await host.list(actor, 'Detail'))[0]).toMatchObject({
      ledger: parent,
      rate: 200,
    });
    await expect(host.execute(actor, command, author)).rejects.toMatchObject({
      code: 'not_found',
    });
    await host.execute(actor, { type: 'undo' }, author);
    expect(host.describe().transactions).toEqual([rebound]);

    await host.execute(actor, command, author);
    await expect(
      host.execute(actor, { type: 'removeModel', model: 'Dispatch' }, author),
    ).rejects.toThrow(/reference needs ref/);
    await host.execute(actor, removeField, author);
    expect(host.describe().models.Detail.fields.rate).toBeUndefined();
    expect((await host.list(actor, 'Detail'))[0]).toMatchObject({
      ledger: parent,
      description: 'Valve',
    });
  });
});
