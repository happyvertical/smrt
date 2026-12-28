import type { EngineCatalog } from '@happyvertical/smrt-core/cookbook/engine';
import type {
  inspectNativeWorkbook,
  NativeWorkbookMapping,
} from './workbook.js';

type Inspection = Awaited<ReturnType<typeof inspectNativeWorkbook>>;
type Region = Inspection['sheets'][number]['regions'][number];
type Column = Region['columns'][number];

export interface WorkbookRecipeEvidence {
  recipeId: string;
  sheet: string;
  headerRow: number;
  headers: string[];
  reason: string;
}

export interface WorkbookMappingHint {
  sheet: string;
  headerRow: number;
  role: 'stock' | 'sales' | 'advisory';
  recipeId: string;
  /** One-based workbook column numbers. Advisory fields are conceptual. */
  fields: Record<string, number>;
  availableColumns: { column: number; header: string }[];
  missing: string[];
}

export interface WorkbookAdvice {
  sourceDigest: string;
  recipeIds: string[];
  evidence: WorkbookRecipeEvidence[];
  uncertainties: string[];
  mappingHints: WorkbookMappingHint[];
  mapping?: NativeWorkbookMapping;
}

/** Everything a workbook needs before its rows can be imported. */
const stockRequirements = ['commerce.market-stock', 'inventory.stock'];
const salesRequirements = [...stockRequirements, 'commerce.historical-sales'];

export function importRequirements(
  catalog: EngineCatalog,
  matched: { stock: boolean; sales: boolean },
): string[] {
  const ids = matched.sales
    ? salesRequirements
    : matched.stock
      ? stockRequirements
      : [];
  const available = availableRecipes(catalog);
  return ids.every((id) => available.has(id))
    ? closure([...ids, 'products.simple'], available)
    : [];
}

type Field = {
  aliases: string[];
  /** Headings used only when no column has one of the aliases. */
  otherwise?: string[];
  kind?: 'number' | 'text' | 'date';
};
const field = (aliases: string, kind?: Field['kind']): Field => ({
  aliases: aliases.split('|'),
  kind,
});
const product = field(
  'product|product name|item|item name|description|finished product',
  'text',
);
const productKey = field(
  'product id|item id|item code|product code|code|product key',
);
const sku = field('sku|sku code|stock keeping unit');
const quantity = field(
  'quantity|qty|units|count|sold|quantity sold|qty sold|units sold|stock on hand|on hand|opening count|opening quantity|stock quantity|quantity on hand|balance quantity',
  'number',
);
const unit = field('unit|uom|unit of measure|measurement unit', 'text');
const location = field(
  'location|warehouse|store|stock location|storage location',
  'text',
);
const date = field(
  'date|sale date|order date|transaction date|sold on|invoice date|posting date|entry date',
  'date',
);
const price = field(
  'unit price|price|selling price|sale price|price per unit|price each|each price',
  'number',
);
const amount = field(
  'amount|line total|total|total amount|extended price|invoice total|revenue|sale total|sales total',
  'number',
);
const customer = field(
  'customer|customer name|client|client name|buyer|buyer name',
  'text',
);
const vendor = field('vendor|vendor name|supplier|supplier name', 'text');

interface Rule {
  id: string;
  role?: 'stock' | 'sales';
  names: RegExp;
  fields: Record<string, Field>;
  // Each group must match a distinct column. A strong schema may also qualify
  // without a matching sheet title (e.g. generic "Sheet1").
  groups: string[][];
  strong?: string[][];
  strongHeaders?: string[];
  excludeNames?: RegExp;
  requiredMapping?: string[];
  reason: string;
}

