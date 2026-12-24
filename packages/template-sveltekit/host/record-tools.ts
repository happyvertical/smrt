import type { PrincipalRun, PrincipalTool } from '@happyvertical/smrt-agents';
import {
  OperationError,
  type OperationSchema,
  validateOperationInput,
} from '@happyvertical/smrt-core/operation-surface';
import { ISO_4217_MINOR_UNITS } from '@happyvertical/smrt-ui/currency';

/**
 * Two lookups over everything a person can already see: find records, and
 * total them. The app does the arithmetic, so a model only repeats figures.
 *
 * A source hands over rows its own permission checks allowed; nothing here
 * widens them, and nothing here writes.
 */

export type RecordFieldType = 'text' | 'number' | 'money' | 'date' | 'boolean';
export interface RecordField {
  name: string;
  /** `money` is held in minor units; amounts are shown in whole currency. */
  type: RecordFieldType;
  /** Shown when finding, so a change can use it, but never reported on. */
  id?: boolean;
  /** The field holding this amount's currency, when it has its own. */
  currency?: string;
}
export type RecordRow = Record<string, unknown>;
export interface RecordSource {
  /** What the owner calls it, such as "Sales orders". */
  label: string;
  /** What one row is, when the label does not say. */
  about?: string;
  fields: readonly RecordField[];
  /** Another list that may hold the answer when this one does not. */
  seeAlso?: string;
  /** The date `from`, `to` and `period` use. */
  date?: string;
  /** Amounts in different currencies, or quantities in different units, are never added up. */
  currency?: string;
  unit?: string;
  /** Rows sharing this value count once. */
  countBy?: string;
  load(input: {
    run: PrincipalRun;
    from?: string;
    to?: string;
  }): Promise<readonly RecordRow[]>;
}

/** Most rows one report reads. Past it the owner is told, never given a part. */
export const MAX_RECORD_ROWS = 250_000;
export const tooManyRecords = () =>
  new OperationError(
    'invalid',
    'There are too many records to read at once. Give a shorter period with from and to.',
  );
export const RECORDS_FIND = 'records.find';
export const RECORDS_REPORT = 'records.report';
export const isRecordTool = (slug: string) =>
  slug === RECORDS_FIND || slug === RECORDS_REPORT;

const PERIODS = ['day', 'week', 'month', 'quarter', 'year'] as const;
type Period = (typeof PERIODS)[number];
const MEASURES = ['sum', 'average', 'min', 'max', 'count'] as const;
type Measure = (typeof MEASURES)[number];
const OPERATORS = [
  'is',
  'is_not',
  'contains',
  'more_than',
  'less_than',
  'at_least',
  'at_most',
  'empty',
  'not_empty',
] as const;
type Operator = (typeof OPERATORS)[number];
const MAX_GROUPS = 3;
const MAX_CHOICES = 12;

const invalid = (message: string) => new OperationError('invalid', message);
const plain = (value: string) =>
  value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const blank = (value: unknown) =>
  value === null || value === undefined || value === '';
const two = (value: number) => String(value).padStart(2, '0');

/** A moment as this computer's calendar shows it; a plain date as it is. */
export function localMoment(value: unknown): string | null {
  // Midnight UTC is how the app stores a day without a time.
  const only = /^(\d{4}-\d{2}-\d{2})(?:T00:00:00(?:\.0+)?Z)?$/.exec(
    value instanceof Date && !Number.isNaN(value.getTime())
      ? value.toISOString()
      : String(value ?? ''),
  );
  if (only) return only[1];
  const at = value instanceof Date ? value : new Date(String(value ?? ''));
  if (blank(value) || Number.isNaN(at.getTime())) return null;
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
}

/**
 * The stored moments that can fall on these days: from the first midnight,
 * here or in UTC, up to the last one. `localMoment` settles the exact edge.
 */
export function dayBounds(from?: string, to?: string) {
  const midnights = (day: string, after: number) => {
    const [year, month, date] = day.split('-').map(Number);
    return [
      new Date(year, month - 1, date + after).getTime(),
      Date.UTC(year, month - 1, date + after),
    ];
  };
  const text = (at: number) => new Date(at).toISOString();
  return {
    ...(from ? { from: text(Math.min(...midnights(from, 0))) } : {}),
    ...(to ? { before: text(Math.max(...midnights(to, 1))) } : {}),
  };
}

