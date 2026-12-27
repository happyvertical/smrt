import { createHash } from 'node:crypto';
import type {
  NativeWorkbookPreview,
  WorkbookDecisions,
  WorkbookHistoricalSaleRow,
  WorkbookOpeningRow,
  WorkbookProductLink,
} from './workbook.js';
import {
  ImportedSales,
  normalized,
  type WorkbookRepeatedSale,
} from './workbook-repeats.js';
import {
  productCodes,
  summarizeWorkbookRows,
  withPreviewDigest,
} from './workbook-rows.js';
import {
  leftOutRanges,
  type WorkbookLeftOutReason,
} from './workbook-tables.js';

/** What the app already holds, read when a workbook is checked and imported. */
export interface WorkbookAppRecords {
  products: {
    productId: string;
    skuId: string;
    skuCode: string;
    name: string;
    /** False when the app made the code up. */
    ownCode: boolean;
    /** Units approved for recording stock. */
    units: readonly string[];
  }[];
  /** Codes of products the owner has hidden. No other product can use them. */
  hiddenCodes?: readonly string[];
  locations: { id: string; name: string; active: boolean }[];
  balances: {
    skuId: string;
    locationId: string;
    available: number;
    allocated: number;
  }[];
}

export interface AppliedWorkbookEvidence {
  preview: Pick<NativeWorkbookPreview, 'opening' | 'sales'>;
  receipt: { products: readonly { key: string; skuId: string }[] };
  /** Only for an import this person made. */
  filename?: string;
}

/** What earlier imports say about the products and sales in the app. */
export class WorkbookEvidence {
  readonly sales = new ImportedSales();
  readonly codes = new Map<string, Set<string>>();
  readonly stockUnits = new Map<string, Set<string>>();
  readonly saleUnits = new Map<string, Set<string>>();

  add({ preview, receipt, filename }: AppliedWorkbookEvidence) {
    const skus = new Map(
      receipt.products.map(({ key, skuId }) => [key, skuId]),
    );
    const note = (
      map: Map<string, Set<string>>,
      key: string,
      value: string,
    ) => {
      const set = map.get(key);
      if (set) set.add(value);
      else map.set(key, new Set([value]));
    };
    for (const [rows, units] of [
      [preview.opening, this.stockUnits],
      [preview.sales, this.saleUnits],
    ] as const)
      for (const row of rows) {
        const skuId = skus.get(row.productKey);
        if (!skuId) continue;
        note(units, skuId, normalized(row.unit));
        for (const code of productCodes({
          productKey: row.sourceProductKey ?? row.productKey,
          sku: row.sku,
        }))
          note(this.codes, normalized(code), skuId);
      }
    this.sales.add(preview, (key) => skus.get(key), filename);
  }
}

export interface WorkbookProductOption {
  value: string;
  product: string;
  code?: string;
  unit?: string;
  /** Units in stock now, over every location. */
  stock?: number;
  /** Shown for comparison only: its stock is counted in another unit. */
  otherUnit?: true;
}

/** Rows the app cannot place by itself. */
export interface WorkbookProductQuestion {
  id: string;
  role: 'stock' | 'sales';
  reason: 'several' | 'unit' | 'name' | 'code';
  product: string;
  code?: string;
  unit: string;
  rows: number[];
  rowCount: number;
  options: WorkbookProductOption[];
  answer?: string;
}

export interface WorkbookLocationQuestion {
  name: string;
  products: string[];
  productCount: number;
  options: { value: string; name: string }[];
  answer?: string;
}

export interface WorkbookQuestions {
  products: WorkbookProductQuestion[];
  locations: WorkbookLocationQuestion[];
  repeats: WorkbookRepeatedSale[];
  /** Names the listed repeats, so an answer about others is not used for them. */
  repeatsFor?: string;
  /** Answers that cannot both be right, in plain words. */
  problems: string[];
}

export interface MatchedWorkbook {
  preview: NativeWorkbookPreview;
  questions: WorkbookQuestions;
  /** Something still needs an answer, so nothing can be imported. */
  pending: boolean;
}