const rules: Rule[] = [
  {
    id: 'inventory.stock',
    role: 'stock',
    names: /\b(stock|inventory|opening count|open count|warehouse)\b/,
    excludeNames: /\b(sales?|orders?|receipts?|purchases?|transactions?)\b/,
    fields: {
      product,
      productKey,
      sku,
      quantity: {
        ...quantity,
        otherwise: [
          'stock',
          'in stock',
          'current stock',
          'stock level',
          'stock qty',
          'stock count',
          'qty on hand',
          'on hand qty',
          'qty in stock',
          'quantity in stock',
          'amount in stock',
          'units in stock',
          'opening stock',
          'inventory',
          'available',
          'counted',
        ],
      },
      unit,
      location,
      effectiveDate: field('effective date|snapshot date|count date', 'date'),
      rowKey: field('stock row id|count id|row id'),
    },
    groups: [['product', 'productKey', 'sku'], ['quantity']],
    strong: [['product', 'productKey', 'sku'], ['quantity'], ['location']],
    strongHeaders: [
      'stock on hand',
      'on hand',
      'opening count',
      'opening quantity',
      'stock quantity',
      'quantity on hand',
      'balance quantity',
    ],
    requiredMapping: ['product', 'quantity', 'unit', 'location'],
    reason: 'Your workbook lists items and how many you have.',
  },
  {
    id: 'commerce.sales',
    role: 'sales',
    names: /\b(sales|sale|orders|receipts|transactions|point of sale)\b/,
    excludeNames: /\b(purchases?|procurement|suppliers?|vendors?)\b/,
    fields: {
      product,
      productKey,
      sku,
      quantity,
      unit,
      date,
      unitPrice: price,
      lineTotal: amount,
      currency: field('currency|currency code', 'text'),
      transaction: field(
        'order|order id|order number|order no|receipt|receipt id|receipt number|sale id|transaction id|transaction number|reference',
      ),
      rowKey: field('line id|line item id|line|row id'),
      counterparty: customer,
      location,
    },
    groups: [
      ['product', 'productKey', 'sku'],
      ['quantity'],
      ['unitPrice', 'lineTotal'],
    ],
    strong: [
      ['product', 'productKey', 'sku'],
      ['quantity'],
      ['unitPrice', 'lineTotal'],
      ['transaction'],
    ],
    requiredMapping: [
      'date',
      'quantity',
      'unit',
      'unitPrice',
      'currency',
      'transaction',
    ],
    reason: 'Your workbook lists what was sold, and for how much.',
  },
  {
    id: 'products.simple',
    names:
      /\b(products|product catalog|catalogue|catalog|menu|items|stock|inventory)\b/,
    fields: { product, productKey, sku, unit, price, quantity },
    groups: [['product'], ['productKey', 'sku', 'price', 'unit']],
    strong: [['product'], ['productKey', 'sku'], ['price', 'unit']],
    reason: 'Your workbook lists products.',
  },
  {
    id: 'products.ingredients',
    names:
      /\b(ingredients|recipes|formula|formulas|baking|batch|batches|bill of materials|bom)\b/,
    fields: {
      product: field(
        'product|finished product|recipe|recipe name|batch|batch name',
        'text',
      ),
      ingredient: field(
        'ingredient|ingredient name|material|raw material|component',
        'text',
      ),
      quantity,
      unit,
    },
    groups: [['ingredient'], ['quantity'], ['product', 'unit']],
    strong: [['ingredient'], ['quantity'], ['product'], ['unit']],
    reason: 'Your workbook lists ingredients and amounts.',
  },
  {
    id: 'events.calendar',
    names:
      /\b(events|calendar|bookings|appointments|classes|schedule|sessions)\b/,
    fields: {
      title: field(
        'event|event name|appointment|class|session|title|booking|name',
        'text',
      ),
      start: field(
        'start|start date|start time|starts at|date|event date|appointment date',
        'date',
      ),
      end: field('end|end date|end time|ends at|duration'),
      location: field('location|venue|room|address', 'text'),
      attendee: field(
        'attendee|participant|client|customer|instructor|organizer',
        'text',
      ),
    },
    groups: [['title'], ['start'], ['end', 'location', 'attendee']],
    strong: [['title'], ['start'], ['end'], ['location', 'attendee']],
    reason: 'Your workbook lists events with dates.',
  },
  {
    id: 'projects.tracker',
    names: /\b(projects|tasks|issues|tickets|work items|jobs|kanban)\b/,
    fields: {
      project: field('project|project name|project id|job|job name|job id'),
      title: field(
        'task|task name|issue|issue title|ticket|title|work item|name',
        'text',
      ),
      status: field('status|state|stage|progress', 'text'),
      assignee: field('assignee|assigned to|owner|responsible', 'text'),
      dueDate: field('due date|deadline|target date|due', 'date'),
      priority: field('priority', 'text'),
    },
    groups: [
      ['title', 'project'],
      ['status'],
      ['assignee', 'dueDate', 'project', 'priority'],
    ],
    strong: [['title'], ['project'], ['status'], ['assignee', 'dueDate']],
    reason: 'Your workbook lists work with a status or a deadline.',
  },
  {
    id: 'ledgers.bookkeeping',
    names:
      /\b(ledger|journals?|accounts|accounting|bookkeeping|trial balance|general ledger)\b/,
    fields: {
      account: field(
        'account|account name|account number|account code|gl account|ledger account',
      ),
      debit: field('debit|debits|debit amount', 'number'),
      credit: field('credit|credits|credit amount', 'number'),
      date,
      amount,
      accountType: field(
        'account type|account category|classification',
        'text',
      ),
    },
    groups: [['account'], ['debit', 'accountType'], ['credit', 'date']],
    strong: [['account'], ['debit'], ['credit']],
    reason: 'Your workbook lists accounts and amounts.',
  },
  {
    id: 'commerce.invoicing',
    names: /\b(invoices?|invoicing|receivables|billing)\b/,
    fields: {
      invoice: field('invoice|invoice id|invoice number|invoice no'),
      customer,
      date,
      amount,
      due: field('due date|payment due', 'date'),
    },
    groups: [['invoice'], ['customer'], ['amount', 'date']],
    strong: [['invoice'], ['customer'], ['amount'], ['date', 'due']],
    reason: 'Your workbook lists invoices.',
  },
  {
    id: 'commerce.customers',
    names: /\b(customers?|clients?|buyers?)\b/,
    fields: {
      customer: field(
        'customer|customer name|client|client name|buyer|name',
        'text',
      ),
      email: field('email|email address', 'text'),
      phone: field('phone|phone number|telephone|mobile', 'text'),
      contact: field('contact|contact name', 'text'),
      id: field('customer id|client id|customer number'),
      address: field('address|billing address', 'text'),
    },
    groups: [['customer'], ['email', 'phone', 'contact', 'id', 'address']],
    reason: 'Your workbook lists customers and how to reach them.',
  },
  {
    id: 'commerce.vendors',
    names: /\b(vendors?|suppliers?)\b/,
    fields: {
      vendor: field('vendor|vendor name|supplier|supplier name|name', 'text'),
      email: field('email|email address', 'text'),
      phone: field('phone|phone number|telephone|mobile', 'text'),
      contact: field('contact|contact name', 'text'),
      id: field('vendor id|supplier id|vendor number'),
      address: field('address|billing address', 'text'),
    },
    groups: [['vendor'], ['email', 'phone', 'contact', 'id', 'address']],
    reason: 'Your workbook lists suppliers and how to reach them.',
  },
  {
    id: 'commerce.purchases',
    names: /\b(purchases?|purchase orders?|supplies|procurement)\b/,
    fields: { vendor, product, productKey, quantity, price, amount, date },
    groups: [
      ['vendor'],
      ['product', 'productKey'],
      ['quantity', 'amount', 'price'],
    ],
    reason: 'Your workbook lists what you buy and from whom.',
  },
  {
    id: 'timesheets.time-entries',
    names: /\b(timesheets?|time entries|time logs|hours)\b/,
    fields: {
      person: field('employee|person|staff|worker|user|team member', 'text'),
      date,
      project: field('project|project id|task|client'),
      hours: field('hours|hours worked|duration|time spent', 'number'),
    },
    groups: [['person'], ['hours'], ['date', 'project']],
    strong: [['person'], ['hours'], ['date'], ['project']],
    reason: 'Your workbook lists hours worked.',
  },
  {
    id: 'expenses.tracking',
    names: /\b(expenses?|reimbursements?|expense claims)\b/,
    fields: {
      purpose: field('expense|description|purpose|merchant|payee', 'text'),
      amount,
      date,
      category: field('category|expense category|expense type', 'text'),
    },
    groups: [['purpose'], ['amount'], ['date', 'category']],
    reason: 'Your workbook lists expenses.',
  },
];