const numeric = (value: unknown): number | null => {
  if (blank(value) || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};
const DECIMAL = /^(-?)(\d*)\.?(\d*)(?:e([+-]?\d+))?$/i;
/** Whole digits, and how many of them follow the point. */
function decimal(value: unknown): { digits: bigint; places: number } | null {
  const [, sign, whole, part, power] = DECIMAL.exec(String(value).trim()) ?? [];
  if (whole === undefined || !(whole || part)) return null;
  const places = part.length - Number(power ?? 0);
  // Nothing anyone counts needs more; it only guards the arithmetic.
  if (Math.abs(places) > 60) return null;
  const digits =
    BigInt(whole + part) *
    10n ** BigInt(Math.max(0, -places)) *
    (sign ? -1n : 1n);
  return { digits, places: Math.max(0, places) };
}
/** An exact sum: 0.1 + 0.2 is 0.3, and nothing small is rounded away. */
export function addExactly(values: readonly unknown[]): number | string {
  const parts = values.flatMap((value) => decimal(value) ?? []);
  const places = parts.reduce((most, part) => Math.max(most, part.places), 0);
  const total = parts.reduce(
    (sum, part) => sum + part.digits * 10n ** BigInt(places - part.places),
    0n,
  );
  const near = Number(`${total}e-${places}`);
  const back = decimal(near);
  if (
    back &&
    back.digits * 10n ** BigInt(Math.max(0, places - back.places)) ===
      total * 10n ** BigInt(Math.max(0, back.places - places))
  )
    return near;
  // More digits than a number holds are kept as text.
  const digits = String(total < 0n ? -total : total).padStart(places + 1, '0');
  const split = digits.length - places;
  return `${total < 0n ? '-' : ''}${digits.slice(0, split)}${places ? `.${digits.slice(split)}` : ''}`.replace(
    /(\.\d*?)0+$/,
    '$1',
  );
}
/** Without an exponent: 0.0000004, never 4e-7. */
const written = (value: number | string) => {
  if (typeof value === 'string') return value;
  const part = decimal(value);
  return part && /e/i.test(String(value))
    ? value.toFixed(part.places)
    : String(value);
};

/**
 * Decimal places a currency is stored with, 2 for an unlisted one. Not Intl's:
 * that is how many are usually shown, 0 for forints stored in hundredths.
 */
export function currencyDigits(currency: unknown): number {
  return ISO_4217_MINOR_UNITS.get(String(currency).toUpperCase()) ?? 2;
}
/** Minor units as people write them: 650 is "6.50 CAD". */
export function moneyText(minor: number, currency?: unknown): string {
  const digits = currencyDigits(currency);
  const amount = (minor / 10 ** digits).toFixed(digits);
  return blank(currency) ? amount : `${amount} ${String(currency)}`;
}

const currencyOf = (source: RecordSource, field?: RecordField) =>
  field?.currency ?? source.currency;

function periodOf(date: string, period: Period): string {
  const [year, month] = date.split('-');
  if (period === 'year') return year;
  if (period === 'quarter') return `${year} Q${Math.ceil(Number(month) / 3)}`;
  if (period === 'month') return `${year}-${month}`;
  if (period === 'day') return date.slice(0, 10);
  const day = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return `week of ${day.toISOString().slice(0, 10)}`;
}

function shown(field: RecordField, row: RecordRow, source: RecordSource) {
  const value = row[field.name];
  if (blank(value)) return undefined;
  if (field.type === 'date') return localMoment(value) ?? undefined;
  if (field.type === 'boolean')
    return value === true || value === 1 || value === 'true';
  const number = numeric(value);
  if (field.type === 'money')
    return number === null
      ? undefined
      : moneyText(number, row[currencyOf(source, field) ?? '']);
  return field.type === 'number' ? (number ?? undefined) : value;
}

type Filter = { field: string; op?: Operator; value?: unknown };

function fieldNamed(source: RecordSource, name: string, ids = false) {
  const usable = source.fields.filter((field) => ids || !field.id);
  const field =
    usable.find((entry) => entry.name === name) ??
    usable.find((entry) => plain(entry.name) === plain(name));
  if (!field)
    throw invalid(
      `${source.label} has no field "${name}". Its fields are ${usable.map((entry) => entry.name).join(', ')}.`,
    );
  return field;
}

/** Rows that pass, or the values to choose from when a name matched nothing. */
function filtered(
  source: RecordSource,
  rows: readonly RecordRow[],
  filters: readonly Filter[],
): { rows: RecordRow[]; choices?: Record<string, unknown[]>; note?: string } {
  let left = [...rows];
  const notes: string[] = [];
  for (const { field: name, op = 'is', value } of filters) {
    const field = fieldNamed(source, name, true);
    const before = left;
    const read = (row: RecordRow) => row[field.name];
    if (op === 'empty' || op === 'not_empty') {
      left = left.filter((row) => blank(read(row)) === (op === 'empty'));
      continue;
    }
    if (blank(value))
      throw invalid(`Give a value to compare ${field.name} with.`);
    if (field.type === 'text' || field.type === 'boolean') {
      const wanted = plain(String(value));
      const text = (row: RecordRow) => plain(String(read(row) ?? ''));
      if (!['is', 'is_not', 'contains'].includes(op))
        throw invalid(`${field.name} is text: use is, is_not or contains.`);
      const exact = left.filter((row) => text(row) === wanted);
      if (op === 'is_not') left = left.filter((row) => text(row) !== wanted);
      else if (op === 'is' && (exact.length || field.id)) left = exact;
      else {
        left = wanted ? left.filter((row) => text(row).includes(wanted)) : [];
        const matched = [...new Set(left.map((row) => String(read(row))))];
        // "Eggs" may mean one of several products; say which were included.
        if (op === 'is' && matched.length)
          notes.push(
            `No ${field.name} is exactly "${String(value)}"; included ${matched.slice(0, MAX_CHOICES).join(', ')}${matched.length > MAX_CHOICES ? ' and more' : ''}.`,
          );
      }
    } else if (op === 'contains') {
      throw invalid(`contains works on text, and ${field.name} is not text.`);
    } else {
      const digits = field.type === 'money' ? currencyDigits : undefined;
      const target =
        field.type === 'date' ? String(value).slice(0, 10) : numeric(value);
      if (
        target === null ||
        (field.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(target)))
      )
        throw invalid(
          `Compare ${field.name} with ${field.type === 'date' ? 'a date such as 2026-01-31' : 'a number'}.`,
        );
      left = left.filter((row) => {
        const actual =
          field.type === 'date'
            ? localMoment(read(row))?.slice(0, 10)
            : numeric(read(row));
        if (actual === null || actual === undefined) return false;
        const against = digits
          ? Math.round(
              Number(target) *
                10 ** digits(row[currencyOf(source, field) ?? '']),
            )
          : target;
        if (op === 'is') return actual === against;
        if (op === 'is_not') return actual !== against;
        if (op === 'more_than') return actual > against;
        if (op === 'less_than') return actual < against;
        return op === 'at_least' ? actual >= against : actual <= against;
      });
    }
    if (!left.length && before.length && field.type === 'text' && !field.id)
      return {
        rows: [],
        choices: {
          [field.name]: [
            ...new Set(before.map(read).filter((entry) => !blank(entry))),
          ].slice(0, MAX_CHOICES),
        },
      };
  }
  return { rows: left, ...(notes.length ? { note: notes.join(' ') } : {}) };
}

