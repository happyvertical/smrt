import type { DataQueryCondition } from '@happyvertical/smrt-types';
import type { SmrtCollection } from './collection';
import {
  MAX_DATA_QUERY_FILTER_DEPTH,
  MAX_DATA_QUERY_FILTERS,
} from './data-query';
import {
  metadataOperators,
  normalizeMetadataCondition,
} from './metadata-condition';
import type { SmrtObject } from './object';
import {
  MAX_LIST_LIMIT,
  resolveListLimit,
  resolveListOffset,
} from './query-bounds';
import type { DatabaseEngine } from './schema/ddl/types';
import { isSafeIdentifier, quoteIdentifier } from './schema/sql-identifiers';
import { toSafeInteger } from './utils';

type Owner = Pick<SmrtCollection<SmrtObject>, 'db' | 'buildProjectionQuery'>;

/** An owner-approved public column. Omit key for text-backed scalar storage. */
export interface MetadataQueryField {
  column: string;
  key?: string;
  type: 'string' | 'number' | 'boolean';
}

interface MetadataMatch {
  /** Equality restrictions on the owner's public columns. */
  where?: Readonly<Record<string, string | number | boolean>>;
  fields?: Readonly<Record<string, MetadataQueryField>>;
  conditions?: readonly DataQueryCondition[];
  related?: readonly MetadataRelation[];
}

/** Each relation requires one authorized row satisfying all its constraints. */
export interface MetadataRelation extends MetadataMatch {
  collection: Owner;
  localField: string;
  foreignField: string;
}

export interface MetadataQuery extends MetadataMatch {
  /** The caller chooses one scope already authorized by the owner. */
  tenantId: string | null;
  limit?: number;
  offset?: number;
}

export interface MetadataPage {
  ids: string[];
  total: number;
}

function identifier(name: string): string {
  if (typeof name !== 'string' || !isSafeIdentifier(name))
    throw new TypeError('Expected a simple metadata query identifier');
  return quoteIdentifier(name);
}

// A malformed document, null or wrong scalar type cannot establish a match.
// Test the JSON type before extracting so false, 0 and "0" stay distinct.
function scalar(
  engine: DatabaseEngine,
  alias: string,
  field: MetadataQueryField,
): string {
  const { column, key, type } = field;
  const source = `${alias}.${identifier(column)}`;
  if (key === undefined) {
    if (type === 'string') return source;
    if (type === 'boolean')
      return `CASE ${source} WHEN 'true' THEN 1 WHEN 'false' THEN 0 END`;
  } else {
    identifier(key);
  }
  const path = key === undefined ? '$' : `$.${key}`;
  let value: string;
  if (engine === 'postgres') {
    // Owners such as Place and Asset store JSON in text columns.
    const text = `CAST(${source} AS TEXT)`;
    const doc = `(CASE WHEN pg_input_is_valid(${text}, 'jsonb') THEN CAST(${text} AS jsonb) END)`;
    const item = key === undefined ? doc : `(${doc} -> '${key}')`;
    const extracted = `(${item} #>> '{}')`;
    const guard =
      type === 'number'
        ? ` AND pg_input_is_valid(${extracted}, 'double precision')`
        : '';
    value = `CASE WHEN jsonb_typeof(${item}) = '${type}'${guard} THEN ${extracted} END`;
  } else if (engine === 'sqlite') {
    const kinds = {
      number: "'integer','real'",
      boolean: "'true','false'",
      string: "'text'",
    }[type];
    const doc = `CASE WHEN json_valid(${source}) THEN ${source} END`;
    value = `CASE WHEN json_type(${doc}, '${path}') IN (${kinds}) THEN json_extract(${doc}, '${path}') END`;
  } else {
    const kinds = {
      number: "'BIGINT','UBIGINT','DOUBLE'",
      boolean: "'BOOLEAN'",
      string: "'VARCHAR'",
    }[type];
    const doc = `TRY_CAST(${source} AS JSON)`;
    value = `CASE WHEN json_type(${doc}, '${path}') IN (${kinds}) THEN json_extract_string(${doc}, '${path}') END`;
  }
  if (type === 'boolean' && engine !== 'sqlite')
    return `CASE (${value}) WHEN 'true' THEN 1 WHEN 'false' THEN 0 END`;
  if (type !== 'number') return value;
  const number = `CAST((${value}) AS DOUBLE PRECISION)`;
  // A text-backed field must be a single number token. JSON parsers
  // otherwise accept whitespace around a document (including tabs and CR/LF).
  const whitespace =
    engine === 'sqlite'
      ? 'char(32,9,10,13)'
      : 'chr(32)||chr(9)||chr(10)||chr(13)';
  const unpadded =
    key === undefined ? `${source} = trim(${source}, ${whitespace}) AND ` : '';
  return `CASE WHEN ${unpadded}ABS(${number}) <= ${Number.MAX_SAFE_INTEGER} THEN ${number} END`;
}

const operators = { eq: '=', gt: '>', gte: '>=', lt: '<', lte: '<=' } as const;