function normalize(value: string) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function matchesKind(column: Column, kind?: Field['kind']) {
  const { number, text, date, boolean, error } = column.typeCounts;
  const total = number + text + date + boolean + error;
  if (!total || error) return false;
  if (!kind) return number + text >= total / 2;
  // Dates may be formatted as text in Excel. The import preview separately
  // validates every actual date. No sample values are read here.
  const matching =
    kind === 'date' ? date + text : kind === 'number' ? number : text;
  return matching >= total * 0.6;
}

function matchFields(region: Region, rule: Rule) {
  const matches = new Map<string, Column>();
  const ambiguous = new Map<string, Column[]>();
  for (const [name, spec] of Object.entries(rule.fields)) {
    const headed = (aliases: string[]) =>
      region.columns.filter(
        (column) =>
          column.header &&
          aliases.includes(normalize(column.header)) &&
          matchesKind(column, spec.kind),
      );
    const exact = headed(spec.aliases);
    const columns =
      exact.length || !spec.otherwise ? exact : headed(spec.otherwise);
    if (columns.length === 1) matches.set(name, columns[0]);
    else if (columns.length > 1) ambiguous.set(name, columns);
  }
  return { matches, ambiguous };
}

function satisfies(
  groups: string[][],
  matched: Map<string, Column>,
  ambiguous?: Map<string, Column[]>,
) {
  // Distinct semantic signals must come from distinct physical columns.
  function search(index: number, used: Set<number>): boolean {
    if (index === groups.length) return true;
    return groups[index].some((name) => {
      const match = matched.get(name);
      const candidates = match ? [match] : (ambiguous?.get(name) ?? []);
      return candidates.some(
        ({ column }) =>
          !used.has(column) && search(index + 1, new Set([...used, column])),
      );
    });
  }
  return search(0, new Set());
}