const day = { type: 'string', minLength: 10, maxLength: 10 };
const isDay = (value: unknown) =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);
const amount = {
  type: 'number',
  description: 'Most rows to return, up to 200.',
};
const rowsWanted = (value: unknown, usual: number) =>
  Math.min(200, Math.max(1, Math.trunc(Number(value ?? usual)) || usual));
const filterSchema: OperationSchema = {
  type: 'array',
  maxItems: 8,
  items: {
    type: 'object',
    properties: {
      field: { type: 'string', minLength: 1, maxLength: 100 },
      op: { type: 'string', enum: [...OPERATORS] },
      value: { type: ['string', 'number', 'boolean'] },
    },
    required: ['field'],
    additionalProperties: false,
  },
};

function catalogue(sources: readonly RecordSource[]) {
  return sources
    .map(
      ({ label, about, fields, date }) =>
        `${label}${about ? ` (${about})` : ''}${date ? `, dated by ${date}` : ''}: ${fields
          .filter(({ id }) => !id)
          .map(({ name, type }) =>
            type === 'text' ? name : `${name} [${type}]`,
          )
          .join(', ')}`,
    )
    .join('\n');
}

/** The lookups for one person, or none when they can see no records. */
export function createRecordTools(
  sources: readonly RecordSource[],
): PrincipalTool[] {
  if (!sources.length) return [];
  const labels = sources.map(({ label }) => label);
  const dates = {
    from: { ...day, description: 'First day to include, as YYYY-MM-DD.' },
    to: { ...day, description: 'Last day to include, as YYYY-MM-DD.' },
  };
  /** A name asked for in the wrong list is found in the right one. */
  const otherLists = async (
    source: RecordSource,
    args: Record<string, unknown>,
    run: Parameters<RecordSource['load']>[0]['run'],
  ) => {
    const wanted = [
      args.search,
      ...((args.filters ?? []) as Filter[])
        .filter(({ op = 'is' }) => op === 'is' || op === 'contains')
        .map(({ value }) => value),
    ]
      .filter((value) => typeof value === 'string')
      .map(plain)
      .filter((value) => value.length > 2);
    if (!wanted.length) return '';
    const holding: string[] = [];
    for (const other of sources) {
      if (other === source) continue;
      // A hint only: a list that cannot be read now does not fail the lookup.
      const rows = await other.load({ run }).catch(() => []);
      const named = other.fields.filter(
        ({ type, id }) => type === 'text' && !id,
      );
      if (
        rows.some((row) =>
          named.some(({ name }) => {
            const text = plain(String(row[name] ?? ''));
            return wanted.some((value) => text.includes(value));
          }),
        )
      )
        holding.push(other.label);
    }
    return holding.length
      ? `Not in ${source.label}, but found in ${holding.join(', ')}: look there before you answer.`
      : '';
  };
  const define = (
    slug: string,
    name: string,
    description: string,
    properties: Record<string, unknown>,
    execute: (
      args: Record<string, unknown>,
      source: RecordSource,
      rows: ReturnType<typeof filtered>,
    ) => Record<string, unknown>,
  ): PrincipalTool => {
    const parameters = {
      type: 'object',
      properties: {
        list: { type: 'string', enum: labels },
        filters: filterSchema,
        ...dates,
        ...properties,
      },
      required: ['list'],
      additionalProperties: false,
    };
    return {
      slug,
      aiTool: { type: 'function', function: { name, description, parameters } },
      async execute({ run, args }) {
        run.assertToolAllowed(slug);
        const source = sources.find(
          ({ label }) => plain(label) === plain(String(args.list ?? '')),
        );
        if (!source) throw invalid(`list must be one of ${labels.join(', ')}.`);
        const problem = validateOperationInput(
          parameters as unknown as OperationSchema,
          { ...args, list: source.label },
        );
        if (problem) throw invalid(problem);
        const { from, to } = args as { from?: string; to?: string };
        if ((from || to || args.period) && !source.date)
          throw invalid(`${source.label} has no date to go by.`);
        if ([from, to].some((value) => value !== undefined && !isDay(value)))
          throw invalid('from and to must be dates such as 2026-01-31.');
        if (from && to && from > to)
          throw invalid('from must not be after to.');
        const all = (await source.load({ run, from, to })).filter((row) => {
          if (!from && !to) return true;
          const on = localMoment(row[source.date as string])?.slice(0, 10);
          return !!on && (!from || on >= from) && (!to || on <= to);
        });
        if (all.length > MAX_RECORD_ROWS) throw tooManyRecords();
        const other = labels.includes(source.seeAlso ?? '');
        const kept = filtered(source, all, (args.filters ?? []) as Filter[]);
        const result = execute(args, source, kept);
        const elsewhere =
          slug === RECORDS_FIND && result.found === 0
            ? await otherLists(source, args, run)
            : '';
        return {
          ...result,
          ...(kept.note || other || elsewhere
            ? {
                note: [
                  kept.note,
                  other &&
                    `${all.length ? '' : `${source.label} is empty. `}${source.seeAlso} is a separate list${all.length ? '' : ': look there before you answer'}.`,
                  elsewhere,
                ]
                  .filter(Boolean)
                  .join(' '),
              }
            : {}),
          ...(kept.choices
            ? { nothingMatched: true, choices: kept.choices }
            : {}),
        };
      },
    };
  };

  return [
    define(
      RECORDS_FIND,
      'records_find',
      `Find records in any list and read their details. search looks in every text field. Results include the ids a change needs.\nLists and their fields:\n${catalogue(sources)}`,
      {
        search: { type: 'string', minLength: 1, maxLength: 100 },
        sortBy: { type: 'string', maxLength: 100 },
        order: { type: 'string', enum: ['highest_first', 'lowest_first'] },
        limit: amount,
      },
      (args, source, { rows }) => {
        const wanted =
          typeof args.search === 'string' ? plain(args.search) : '';
        const found = wanted
          ? rows.filter((row) =>
              source.fields.some(
                ({ name, type, id }) =>
                  type === 'text' &&
                  !id &&
                  plain(String(row[name] ?? '')).includes(wanted),
              ),
            )
          : rows;
        const by = args.sortBy
          ? fieldNamed(source, String(args.sortBy))
          : source.fields.find(({ name }) => name === source.date);
        if (by) {
          const key = (row: RecordRow) =>
            by.type === 'number' || by.type === 'money'
              ? numeric(row[by.name])
              : by.type === 'date'
                ? localMoment(row[by.name])
                : String(row[by.name] ?? '').toLowerCase();
          const down =
            args.order === 'highest_first' ||
            (!args.order && by.type !== 'text');
          found.sort((a, b) => {
            const [x, y] = [key(a), key(b)];
            if (x === null || y === null)
              return Number(x === null) - Number(y === null);
            return (x < y ? -1 : x > y ? 1 : 0) * (down ? -1 : 1);
          });
        }
        const limit = rowsWanted(args.limit, 25);
        // A part of a name that fits several records names none of them.
        const named =
          wanted ||
          ((args.filters ?? []) as Filter[]).some(
            ({ op = 'is', value }) =>
              typeof value === 'string' && (op === 'is' || op === 'contains'),
          );
        return {
          list: source.label,
          found: found.length,
          ...(named && found.length > 1
            ? {
                severalMatch:
                  'To change or remove one, first ask the owner which of these they mean.',
              }
            : {}),
          ...(found.length > limit ? { showing: limit } : {}),
          records: found.slice(0, limit).map((row) =>
            Object.fromEntries(
              source.fields.flatMap((field) => {
                const value = shown(field, row, source);
                return value === undefined ? [] : [[field.name, value]];
              }),
            ),
          ),
        };
      },
    ),
    define(
      RECORDS_REPORT,
      'records_report',
      `Total, average, count or compare records, for questions such as how much, how many, best, worst or by month. The app does the sums: repeat its figures exactly. Same lists and fields as records_find.`,
      {
        calculate: {
          type: 'array',
          maxItems: 4,
          description: 'What to work out. count needs no field.',
          items: {
            type: 'object',
            properties: {
              what: { type: 'string', enum: [...MEASURES] },
              field: { type: 'string', maxLength: 100 },
            },
            required: ['what'],
            additionalProperties: false,
          },
        },
        groupBy: {
          type: 'array',
          maxItems: MAX_GROUPS,
          items: { type: 'string', maxLength: 100 },
          description: 'Fields to split by, such as product or customer.',
        },
        period: {
          type: 'string',
          enum: [...PERIODS],
          description: 'Also split by time.',
        },
        order: {
          type: 'string',
          enum: ['highest_first', 'lowest_first'],
          description: 'By the first calculation.',
        },
        limit: amount,
      },
      (args, source, { rows }) => {
        // "month" among the fields means the period, unless a field has the name.
        const isPeriod = (name: string): name is Period =>
          !!source.date &&
          PERIODS.includes(name as Period) &&
          !source.fields.some((field) => plain(field.name) === name);
        const by = (args.groupBy as string[]) ?? [];
        const named = [
          ...new Set(
            by
              .filter((name) => !isPeriod(name))
              .map((name) => fieldNamed(source, name).name),
          ),
        ];
        // "By month" is sometimes asked for as the date field itself.
        const byDate = !!source.date && named.includes(source.date);
        const groups = named.filter((name) => name !== source.date);
        // What each row is worth, for a report that does not say.
        const worth = source.fields.find(
          ({ name, type }) => type === 'money' && /amount$/i.test(name),
        )?.name;
        const value = worth ? [{ what: 'sum' as Measure, field: worth }] : [];
        const unit = source.unit;
        const groupOf = (row: RecordRow) =>
          JSON.stringify(groups.map((name) => row[name] ?? null));
        const unitsIn = (part: readonly RecordRow[]) =>
          unit ? new Set(part.map((row) => row[unit] ?? null)).size : 0;
        // Things each counted in one unit are worth counting too.
        const amount = source.fields.find(
          ({ name, type }) =>
            type === 'number' && (name === 'quantity' || name === 'qty'),
        )?.name;
        const countable =
          !!amount &&
          !!unit &&
          groups.length > 0 &&
          new Set(rows.map((row) => `${groupOf(row)}${row[unit] ?? ''}`))
            .size === new Set(rows.map(groupOf)).size;
        const asked = (args.calculate as {
          what: Measure;
          field?: string;
        }[]) ?? [
          ...value,
          ...(countable ? [{ what: 'sum' as Measure, field: amount }] : []),
          { what: 'count' },
        ];
        const typeOf = (name?: string) =>
          name ? fieldNamed(source, name).type : undefined;
        // Kilograms and dozens cannot be ranked together; what they earned can.
        const unlike =
          !!unit &&
          groups.length > 0 &&
          asked.some(({ field }) => typeOf(field) === 'number') &&
          !asked.some(({ field }) => typeOf(field) === 'money') &&
          unitsIn(rows) > 1;
        // How often each one bought says little without what they spent. Several
        // currencies would split the counts, so then they stay as asked.
        const currency = worth && currencyOf(source, fieldNamed(source, worth));
        const onlyCounted =
          groups.length > 0 &&
          asked.every(({ what }) => what === 'count') &&
          (!currency ||
            new Set(rows.map((row) => row[currency] ?? null)).size <= 1);
        const measures = [
          ...(unlike ? value : []),
          ...asked,
          ...(onlyCounted ? value : []),
        ].map(({ what, field: name }) => {
          if (what === 'count') return { what, name: 'count' as string };
          if (!name) throw invalid(`Say which field to ${what}.`);
          const field = fieldNamed(source, name);
          if (field.type !== 'number' && field.type !== 'money')
            throw invalid(
              `${field.name} is not a number. Numbers here: ${
                source.fields
                  .filter(({ type }) => type === 'number' || type === 'money')
                  .map((entry) => entry.name)
                  .join(', ') || 'none'
              }.`,
            );
          return { what, field, name: `${what} ${field.name}` };
        });
        // Unlike amounts are kept apart, never added together.
        const separators = [
          ...new Set(
            measures.flatMap(({ field }) => {
              const by =
                field?.type === 'money'
                  ? currencyOf(source, field)
                  : field?.type === 'number'
                    ? source.unit
                    : undefined;
              return by && new Set(rows.map((row) => row[by] ?? null)).size > 1
                ? [by]
                : [];
            }),
          ),
        ];
        // Beside an amount, quantities in several units are listed together.
        const beside = measures.some(({ field }) => field?.type === 'money');
        const apart = separators.filter((key) => !beside || key !== unit);
        const split = [...new Set([...groups, ...apart])];
        const days = byDate
          ? rows.flatMap(
              (row) =>
                localMoment(row[source.date as string])?.slice(0, 10) ?? [],
            )
          : [];
        const period =
          (args.period as Period | undefined) ??
          by.find(isPeriod) ??
          (byDate ? (new Set(days).size > 14 ? 'month' : 'day') : undefined);
        const summarize = (
          part: readonly RecordRow[],
          keys: readonly string[],
          time?: Period,
        ) => {
          const buckets = new Map<
            string,
            { row: RecordRow; rows: RecordRow[] }
          >();
          for (const row of part) {
            const label: RecordRow = {};
            if (time) {
              const on = localMoment(row[source.date as string]);
              label[time] = on ? periodOf(on, time) : 'no date';
            }
            for (const key of keys) {
              const field = fieldNamed(source, key);
              label[key] = shown(field, row, source) ?? `no ${key}`;
            }
            const id = JSON.stringify(label);
            const bucket = buckets.get(id) ?? { row: label, rows: [] };
            bucket.rows.push(row);
            buckets.set(id, bucket);
          }
          return [...buckets.values()].map(({ row, rows: members }) => {
            const values = measures.map(({ what, field }) => {
              if (!field)
                return source.countBy
                  ? new Set(members.map((m) => m[source.countBy as string]))
                      .size
                  : members.length;
              const numbers = members.flatMap((m) => {
                const number = numeric(m[field.name]);
                return number === null ? [] : [number];
              });
              if (!numbers.length) return null;
              if (what === 'min')
                return numbers.reduce((a, b) => Math.min(a, b));
              if (what === 'max')
                return numbers.reduce((a, b) => Math.max(a, b));
              const total = addExactly(members.map((m) => m[field.name]));
              return what === 'sum'
                ? total
                : Number((Number(total) / numbers.length).toPrecision(12));
            });
            const sumsByUnit = (name: string) => {
              const units = new Map<unknown, unknown[]>();
              for (const member of members) {
                const key = member[unit as string] ?? '';
                const each = units.get(key);
                if (each) each.push(member[name]);
                else units.set(key, [member[name]]);
              }
              return [...units]
                .map(([key, each]) =>
                  `${written(addExactly(each))} ${String(key)}`.trim(),
                )
                .join(' + ');
            };
            const several = unitsIn(members) > 1;
            const only = unit && members[0]?.[unit];

            return {
              row,
              values,
              written: {
                ...row,
                ...Object.fromEntries(
                  measures.map(({ what, name, field }, index) => {
                    const value = values[index];
                    return [
                      name,
                      value === null
                        ? 'none'
                        : field?.type === 'money'
                          ? moneyText(
                              Number(value),
                              members[0]?.[currencyOf(source, field) ?? ''],
                            )
                          : field && several
                            ? what === 'sum'
                              ? sumsByUnit(field.name)
                              : 'differs by unit'
                            : field && only
                              ? `${written(value)} ${String(only)}`
                              : value,
                    ];
                  }),
                ),
              },
            };
          });
        };
        const lines = summarize(rows, split, period);
        // Time runs in order, unless only the best or worst are wanted.
        const inTime = period && !(args.order && args.limit);
        lines.sort((a, b) => {
          if (inTime) {
            const [x, y] = [String(a.row[period]), String(b.row[period])];
            if (x !== y) return x < y ? -1 : 1;
          }
          const [x, y] = [a.values[0], b.values[0]];
          if (x === null || y === null)
            return Number(x === null) - Number(y === null);
          return args.order === 'lowest_first'
            ? Number(x) - Number(y)
            : Number(y) - Number(x);
        });
        // The whole is what was earned; a sum in every unit says little.
        const totals = () =>
          summarize(rows, apart).map(({ written }) => {
            const kept: RecordRow = { ...written };
            if (beside && unitsIn(rows) > 1)
              for (const { name, field } of measures)
                if (field?.type === 'number') delete kept[name];
            return kept;
          });
        const limit = rowsWanted(args.limit, 50);
        const overall = lines.length > 1 ? totals() : [];
        return {
          list: source.label,
          ...(args.from ? { from: args.from } : {}),
          ...(args.to ? { to: args.to } : {}),
          ...(lines.length ? {} : { nothingMatched: true }),
          rows: lines.slice(0, limit).map(({ written }) => written),
          ...(lines.length > limit
            ? { rowsNotShown: lines.length - limit }
            : {}),
          ...(overall.length ? { overall } : {}),
        };
      },
    ),
  ];
}
