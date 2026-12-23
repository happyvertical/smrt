import type { PrincipalRun } from '@happyvertical/smrt-agents';
import {
  invokeManifestTool,
  isMoneyField,
  type ManifestTool,
} from '@happyvertical/smrt-chat';
import { ObjectRegistry } from '@happyvertical/smrt-core';
import type { NativeListLookup } from './native-recipes.js';
import {
  dayBounds,
  MAX_RECORD_ROWS,
  type RecordField,
  type RecordFieldType,
  type RecordRow,
  type RecordSource,
  tooManyRecords,
} from './record-tools.js';

/** What the lookups read from: each reader applies its own permission checks. */
export interface RecordReaders {
  readableLists(locals: object): Promise<
    {
      model: string;
      fields: string[];
      permission: string;
      lookup: NativeListLookup;
    }[]
  >;
  listRows(
    model: string,
    locals: object,
    most: number,
    only?: {
      between?: { field: string; from?: string; to?: string };
      among?: { field: string; values: readonly string[] };
    },
  ): Promise<RecordRow[] | null>;
  recordNames(
    ids: readonly string[],
    locals: object,
  ): Promise<ReadonlyMap<string, string>>;
  stockUnits(
    locals: object,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, string>>;
  pastSales(
    locals: object,
    input: { from?: string; to?: string; most: number; probe?: boolean },
  ): Promise<{
    sales: ReadonlyMap<
      string,
      {
        id: string;
        soldOn: string;
        currency: string;
        reference: string | null;
        customerId: string | null;
        counterparty: string | null;
      }
    >;
    lines: readonly RecordRow[];
  } | null>;
}

interface Declared {
  type?: string;
  related?: unknown;
  sensitive?: boolean;
  ui?: { format?: string; widget?: string };
  _meta?: { sensitive?: boolean; ui?: { format?: string; widget?: string } };
}
const TYPES: Readonly<Record<string, RecordFieldType>> = {
  text: 'text',
  string: 'text',
  integer: 'number',
  decimal: 'number',
  number: 'number',
  boolean: 'boolean',
  datetime: 'date',
  date: 'date',
};
/** Kept by the framework; an owner never sees them. */
export const INTERNAL: ReadonlySet<string> = new Set([
  'id',
  'slug',
  'context',
  'tenantId',
  'created_at',
  'updated_at',
  'updatedAt',
]);

/** A declared field as the lookups hold it, or null for one they cannot. */
export function recordField(
  name: string,
  declared: Declared | undefined,
): RecordField | null {
  if (declared?.sensitive || declared?._meta?.sensitive) return null;
  const ui = declared?.ui ?? declared?._meta?.ui;
  if (declared?.related || /[a-z\d]Id$/.test(name))
    return { name, type: 'text', id: true };
  if (/[a-z]At$/.test(name)) return { name, type: 'date' };
  const type = TYPES[String(declared?.type ?? '').toLowerCase()];
  if (!type) return null;
  if (type === 'number' && isMoneyField(declared))
    return { name, type: 'money' };
  if (type === 'text' && (ui?.format === 'date' || ui?.format === 'datetime'))
    return { name, type: 'date' };
  return { name, type };
}

export const runLocals = (run: PrincipalRun) => ({
  user: { id: run.context.userId },
  tenantId: run.context.tenantId,
  principalKind: 'human',
  permissions: [...run.permissions],
});

/** Every id field gains a readable twin: `customerId` and `customer`. */
function withNames(
  fields: readonly RecordField[],
  names: Readonly<Record<string, string>> = {},
) {
  const taken = new Set(fields.map(({ name }) => name));
  const twins = new Map<string, string>();
  for (const { name, id } of fields) {
    // The owner's own links have plain names: `location` and `locationName`.
    const twin =
      names[name] ??
      (/Id$/.test(name) ? name.replace(/Id$/, '') : `${name}Name`);
    if (!id || taken.has(twin)) continue;
    taken.add(twin);
    twins.set(name, twin);
  }
  return {
    twins,
    fields: [
      { name: 'id', type: 'text' as const, id: true },
      ...fields.flatMap((field): RecordField[] => {
        const twin = twins.get(field.name);
        return twin ? [{ name: twin, type: 'text' }, field] : [field];
      }),
    ],
  };
}

export function createRecordSources(host: {
  readers?: RecordReaders;
  /** Lists the assistant may read directly, such as the owner's own. */
  lists: readonly { tool: ManifestTool; label: string }[];
  /** Fields the owner has hidden from this list. */
  isHidden(model: string, field: string): boolean;
  db: unknown;
}) {
  const { readers } = host;

  const named = async (
    rows: readonly RecordRow[],
    twins: ReadonlyMap<string, string>,
    locals: object,
  ) => {
    const ids = [
      ...new Set(
        rows.flatMap((row) =>
          [...twins.keys()].flatMap((field) =>
            typeof row[field] === 'string' && row[field]
              ? [row[field] as string]
              : [],
          ),
        ),
      ),
    ];
    const names = new Map<string, string>();
    for (let at = 0; readers && at < ids.length; at += 1000)
      for (const [id, name] of await readers.recordNames(
        ids.slice(at, at + 1000),
        locals,
      ))
        names.set(id, name);
    return rows.map((row) => ({
      ...row,
      ...Object.fromEntries(
        [...twins].flatMap(([field, twin]) => {
          const id = row[field];
          if (typeof id !== 'string' || !id) return [];
          // An unnamed order is known on its page by a short handle.
          const name =
            names.get(id) ??
            (field === 'contractId' ? `#${id.slice(0, 8)}` : undefined);
          return name ? [[twin, name]] : [];
        }),
      ),
    }));
  };

  const fromScreens = async (locals: object): Promise<RecordSource[]> => {
    const lists = (await readers?.readableLists(locals)) ?? [];
    return Promise.all(
      // Without the field that names them, its page shows no rows either.
      lists
        .filter(
          ({ fields, lookup }) =>
            !lookup.namedBy || fields.includes(lookup.namedBy),
        )
        .map(async ({ model, fields: names, lookup }) => {
          const declared = await ObjectRegistry.getAllFields(model);
          const typed = (name: string) =>
            recordField(name, declared.get(name) as Declared | undefined);
          const parents = lookup.parent
            ? lists.filter((list) => lookup.parent?.models.includes(list.model))
            : [];
          const inherited = await Promise.all(
            parents.map(async (list) => {
              const all = await ObjectRegistry.getAllFields(list.model);
              return (lookup.parent?.fields ?? [])
                .filter((name) => list.fields.includes(name))
                .map((name) =>
                  recordField(name, all.get(name) as Declared | undefined),
                );
            }),
          );
          const own = [
            ...names.map(typed),
            ...inherited.flat(),
            ...(lookup.unitOf ? [{ name: 'unit', type: 'text' as const }] : []),
            ...(lookup.derived ?? []),
          ].filter((field) => !!field);
          const { twins, fields } = withNames(
            [...new Map(own.map((field) => [field.name, field])).values()],
            lookup.names,
          );
          const has = (name?: string) =>
            name && fields.some((field) => field.name === name)
              ? name
              : undefined;
          return {
            label: lookup.label,
            about: lookup.about,
            seeAlso: lookup.seeAlso,
            fields,
            date: has(lookup.date),
            currency: has(lookup.currency),
            unit: lookup.unitOf ? 'unit' : has(lookup.unit),
            async load({ run, from, to }) {
              const now = runLocals(run);
              const date = has(lookup.date);
              const between =
                date && (from || to) ? { field: date, from, to } : undefined;
              const read = async (
                name: string,
                only?: Parameters<RecordReaders['listRows']>[3],
              ) => {
                const found = await readers?.listRows(
                  name,
                  now,
                  MAX_RECORD_ROWS,
                  only,
                );
                if (!found) throw tooManyRecords();
                return found;
              };
              let rows: RecordRow[] = [];
              if (!lookup.parent) rows = await read(model, { between });
              else {
                const { field, fields: copied } = lookup.parent;
                const above = new Map<unknown, RecordRow>();
                for (const list of parents)
                  for (const row of await read(list.model, { between }))
                    above.set(row.id, row);
                if (between) {
                  const ids = [...above.keys()].map(String);
                  for (let at = 0; at < ids.length; at += 1000) {
                    rows.push(
                      ...(await read(model, {
                        among: { field, values: ids.slice(at, at + 1000) },
                      })),
                    );
                    if (rows.length > MAX_RECORD_ROWS) throw tooManyRecords();
                  }
                } else rows = await read(model);
                // A row whose record this person cannot see is left out too.
                rows = rows.flatMap((row) => {
                  const parent = above.get(row[field]);
                  return parent
                    ? [
                        {
                          ...Object.fromEntries(
                            copied.map((name) => [name, parent[name]]),
                          ),
                          ...row,
                        },
                      ]
                    : [];
                });
              }
              if (lookup.unitOf && readers) {
                const by = lookup.unitOf;
                const units = await readers.stockUnits(now, [
                  ...new Set(rows.map((row) => String(row[by]))),
                ]);
                rows = rows.map((row) => ({
                  ...row,
                  unit: units.get(String(row[by])),
                }));
              }
              const derive = lookup.derive;
              if (derive)
                rows = rows.map((row) => ({ ...row, ...derive(row) }));
              const result = await named(rows, twins, now);
              const needed = lookup.namedBy && twins.get(lookup.namedBy);
              return needed
                ? result.filter((row: RecordRow) => !!row[needed])
                : result;
            },
          } satisfies RecordSource;
        }),
    );
  };

  const fromLists = () =>
    Promise.all(
      host.lists.map(async ({ tool, label }): Promise<RecordSource | null> => {
        const model = tool.qualifiedName ?? tool.className;
        const declared = new Map<string, Declared>([
          ...((await ObjectRegistry.getAllFields(model)) as Map<
            string,
            Declared
          >),
          ...Object.entries(
            ObjectRegistry.getWriteThroughFields(model) as Record<
              string,
              Declared
            >,
          ),
        ]);
        const own = [...declared].flatMap(([name, field]) => {
          if (
            INTERNAL.has(name) ||
            name.startsWith('_') ||
            host.isHidden(model, name)
          )
            return [];
          const typed = recordField(name, field);
          if (!typed) return [];
          return [
            typed.type === 'money' && declared.has(`${name}Currency`)
              ? { ...typed, currency: `${name}Currency` }
              : typed,
          ];
        });
        if (
          !own.some(({ name }) => name === 'createdAt') &&
          !host.isHidden(model, 'createdAt')
        )
          own.push({ name: 'createdAt', type: 'date' });
        const dates = own.filter(({ type }) => type === 'date');
        const date = (
          dates.find(({ name }) => name !== 'createdAt') ?? dates[0]
        )?.name;
        const { twins, fields } = withNames(own);
        const has = (name: string) =>
          fields.some((field) => field.name === name) ? name : undefined;
        return {
          label,
          fields,
          date,
          currency: has('currency'),
          async load({ run, from, to }) {
            const days = dayBounds(from, to);
            const on = date === 'createdAt' ? 'created_at' : date;
            const where = {
              ...(on && days.from ? { [`${on} >=`]: days.from } : {}),
              ...(on && days.before ? { [`${on} <`]: days.before } : {}),
            };
            const rows = (await invokeManifestTool(
              run,
              tool,
              { limit: MAX_RECORD_ROWS + 1, where },
              { db: (run.context.database ?? host.db) as never },
            )) as RecordRow[];
            if (rows.length > MAX_RECORD_ROWS) throw tooManyRecords();
            return named(
              rows.map((row) => ({
                ...row,
                createdAt: row.createdAt ?? row.created_at,
              })),
              twins,
              runLocals(run),
            );
          },
        };
      }),
    );

  const pastSales = async (locals: object): Promise<RecordSource | null> => {
    if (!(await readers?.pastSales(locals, { most: 1, probe: true })))
      return null;
    const { twins, fields } = withNames(
      [
        { name: 'soldOn', type: 'date' },
        { name: 'skuId', type: 'text', id: true },
        { name: 'customerId', type: 'text', id: true },
        { name: 'quantity', type: 'number' },
        { name: 'unit', type: 'text' },
        { name: 'unitPrice', type: 'money' },
        { name: 'amount', type: 'money' },
        { name: 'currency', type: 'text' },
        { name: 'reference', type: 'text' },
      ],
      { skuId: 'product' },
    );
    return {
      label: 'Past sales',
      about:
        'sales history imported from a workbook, one row for each product sold; use it for what sold best or who bought most',
      // An imported sale is a record of what happened; nothing can use its id.
      fields: fields.filter(({ name }) => name !== 'id'),
      seeAlso: 'Sales orders',
      date: 'soldOn',
      currency: 'currency',
      unit: 'unit',
      countBy: 'saleId',
      async load({ run, from, to }) {
        const now = runLocals(run);
        const read = await readers?.pastSales(now, {
          from,
          to,
          most: MAX_RECORD_ROWS,
        });
        if (!read) throw new Error('Past sales are unavailable');
        if (
          read.sales.size > MAX_RECORD_ROWS ||
          read.lines.length > MAX_RECORD_ROWS
        )
          throw tooManyRecords();
        const rows = read.lines.flatMap((line) => {
          const sale = read.sales.get(String(line.saleId));
          return sale
            ? [
                {
                  saleId: sale.id,
                  soldOn: sale.soldOn,
                  currency: sale.currency,
                  reference: sale.reference,
                  customerId: sale.customerId,
                  counterparty: sale.counterparty,
                  description: line.description,
                  skuId: line.skuId,
                  quantity: line.quantity,
                  unit: line.unit,
                  unitPrice: line.unitPriceMinor,
                  amount: line.amountMinor,
                },
              ]
            : [];
        });
        return (await named(rows, twins, now)).map(
          (row): RecordRow => ({
            ...row,
            product: (row as RecordRow).product ?? row.description,
            customer: (row as RecordRow).customer ?? row.counterparty,
          }),
        );
      },
    };
  };

  /** Everything this person can see, each list once under its own name. */
  return async (locals: object): Promise<RecordSource[]> => {
    const sources = [
      ...(await fromLists()),
      ...(await fromScreens(locals)),
      await pastSales(locals),
    ].filter((source) => !!source);
    const seen = new Set<string>();
    return sources.filter(({ label }) => {
      const key = label.toLowerCase();
      return !seen.has(key) && !!seen.add(key);
    });
  };
}