/** Corroborate identity columns using only bounded overlap counts and headings. */
function sharedIdentifiers(
  inspection: Inspection,
  region: Region,
  rule: Rule,
  matched: Map<string, Column>,
): boolean {
  const identityFields = [
    'productKey',
    'sku',
    'project',
    'account',
    'id',
    'invoice',
    'transaction',
  ];
  return identityFields.some((name) => {
    const column = matched.get(name);
    const spec = rule.fields[name];
    if (!column || !spec) return false;
    return (inspection.relationships ?? []).some(
      ({ from, to, sharedDistinct, share }) => {
        if (sharedDistinct < 2 || share < 0.75) return false;
        const other =
          from.region === region.id && from.column === column.column
            ? to
            : to.region === region.id && to.column === column.column
              ? from
              : undefined;
        if (!other || other.region === region.id) return false;
        // An overlap with unrelated quantities or repeated dates is not identity
        // evidence, even when the values happen to coincide.
        return inspection.sheets.some(
          (sheet) =>
            !sheet.regions.some(({ id }) => id === region.id) &&
            sheet.regions.some(
              (candidate) =>
                candidate.id === other.region &&
                candidate.columns.some(
                  (c) =>
                    c.column === other.column &&
                    c.header &&
                    spec.aliases.includes(normalize(c.header)) &&
                    matchesKind(c, spec.kind),
                ),
            ),
        );
      },
    );
  });
}