type Role = 'stock' | 'sales';
interface Group {
  id: string;
  role: Role;
  key: string;
  product: string;
  codes: string[];
  unit: string;
  rows: number[];
}
interface Candidate {
  value: string;
  product: string;
  /** Codes the owner knows it by. */
  codes: Set<string>;
  code?: string;
  stockUnits: Set<string>;
  saleUnits: Set<string>;
  unit?: string;
  link?: WorkbookProductLink;
  /** The key its rows share, once a row of this workbook belongs to it. */
  key?: string;
  /** Roles with rows of it that have a code. */
  coded: Set<Role>;
  /** The rows it was made for, when the workbook adds it. */
  from?: Group;
}
/** What the rows look like without an answer: at most one product fits. */
interface Suggestion {
  match?: Candidate;
  reason: WorkbookProductQuestion['reason'];
  options: readonly Candidate[];
}

const list = <T>(map: ReadonlyMap<string, T[]>, key: string) =>
  map.get(key) ?? [];
function push<T>(map: Map<string, T[]>, key: string, value: T) {
  const values = map.get(key);
  if (values) values.push(value);
  else map.set(key, [value]);
}

/**
 * Compare a workbook's rows with each other and with what the app holds.
 * One clear match is linked. Anything else becomes a question: a product is
 * never copied, a sale never repeated and stock never added twice in silence.
 */