/** Trusted code owns the graph. Conditions are checked against the field map
 * at their own level, never against columns inferred from caller input. */
export async function executeMetadataQuery(
  root: Owner,
  engine: DatabaseEngine,
  options: MetadataQuery,
  defaultLimit?: number,
  maxLimit?: number,
): Promise<MetadataPage> {
  const { tenantId } = options;
  if (tenantId !== null && (typeof tenantId !== 'string' || !tenantId.trim()))
    throw new TypeError('An explicit metadata tenant scope is required');
  const limit = resolveListLimit(options.limit, {
    defaultValue: defaultLimit,
    maxValue: Math.min(maxLimit ?? MAX_LIST_LIMIT, MAX_LIST_LIMIT),
  });
  const offset = resolveListOffset(options.offset);
  const values: unknown[] = [];
  function bind(value: unknown): string {
    values.push(value);
    return `$${values.length}`;
  }
  let budget = MAX_DATA_QUERY_FILTERS;
  async function source(
    owner: Owner,
    match: MetadataMatch,
    depth: number,
    link?: MetadataRelation,
  ): Promise<string> {
    if (depth > MAX_DATA_QUERY_FILTER_DEPTH || --budget < 0)
      throw new RangeError('Too many metadata query expressions');
    if (owner.db !== root.db)
      throw new TypeError('Metadata projections must share a database handle');
    const { conditions = [], related = [], fields = {}, where = {} } = match;
    if (
      !Array.isArray(conditions) ||
      !Array.isArray(related) ||
      !where ||
      typeof where !== 'object' ||
      Array.isArray(where)
    )
      throw new TypeError('Invalid metadata query');
    budget -= conditions.length + Object.keys(where).length;
    if (budget < 0 || related.length > budget)
      throw new RangeError('Too many metadata query expressions');
    const alias = `m${depth}`;
    const select = new Set(['tenantId', link ? link.foreignField : 'id']);
    for (const edge of related) select.add(edge.localField);
    for (const [key, value] of Object.entries(where)) {
      if (
        typeof value !== 'string' &&
        typeof value !== 'boolean' &&
        !(typeof value === 'number' && Number.isFinite(value))
      )
        throw new TypeError('Expected a metadata scope scalar');
      select.add(key);
    }
    const predicates = conditions.map((condition: DataQueryCondition) => {
      if (!Object.hasOwn(fields, condition.field))
        throw new TypeError('Unknown metadata field');
      const field = fields[condition.field];
      if (!field || !['string', 'number', 'boolean'].includes(field.type))
        throw new TypeError('Unsupported metadata type');
      const test = normalizeMetadataCondition(condition, {
        id: condition.field,
        type: field.type,
        filterOperators: metadataOperators(field.type),
      });
      select.add(field.column);
      return { test, expression: scalar(engine, alias, field) };
    });
    for (const name of select) identifier(name);
    const plan = await owner.buildProjectionQuery({
      select: [...select],
      where: { ...where },
    });
    const sql = plan.sql.replace(
      /\$(\d+)/g,
      (_, n: string) => `$${Number(n) + values.length}`,
    );
    values.push(...plan.values);
    const clauses = [
      tenantId === null
        ? `${alias}."tenantId" IS NULL`
        : `${alias}."tenantId" = ${bind(tenantId)}`,
    ];
    if (link) {
      const local = `m${depth - 1}.${identifier(link.localField)}`;
      clauses.push(`${alias}.${identifier(link.foreignField)} = ${local}`);
    }
    for (const { test, expression } of predicates) {
      if (test.operator === 'isNotNull') {
        clauses.push(`(${expression}) IS NOT NULL`);
        continue;
      }
      if (!Object.hasOwn(operators, test.operator))
        throw new TypeError('Unsupported metadata operator');
      const op = operators[test.operator as keyof typeof operators];
      const value =
        typeof test.value === 'boolean' ? Number(test.value) : test.value;
      clauses.push(`(${expression}) ${op} ${bind(value)}`);
    }
    for (const edge of related) {
      const child = await source(edge.collection, edge, depth + 1, edge);
      clauses.push(`EXISTS (SELECT 1 ${child})`);
    }
    return `FROM (${sql}) ${alias} WHERE ${clauses.join(' AND ')}`;
  }
  const from = await source(root, options, 0);
  // The count drives the left join so an empty page retains the full total.
  const sql = `WITH matched AS (SELECT DISTINCT m0."id" AS id ${from}),
    page AS (SELECT id FROM matched ORDER BY id LIMIT ${limit} OFFSET ${offset})
    SELECT page.id, tally.total FROM (SELECT COUNT(*) AS total FROM matched) tally
    LEFT JOIN page ON TRUE ORDER BY page.id`;
  const { rows } = await root.db.query(sql, ...values);
  return {
    ids: rows.filter((row) => row.id != null).map((row) => String(row.id)),
    total: toSafeInteger(rows[0].total, 'Metadata count'),
  };
}