// Columns that say a table lists orders, bills or work, not things in stock.
const activity: Field[] = [
  date,
  customer,
  vendor,
  field(
    'order|order number|receipt|receipt number|invoice|invoice number|transaction id|transaction number|status|ingredient',
  ),
];

/** A plain list of items with a number for each, whatever its sheet is called. */
function looksLikeStock(region: Region, matched: Map<string, Column>) {
  return (
    satisfies([['product', 'productKey', 'sku'], ['quantity']], matched) &&
    !region.columns.some(
      ({ header }) =>
        header &&
        activity.some(({ aliases }) => aliases.includes(normalize(header))),
    )
  );
}

// Work, repairs and services sold, which the import page can read as past sales.
const soldItem = field(
  'product|product name|item|item name|description|job|job name|job description|work|work done|service|service name|repair|repairs|part|part name',
);
const charged = field(
  'price|unit price|sale price|amount|total|total amount|line total|charge|charged|amount charged|total charged|fee|paid|amount paid',
  'number',
);
const datedOn = field(
  'date|sale date|order date|job date|repair date|service date|date done|completed|date completed|completed on',
  'date',
);
const purchaseNames =
  /\b(purchases?|procurement|suppliers?|vendors?|expenses?|bills?|budget|payroll)\b/;
/** Sheets whose dated amounts are something other than a sale. */
const otherAmounts = [
  'commerce.purchases',
  'commerce.vendors',
  'expenses.tracking',
  'ledgers.bookkeeping',
  'timesheets.time-entries',
];

function looksLikePastSales(region: Region) {
  const columns = [datedOn, soldItem, charged].map(({ aliases, kind }) =>
    region.columns.find(
      (column) =>
        column.header &&
        aliases.includes(normalize(column.header)) &&
        matchesKind(column, kind),
    ),
  );
  const listed = columns.flatMap((column) => column?.header ?? []);
  // An import also needs a quantity, so one more column has to hold numbers.
  const counted = region.columns.some(
    (column) => !columns.includes(column) && matchesKind(column, 'number'),
  );
  const bought = region.columns.some(
    ({ header }) => header && vendor.aliases.includes(normalize(header)),
  );
  return listed.length === columns.length && counted && !bought ? listed : null;
}

/** Remove recipes without all their installed model/dependency requirements. */
function availableRecipes(catalog: EngineCatalog) {
  const models = new Set(catalog.models.map(({ id }) => id));
  const recipes = new Map(
    catalog.recipes
      .filter((recipe) => recipe.models.every((id) => models.has(id)))
      .map((recipe) => [recipe.id, recipe]),
  );
  let changed = true;
  while (changed) {
    changed = false;
    for (const [id, recipe] of recipes) {
      if (
        recipe.requires.some((dep) => !recipes.has(dep)) ||
        recipe.requiresAny?.some(
          (group) => !group.some((dep) => recipes.has(dep)),
        )
      ) {
        recipes.delete(id);
        changed = true;
      }
    }
  }
  return recipes;
}

function closure(
  ids: string[],
  available: ReturnType<typeof availableRecipes>,
) {
  const selected = new Set<string>();
  const visit = (id: string) => {
    const recipe = available.get(id);
    if (!recipe || selected.has(id)) return;
    selected.add(id);
    for (const dep of recipe.requires) visit(dep);
  };
  // Resolve every mandatory dependency first, then select an available
  // alternative only if another selected recipe does not already supply it.
  for (const id of ids) visit(id);
  for (const id of selected) {
    for (const group of available.get(id)?.requiresAny ?? []) {
      if (group.some((dep) => selected.has(dep))) continue;
      const first = group.find((dep) => available.has(dep));
      if (first) visit(first);
    }
  }
  return [...selected].sort();
}