export function matchWorkbook(
  source: NativeWorkbookPreview,
  records: WorkbookAppRecords,
  evidence: WorkbookEvidence,
  decisions: WorkbookDecisions = {},
): MatchedWorkbook {
  const used: Required<Pick<WorkbookDecisions, 'products' | 'locations'>> &
    Pick<WorkbookDecisions, 'repeats'> = { products: {}, locations: {} };
  const problems: string[] = [];

  // Products ---------------------------------------------------------------
  const byCode = new Map<string, Candidate[]>();
  const byName = new Map<string, Candidate[]>();
  const byValue = new Map<string, Candidate>();
  const onHand = new Map<string, number>();
  for (const { skuId, available, allocated } of records.balances)
    onHand.set(skuId, (onHand.get(skuId) ?? 0) + available + allocated);
  const aliases = new Map<string, string[]>();
  for (const [code, skuIds] of evidence.codes)
    for (const skuId of skuIds) push(aliases, skuId, code);
  function offer(candidate: Candidate) {
    byValue.set(candidate.value, candidate);
    push(byName, normalized(candidate.product), candidate);
    for (const code of candidate.codes) push(byCode, code, candidate);
  }
  for (const item of records.products) {
    const approved = item.units.map(normalized);
    offer({
      value: `sku:${item.skuId}`,
      product: item.name,
      codes: new Set([normalized(item.skuCode), ...list(aliases, item.skuId)]),
      ...(item.ownCode ? { code: item.skuCode } : {}),
      stockUnits: new Set([
        ...approved,
        ...(evidence.stockUnits.get(item.skuId) ?? []),
      ]),
      saleUnits: new Set(evidence.saleUnits.get(item.skuId)),
      ...(item.units[0] ? { unit: item.units[0] } : {}),
      link: {
        productId: item.productId,
        skuId: item.skuId,
        skuCode: item.skuCode,
        product: item.name,
      },
      coded: new Set(),
    });
  }
  const ownCodes = (candidate: Candidate) =>
    !!candidate.code ||
    (candidate.link
      ? list(aliases, candidate.link.skuId).length > 0
      : candidate.codes.size > 0);

  const groups = new Map<string, Group>();
  for (const [role, rows] of [
    ['stock', source.opening],
    ['sales', source.sales],
  ] as const)
    for (const row of rows) {
      const id = `${role}:${row.productKey}`;
      const group = groups.get(id);
      if (group) group.rows.push(row.row);
      else
        groups.set(id, {
          id,
          role,
          key: row.productKey,
          product: row.product,
          codes: productCodes(row),
          unit: row.unit,
          rows: [row.row],
        });
    }

  const placed = new Map<string, Candidate | null>();
  const keys = new Set<string>();
  const questions: WorkbookProductQuestion[] = [];
  const unitFits = (candidate: Candidate, { role, unit }: Group) => {
    const known =
      role === 'sales' || !candidate.stockUnits.size
        ? [...candidate.stockUnits, ...candidate.saleUnits]
        : [...candidate.stockUnits];
    return !known.length || known.includes(normalized(unit));
  };
  function place(group: Group, candidate: Candidate) {
    if (!candidate.key) {
      let key = group.key;
      for (let n = 2; keys.has(key); n++) key = `${group.key}#${n}`;
      keys.add(key);
      candidate.key = key;
    }
    (group.role === 'stock' ? candidate.stockUnits : candidate.saleUnits).add(
      normalized(group.unit),
    );
    if (group.role === 'stock' || !candidate.unit)
      candidate.unit ??= group.unit;
    if (group.codes.length) candidate.coded.add(group.role);
    // Later rows with this code mean the same product, whatever they call it.
    for (const code of group.codes.map(normalized))
      if (!candidate.codes.has(code)) {
        candidate.codes.add(code);
        push(byCode, code, candidate);
      }
    placed.set(group.id, candidate);
  }
  function create(group: Group) {
    const candidate: Candidate = {
      value: `row:${group.id}`,
      product: group.product,
      codes: new Set(group.codes.map(normalized)),
      ...(group.codes[0] ? { code: group.codes[0] } : {}),
      stockUnits: new Set(),
      saleUnits: new Set(),
      coded: new Set(),
      from: group,
    };
    place(group, candidate);
    offer(candidate);
  }
  /** The one new product made for rows with this code, name and unit. */
  function sameNew(group: Group) {
    const made = new Set(
      group.codes
        .map(normalized)
        .flatMap((code) =>
          list(byCode, code).filter(
            ({ from }) =>
              from?.codes.some((own) => normalized(own) === code) &&
              normalized(from.product) === normalized(group.product),
          ),
        ),
    );
    const [only] = made;
    return made.size === 1 &&
      normalized(only.from?.unit ?? '') === normalized(group.unit)
      ? only
      : undefined;
  }
  /**
   * The only place that decides which product rows belong to. The owner's answer
   * comes first: it is used, or the question is shown again. A suggestion counts
   * only for rows without an answer.
   */
  function decide(group: Group, { match, reason, options }: Suggestion) {
    const own = decisions.products?.[group.id];
    const fits = match && unitFits(match, group) ? match : undefined;
    if (own === undefined && fits) return place(group, fits);
    if (own === undefined && !match && !options.length) return create(group);

    // Stock counted in one unit cannot be added to stock in another.
    const otherUnit = ({ stockUnits }: Candidate) =>
      group.role === 'stock' &&
      stockUnits.size > 0 &&
      !stockUnits.has(normalized(group.unit));
    // The product chosen before stays a choice, whatever other answers changed.
    const earlier = own === undefined ? undefined : byValue.get(own);
    const offered = [
      ...new Set([
        ...(match && !fits ? [match] : options.slice(0, 50)),
        ...(earlier ? [earlier] : []),
      ]),
    ];
    const given = own ?? decisions.products?.['*'];
    const chosen = offered.find(
      (option) => option.value === given && !otherUnit(option),
    );
    const answer =
      chosen || given === 'new' || given === 'skip' ? given : undefined;
    const target = chosen ?? (answer === 'new' ? sameNew(group) : undefined);
    // Nothing to ask when the answer is what these rows get without one.
    const expected = fits
      ? target === fits
      : answer === 'new' && !offered.length;
    if (!expected)
      questions.push({
        id: group.id,
        role: group.role,
        reason: match ? (fits ? 'code' : 'unit') : reason,
        product: group.product,
        ...(group.codes[0] ? { code: group.codes[0] } : {}),
        unit: group.unit,
        rows: group.rows.slice(0, 10),
        rowCount: group.rows.length,
        options: offered.map((option) => {
          const { value, product, code, link } = option;
          const unit =
            option.unit ?? [...option.stockUnits, ...option.saleUnits][0];
          return {
            value,
            product,
            ...(code ? { code } : {}),
            ...(unit ? { unit } : {}),
            ...(link ? { stock: onHand.get(link.skuId) ?? 0 } : {}),
            ...(otherUnit(option) ? { otherUnit: true as const } : {}),
          };
        }),
        ...(answer ? { answer } : {}),
      });
    if (!answer) return;
    used.products[group.id] = answer;
    if (answer === 'skip') placed.set(group.id, null);
    else if (target) place(group, target);
    else create(group);
  }
  const unplaced = (role: Role, coded: boolean) =>
    [...groups.values()].filter(
      (group) =>
        group.role === role &&
        group.codes.length > 0 === coded &&
        !placed.has(group.id) &&
        !questions.some(({ id }) => id === group.id),
    );
  /** Products with a code of these rows, if any. `others` can be chosen too. */
  function byItsCode(
    group: Group,
    others: readonly Candidate[],
  ): Suggestion | undefined {
    const found = [
      ...new Set(group.codes.flatMap((code) => list(byCode, normalized(code)))),
    ];
    if (!found.length) return undefined;
    const named = found.filter(
      ({ product }) => normalized(product) === normalized(group.product),
    );
    return {
      ...(named.length === 1 ? { match: named[0] } : {}),
      reason: named.length ? 'several' : 'name',
      options: [...new Set([...found, ...others])],
    };
  }
  for (const role of ['stock', 'sales'] as const) {
    // A code says which product a row means, so codes go first.
    for (const group of unplaced(role, true)) {
      const known = byItsCode(group, list(byName, normalized(group.product)));
      if (known) decide(group, known);
    }
    const newCodes = unplaced(role, true);
    const claims = new Map<string, number>();
    for (const { product } of newCodes)
      claims.set(
        normalized(product),
        (claims.get(normalized(product)) ?? 0) + 1,
      );
    // Another code in the same column is another product, whatever its name.
    // Read before the loop, so one answer does not take the next question away.
    const named = new Map(
      newCodes.map(({ id, product }) => [
        id,
        list(byName, normalized(product)).filter(
          (candidate) => !candidate.coded.has(role),
        ),
      ]),
    );
    for (const group of newCodes) {
      const options = list(named, group.id);
      const only =
        options.length === 1 &&
        !ownCodes(options[0]) &&
        claims.get(normalized(group.product)) === 1;
      decide(
        group,
        // The same code written in another way, on a row above.
        byItsCode(group, options) ?? {
          ...(only ? { match: options[0] } : {}),
          reason: options.length > 1 ? 'several' : 'code',
          options,
        },
      );
    }
    for (const group of unplaced(role, false)) {
      const options = list(byName, normalized(group.product));
      decide(group, {
        ...(options.length === 1 ? { match: options[0] } : {}),
        reason: 'several',
        options,
      });
    }
  }

  const reasons = new Map<
    string,
    { row: number; reason: WorkbookLeftOutReason }[]
  >();
  const leave = (sheet: string, row: number, reason: WorkbookLeftOutReason) =>
    push(reasons, sheet, { row, reason });
  const links: Record<string, WorkbookProductLink> = {};
  function placeRow<Row extends WorkbookOpeningRow | WorkbookHistoricalSaleRow>(
    role: Role,
    row: Row,
    sheet: string,
  ): Row[] {
    const candidate = placed.get(`${role}:${row.productKey}`);
    if (candidate === null) {
      leave(sheet, row.row, 'skipped_product');
      return [];
    }
    if (!candidate?.key) return [row];
    if (candidate.link) links[candidate.key] = candidate.link;
    if (candidate.key === row.productKey) return [row];
    return [
      {
        ...row,
        productKey: candidate.key,
        sourceProductKey: row.productKey,
      },
    ];
  }

  // Stock counts and their locations ----------------------------------------
  const stockSheet = source.mapping.stock?.sheet ?? '';
  let opening = source.opening.flatMap((row) =>
    placeRow('stock', row, stockSheet),
  );
  const active = records.locations.filter(({ active }) => active);
  const byLocation = new Map<string, { id: string; name: string }[]>();
  for (const location of active)
    push(byLocation, normalized(location.name), location);
  const places = new Map<string, { name: string; id?: string }>();
  const locations: WorkbookLocationQuestion[] = [];
  const balancesOf = new Map<string, WorkbookAppRecords['balances']>();
  for (const balance of records.balances)
    push(balancesOf, balance.skuId, balance);
  const activeNames = new Map(active.map(({ id, name }) => [id, name]));
  // One place can be written in several ways. It has one question and one answer.
  const spellings = new Map<string, string[]>();
  for (const name of new Set(opening.map(({ location }) => location)))
    push(spellings, normalized(name), name);
  for (const [key, names] of spellings) {
    const [name] = names;
    const known = list(byLocation, key);
    const match =
      known.find((entry) => entry.name === name) ??
      (known.length === 1 ? known[0] : undefined);
    // A place the app does not know, for products that have stock elsewhere:
    // either new stock, or a new name for the same shelf.
    const here = opening.filter((row) => normalized(row.location) === key);
    const products = new Set<string>();
    const held = new Set<string>();
    if (!match)
      for (const row of here) {
        const link = links[row.productKey];
        for (const balance of (link && balancesOf.get(link.skuId)) || [])
          if (
            balance.available + balance.allocated &&
            activeNames.has(balance.locationId)
          ) {
            products.add(row.product);
            held.add(balance.locationId);
          }
      }
    // As for products: an answer is used, or its question is shown again.
    // The answer can be for a spelling whose rows are left out now.
    const given = new Set(
      Object.entries(decisions.locations ?? {}).flatMap(([entry, value]) =>
        normalized(entry) === key ? [value] : [],
      ),
    );
    // Two different answers for one place are no answer.
    const own = given.size === 1 ? [...given][0] : undefined;
    const chosen = active.find(({ id }) => own === `location:${id}`);
    // A second place with the name of a place in the app cannot be added.
    const answer = chosen || (own === 'new' && !match) ? own : undefined;
    const expected = match ?? (held.size ? undefined : 'new');
    const settled =
      expected !== undefined &&
      (!given.size || own === (match ? `location:${match.id}` : 'new'));
    if (answer) used.locations[name] = answer;
    if (!settled) {
      const named = products.size
        ? products
        : new Set(here.map(({ product }) => product));
      const ids = new Set([
        ...(match ? [match.id] : []),
        ...held,
        ...active.flatMap(({ id }) =>
          given.has(`location:${id}`) ? [id] : [],
        ),
      ]);
      locations.push({
        name,
        products: [...named].slice(0, 5),
        productCount: named.size,
        options: [...ids].map((id) => ({
          value: `location:${id}`,
          name: activeNames.get(id) ?? '',
        })),
        ...(answer ? { answer } : {}),
      });
    }
    places.set(key, chosen ?? match ?? { name });
  }
  const counted = new Map<string, number>();
  opening = opening.map((row) => {
    const place = places.get(normalized(row.location));
    const located =
      place && place.name !== row.location
        ? { ...row, location: place.name }
        : row;
    const at = JSON.stringify([row.productKey, normalized(located.location)]);
    const twice = counted.get(at);
    if (
      twice !== undefined &&
      placed.get(`stock:${row.sourceProductKey ?? row.productKey}`)
    )
      problems.push(
        `Rows ${twice} and ${row.row} of ${stockSheet} both count ${row.product} at ${located.location}. Leave one of them out, or say that they are different products or places.`,
      );
    counted.set(at, row.row);
    const link = links[row.productKey];
    const balance =
      link &&
      place?.id &&
      balancesOf
        .get(link.skuId)
        ?.find(({ locationId }) => locationId === place.id);
    if (!balance) return located;
    if (row.quantity < balance.allocated)
      problems.push(
        `Row ${row.row} of ${stockSheet} counts ${row.quantity} of ${row.product}, but ${balance.allocated} are held for orders. Check the count, or finish those orders first.`,
      );
    return {
      ...located,
      onHand: Number((balance.available + balance.allocated).toFixed(12)),
    };
  });

  // Past sales ---------------------------------------------------------------
  const salesSheet = source.mapping.sales?.sheet ?? '';
  let sales = source.sales.flatMap((row) => placeRow('sales', row, salesSheet));
  const repeats = evidence.sales.repeats(sales, (key) => links[key]?.skuId);
  const repeatsFor = createHash('sha256')
    .update(JSON.stringify(repeats.map(({ row }) => row)))
    .digest('hex');
  // Another answer can uncover more repeats. Those were never asked about.
  const aboutThese = (decisions.repeatsFor ?? repeatsFor) === repeatsFor;
  if (repeats.length && decisions.repeats !== undefined && aboutThese) {
    const flagged = new Set(repeats.map(({ row }) => row));
    const adding =
      decisions.repeats === 'all'
        ? flagged
        : new Set(decisions.repeats.filter((row) => flagged.has(row)));
    used.repeats =
      decisions.repeats === 'all' ? 'all' : [...adding].sort((a, b) => a - b);
    sales = sales.filter(({ row }) => {
      if (!flagged.has(row) || adding.has(row)) return true;
      leave(salesSheet, row, 'already_imported');
      return false;
    });
  }

  // Only products that still have a row are added or linked.
  const remaining = new Set(
    [...opening, ...sales].map(({ productKey }) => productKey),
  );
  for (const key of Object.keys(links))
    if (!remaining.has(key)) delete links[key];
  const leftOut = [
    ...(source.leftOut ?? []),
    ...[...reasons].flatMap(([sheet, rows]) => leftOutRanges(sheet, rows)),
  ];
  const sorted = (entries: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  const answers: WorkbookDecisions = {
    ...(Object.keys(used.products).length && {
      products: sorted(used.products),
    }),
    ...(Object.keys(used.locations).length && {
      locations: sorted(used.locations),
    }),
    ...(used.repeats !== undefined && { repeats: used.repeats }),
  };
  const { previewDigest: _digest, leftOut: _leftOut, ...facts } = source;
  const preview = withPreviewDigest({
    ...facts,
    opening,
    sales,
    summary: summarizeWorkbookRows(opening, sales),
    ...(leftOut.length ? { leftOut } : {}),
    ...(Object.keys(links).length ? { links } : {}),
    ...(Object.keys(answers).length ? { decisions: answers } : {}),
  });
  return {
    preview,
    questions: {
      products: questions,
      locations,
      repeats,
      ...(repeats.length ? { repeatsFor } : {}),
      problems,
    },
    pending:
      problems.length > 0 ||
      questions.some(({ answer }) => !answer) ||
      locations.some(({ answer }) => !answer) ||
      (repeats.length > 0 && used.repeats === undefined),
  };
}

/** Names of products by normalized code, for a sales sheet that only has codes. */
export function namesByCode(
  records: WorkbookAppRecords,
  evidence: WorkbookEvidence,
): Map<string, string> {
  const names = new Map<string, Set<string>>();
  const byId = new Map(records.products.map((item) => [item.skuId, item.name]));
  const add = (value: string, name: string) => {
    const code = normalized(value);
    const set = names.get(code);
    if (set) set.add(name);
    else names.set(code, new Set([name]));
  };
  for (const { skuCode, name } of records.products) add(skuCode, name);
  for (const [code, skuIds] of evidence.codes)
    for (const skuId of skuIds) {
      const name = byId.get(skuId);
      if (name) add(code, name);
    }
  return new Map(
    [...names].flatMap(([code, [name, other]]) =>
      other ? [] : [[code, name]],
    ),
  );
}