function nativeDraft(
  hints: WorkbookMappingHint[],
): NativeWorkbookMapping | undefined {
  const stock = hints.filter((hint) => hint.role === 'stock');
  const sales = hints.filter((hint) => hint.role === 'sales');
  const draft: NativeWorkbookMapping = {};
  if (stock.length === 1 && !stock[0].missing.length) {
    const { sheet, headerRow, fields: f } = stock[0];
    draft.stock = {
      sheet,
      headerRow,
      product: f.product,
      quantity: f.quantity,
      unit: { column: f.unit },
      location: { column: f.location },
      productKey: f.productKey,
      sku: f.sku,
      rowKey: f.rowKey,
      ...(f.effectiveDate
        ? { effectiveDate: { column: f.effectiveDate } }
        : {}),
    };
  }
  if (sales.length === 1 && !sales[0].missing.length) {
    const { sheet, headerRow, fields: f } = sales[0];
    draft.sales = {
      sheet,
      headerRow,
      product: f.product,
      productKey: f.productKey,
      sku: f.sku,
      rowKey: f.rowKey,
      quantity: f.quantity,
      unit: { column: f.unit },
      date: f.date,
      unitPrice: f.unitPrice,
      currency: { column: f.currency },
      transaction: { column: f.transaction },
      lineTotal: f.lineTotal,
      counterparty: f.counterparty,
      location: f.location,
    };
  }
  return draft.stock || draft.sales ? draft : undefined;
}

/**
 * Local, deterministic suggestions based solely on the visible structural
 * inspection. The owner must confirm recipes and every import mapping.
 */
export function adviseWorkbook(
  inspection: Inspection,
  catalog: EngineCatalog,
): WorkbookAdvice {
  const available = availableRecipes(catalog);
  const evidence: WorkbookRecipeEvidence[] = [];
  const mappingHints: WorkbookMappingHint[] = [];
  const uncertainties = new Set<string>();
  const selected = new Set<string>();
  for (const sheet of inspection.sheets) {
    for (const region of sheet.regions) {
      // The profiler's columns correspond to its first header-row candidate.
      const headerRow = region.headerRows[0];
      if (!headerRow || headerRow >= region.range.end.row) continue;
      for (const rule of rules) {
        const { matches: matched, ambiguous } = matchFields(region, rule);
        const name = normalize(sheet.name);
        if (rule.excludeNames?.test(name)) continue;
        const title = rule.names.test(name);
        const strongHeading =
          !rule.strongHeaders ||
          [...matched.values()].some(
            ({ header }) =>
              header && rule.strongHeaders?.includes(normalize(header)),
          );
        const linked = sharedIdentifiers(inspection, region, rule, matched);
        const qualifiedByLink =
          rule.id === 'inventory.stock' &&
          strongHeading &&
          linked &&
          satisfies(rule.groups, matched);
        if (
          !qualifiedByLink &&
          !(rule.id === 'inventory.stock' && looksLikeStock(region, matched)) &&
          !(title && satisfies(rule.groups, matched)) &&
          !(rule.strong && strongHeading && satisfies(rule.strong, matched))
        ) {
          // Explain otherwise qualifying evidence that was withheld because
          // its semantic roles could refer to multiple physical columns.
          const couldQualify =
            ambiguous.size > 0 &&
            ((title && satisfies(rule.groups, matched, ambiguous)) ||
              (rule.strong &&
                strongHeading &&
                satisfies(rule.strong, matched, ambiguous)));
          if (couldQualify && available.has(rule.id)) {
            for (const [role, columns] of ambiguous) {
              const headings = columns
                .map(({ header, column }) => `"${header}" (column ${column})`)
                .join(', ');
              uncertainties.add(
                `In the sheet ${sheet.name}, more than one column could be the ${role}: ${headings}. Rename or remove the ones that are not, then upload the workbook again.`,
              );
            }
          }
          continue;
        }
        if (!available.has(rule.id)) {
          uncertainties.add(
            `The sheet ${sheet.name} looks useful, but this app has no matching feature for it yet.`,
          );
          continue;
        }
        selected.add(rule.id);
        const nativeRequirements =
          rule.role === 'sales'
            ? salesRequirements
            : rule.role === 'stock'
              ? stockRequirements
              : [];
        const nativeAvailable = nativeRequirements.every((id) =>
          available.has(id),
        );
        if (!nativeAvailable) {
          uncertainties.add(
            'Stock and sales cannot be imported in this app, so the matched columns are only a guide.',
          );
        } else {
          for (const id of nativeRequirements) selected.add(id);
        }
        const fields = Object.fromEntries(
          [...matched].map(([name, column]) => [name, column.column]),
        );
        const missing = (rule.requiredMapping ?? []).filter(
          (name) => fields[name] === undefined,
        );
        if (
          rule.role === 'sales' &&
          !fields.product &&
          !fields.productKey &&
          !fields.sku
        )
          missing.push('product or identifier');
        // A second possible header needs explicit review before any mapping.
        if (region.headerRows.length > 1) {
          missing.push('confirm header row');
          uncertainties.add(
            `Check the heading row for the sheet ${sheet.name}: more than one row could be the headings.`,
          );
        }
        evidence.push({
          recipeId: rule.id,
          sheet: sheet.name,
          headerRow,
          headers: [
            ...new Set(
              [...matched.values()].flatMap((column) => column.header ?? []),
            ),
          ],
          reason: linked
            ? `${rule.reason} The same items appear in another sheet.`
            : rule.reason,
        });
        mappingHints.push({
          sheet: sheet.name,
          headerRow,
          fields,
          missing,
          availableColumns: region.columns.flatMap(({ column, header }) =>
            header &&
            Object.values(rule.fields).some((field) =>
              field.aliases.includes(normalize(header)),
            )
              ? [{ column, header }]
              : [],
          ),
          role: nativeAvailable ? (rule.role ?? 'advisory') : 'advisory',
          recipeId: rule.id,
        });
      }
      // Dated work with a price can be matched as past sales by hand, so the
      // app needs those features even when no column is matched for the owner.
      const listed = looksLikePastSales(region);
      if (
        listed &&
        !purchaseNames.test(normalize(sheet.name)) &&
        salesRequirements.every((id) => available.has(id)) &&
        !evidence.some(
          (item) =>
            item.sheet === sheet.name &&
            item.headerRow === headerRow &&
            ['commerce.sales', ...otherAmounts].includes(item.recipeId),
        )
      ) {
        for (const id of salesRequirements) selected.add(id);
        evidence.push({
          recipeId: 'commerce.historical-sales',
          sheet: sheet.name,
          headerRow,
          headers: listed,
          reason:
            'Your workbook lists dated work or items with a price. You can match them as past sales.',
        });
      }
    }
  }
  for (const role of ['stock', 'sales'] as const) {
    const hints = mappingHints.filter((hint) => hint.role === role);
    if (hints.length > 1)
      uncertainties.add(
        `More than one table looks like ${role}. You choose which one to import in the next step.`,
      );
    if (hints.some((hint) => hint.missing.length))
      uncertainties.add(
        `Some ${role} details are not in the workbook. You fill them in at the next step; nothing is guessed.`,
      );
  }
  if (!evidence.length)
    uncertainties.add(
      'This kind of workbook cannot be imported yet. The app reads stock counts and past sales. You can still add tasks yourself, or import a different workbook.',
    );
  if (mappingHints.some((hint) => hint.role === 'advisory'))
    uncertainties.add(
      'Only stock and past sales can be imported for now. Other sheets shape the app, but their rows are not added.',
    );
  return {
    sourceDigest: inspection.sourceDigest,
    recipeIds: closure([...selected], available),
    evidence,
    mappingHints,
    uncertainties: [...uncertainties],
    mapping: nativeDraft(mappingHints),
  };
}
