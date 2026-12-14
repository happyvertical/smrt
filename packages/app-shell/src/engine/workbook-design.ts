/** The shell's bounded business design, resolved against an ordinary ImportPlan. */
import { parseRuntimeReportSpec } from '@happyvertical/smrt-reports';
import {
  type ImportPlan,
  type LoadBatch,
  PLAN_KEY_PATTERN,
  type PlanField,
} from '@happyvertical/smrt-spreadsheets/import';
import { range } from '@happyvertical/spreadsheets';
import { Ajv } from 'ajv';
import {
  type AppDefinition,
  type AppExperience,
  type AppExperienceTask,
  MAX_MODELS,
} from './definition.ts';
import type { AppHost } from './host.ts';
import {
  type ImportNames,
  WORKBOOK_LOOKUP,
  WORKBOOK_ROW,
} from './import-names.ts';
import type { EnginePrincipal } from './principal.ts';
import type { WorkbookCatalogCaption } from './workbook-catalog.ts';
import {
  prepareWorkbookProposal,
  splitWorkbookProposal,
  WORKBOOK_PROPOSAL_SCHEMA,
  type WorkbookProposal,
  WorkbookProposalError,
  type WorkbookProposalSelection,
} from './workbook-proposal.ts';

const MAX_ACTIVITIES = 12;
const MAX_EVIDENCE = 8;
const MAX_QUESTIONS = 8;
const MAX_TASKS = 16;
const RECORD_SALE = 'record_sale';
const roles = ['primary', 'related', 'history', 'reference'] as const;
const visibility = ['visible', 'supporting'] as const;
const taskKinds = ['browse', 'create', 'related'] as const;
const evidenceStatuses = ['observed', 'inferred'] as const;

type Evidence = { table: string; field?: string };
type Activity = {
  label: string;
  evidence: Evidence[];
  status: (typeof evidenceStatuses)[number];
};
type DesignTask = {
  key: string;
  label: string;
  kind: (typeof taskKinds)[number];
  table: string;
  parentTable?: string;
  parentField?: string;
};
type ReceiptPolicy = {
  kind: 'receipts';
  lines: string;
  headers: string;
  lineReceipt: string;
};
type RowPolicy = { kind: 'rows' };

export interface WorkbookDesign {
  version: 1;
  goal: string;
  activities: Activity[];
  questions: string[];
  models: {
    table: string;
    role: (typeof roles)[number];
    visibility: (typeof visibility)[number];
  }[];
  tasks: DesignTask[];
  history: RowPolicy | ReceiptPolicy;
  sales?: WorkbookProposalSelection;
}

type HistoryProof =
  | RowPolicy
  | { kind: 'receipts'; lines: number; headers: number; revenue?: number };

export interface WorkbookDesignReview {
  design: WorkbookDesign;
  experience: AppExperience;
  history: HistoryProof;
  sourceCaptions?: WorkbookCatalogCaption[];
}

const key = { type: 'string', pattern: PLAN_KEY_PATTERN.source };
const label = text(100);
function text(maxLength: number) {
  return { type: 'string', minLength: 1, maxLength, pattern: '\\S' };
}
function object(properties: Record<string, unknown>, optional: string[] = []) {
  return {
    type: 'object',
    additionalProperties: false,
    properties,
    required: Object.keys(properties).filter(
      (name) => !optional.includes(name),
    ),
  };
}
function list(items: unknown, minItems: number, maxItems: number) {
  return { type: 'array', items, minItems, maxItems };
}
const designSchema = object(
  {
    version: { const: 1 },
    goal: text(500),
    activities: list(
      object({
        label,
        evidence: list(
          object({ table: key, field: key }, ['field']),
          1,
          MAX_EVIDENCE,
        ),
        status: { enum: evidenceStatuses },
      }),
      1,
      MAX_ACTIVITIES,
    ),
    questions: list(text(240), 0, MAX_QUESTIONS),
    models: list(
      object({
        table: key,
        role: { enum: roles },
        visibility: { enum: visibility },
      }),
      1,
      MAX_MODELS,
    ),
    tasks: list(
      object(
        {
          key,
          label,
          kind: { enum: taskKinds },
          table: key,
          parentTable: key,
          parentField: key,
        },
        ['parentTable', 'parentField'],
      ),
      1,
      MAX_TASKS,
    ),
    history: {
      oneOf: [
        object({ kind: { const: 'rows' } }),
        object({
          kind: { const: 'receipts' },
          lines: key,
          headers: key,
          lineReceipt: key,
        }),
      ],
    },
    sales: WORKBOOK_PROPOSAL_SCHEMA.properties.proposal,
  },
  ['sales'],
);
export const WORKBOOK_DESIGN_SCHEMA = {
  ...WORKBOOK_PROPOSAL_SCHEMA,
  properties: { ...WORKBOOK_PROPOSAL_SCHEMA.properties, design: designSchema },
  not: { required: ['proposal', 'design'] },
};
const acceptsDesign = new Ajv({ strict: false }).compile<WorkbookDesign>(
  designSchema,
);

export const WORKBOOK_DESIGN_GUIDE =
  'Include design version 1. State the owner goal, briefly describe workbook-backed activities and label each observed or inferred; use exact mapped table and optional field keys as evidence. Keep unresolved questions short. Assign each mapped model a primary, related, history or reference role and visible or supporting navigation. Include a visible model and useful landing tasks. Browse opens a list with its usual actions, create opens a record form, and related opens a parent list so the owner can add a linked record. For related specify parentTable and the required parentField reference on the child table. History and reference roles offer browse tasks. Map relevant reports in the ImportPlan. ' +
  'Use design.history.kind rows to preserve individual historical lines when reliable receipt keys are absent. Preserve any source identifier columns. To group receipts, map a separate header table with a unique required direct text or integer lookup key, a non-distinct lines table, and a required lineReceipt reference from lines to headers; mark both as history. All receipts must have lines. For repeated header attributes in a single sheet, map distinct header rows from the exact same row coverage using only direct header columns (including the same receipt ID columns as the line reference). Disagreement on a receipt ID, such as different dates or customers, must be resolved. ' +
  'Only select design.sales for an owner goal that needs new stock-backed sale posting. Bind it with kind salesAndStock and exact stock.table, stock.onHand, history.table, history.product, history.quantity, history.unitPrice, and optional history.total keys. Use a required unique product key, separate required direct whole number fields for on hand and quantity, a required product reference, and an explicit money currency and scale. Historical totals equal quantity times price. The sale action is supplied by the sales capability; do not include a task with key record_sale or create historical records. Opening stock is preserved exactly. Do not use top-level proposal with design.';

export class WorkbookDesignError extends WorkbookProposalError {
  constructor(path: string, message: string) {
    super(path, message);
    this.name = 'WorkbookDesignError';
  }
}

function refuse(path: string, message: string): never {
  throw new WorkbookDesignError(`design${path}`, message);
}

export function splitWorkbookDesign(input: unknown): {
  plan: unknown;
  design?: unknown;
  selection?: WorkbookProposalSelection;
} {
  if (!input || typeof input !== 'object' || !Object.hasOwn(input, 'design'))
    return splitWorkbookProposal(input);
  const { design, ...plan } = input as Record<string, unknown>;
  if (Object.hasOwn(plan, 'proposal'))
    return refuse('', 'Use the workbook design or the legacy proposal.');
  return { plan, design };
}

type PlanTable = ImportPlan['tables'][number];
function receiptTables(plan: ImportPlan, policy: ReceiptPolicy) {
  const lines = plan.tables.find((table) => table.key === policy.lines);
  const headers = plan.tables.find((table) => table.key === policy.headers);
  const parent = lines?.fields.find(
    (field) => field.key === policy.lineReceipt,
  );
  if (
    !lines ||
    !headers ||
    lines === headers ||
    lines.source.distinct ||
    !parent?.required ||
    parent.reference?.table !== headers.key
  )
    return refuse(
      '.history',
      'Receipts need a separate header table and a required receipt link on each original line.',
    );
  const lookup = (headers.lookupKey ?? []).map((key) =>
    headers.fields.find((field) => field.key === key),
  );
  const stableColumns = lookup.map((field) => field?.column);
  if (
    !lookup.length ||
    lookup.some(
      (field) =>
        !field?.required ||
        field.column === undefined ||
        !['text', 'integer'].includes(field.type),
    )
  )
    return refuse(
      '.history.headers',
      'Receipt headers need a required text or integer key directly from the workbook.',
    );
  const a = range(lines.source.range);
  const b = range(headers.source.range);
  const sameSheet = headers.source.sheet === lines.source.sheet;
  const overlap =
    sameSheet &&
    lines.source.headerRow <= b.end.row &&
    headers.source.headerRow <= a.end.row &&
    a.start.col <= b.end.col &&
    b.start.col <= a.end.col;
  if (headers.source.distinct) {
    if (
      !sameSheet ||
      lines.source.headerRow !== headers.source.headerRow ||
      a.end.row !== b.end.row ||
      headers.fields.some((field) => field.column === undefined) ||
      !stableColumns.every(
        (column, i) => column === parent.reference?.columns[i],
      ) ||
      !sameSkippedRows(lines.source.skipRows, headers.source.skipRows)
    )
      return refuse(
        '.history.headers',
        'Extract repeated receipt headers from the same line rows and receipt columns using direct header fields.',
      );
  } else if (overlap) {
    return refuse(
      '.history.headers',
      'Use distinct header extraction when the header and line sources overlap.',
    );
  }
  return { lines, headers, parent };
}

function sameSkippedRows(a: number[] = [], b: number[] = []) {
  const skipped = new Set(a);
  return skipped.size === b.length && b.every((row) => skipped.has(row));
}

function validateBindings(plan: ImportPlan, design: WorkbookDesign): void {
  const tables = new Map(plan.tables.map((table) => [table.key, table]));
  const models = new Map(design.models.map((model) => [model.table, model]));
  if (
    models.size !== design.models.length ||
    models.size !== tables.size ||
    !design.models.every((model) => tables.has(model.table)) ||
    !design.models.some((model) => model.visibility === 'visible')
  )
    refuse(
      '.models',
      'Assign each mapped table one role and keep at least one visible model.',
    );
  for (const table of plan.tables)
    if (
      models.get(table.key)?.role === 'history' &&
      table.source.distinct &&
      (design.history.kind !== 'receipts' ||
        table.key !== design.history.headers)
    )
      refuse(
        '.history',
        'Preserve each historical workbook row outside receipt header extraction.',
      );
  design.activities.forEach(({ evidence }, index) => {
    evidence.forEach(({ table, field }) => {
      const source = tables.get(table);
      if (
        !source ||
        (field !== undefined &&
          !source.fields.some((item) => item.key === field))
      )
        refuse(
          `.activities[${index}].evidence`,
          'Use evidence from a mapped source table or field.',
        );
    });
  });
  const ids = new Set<string>([RECORD_SALE]);
  design.tasks.forEach((task, index) => {
    const path = `.tasks[${index}]`;
    const table = tables.get(task.table);
    const model = models.get(task.table);
    if (ids.has(task.key)) refuse(`${path}.key`, 'Use a distinct task key.');
    ids.add(task.key);
    if (!table || !model)
      refuse(`${path}.table`, 'Choose a mapped task table.');
    if (
      task.kind !== 'browse' &&
      (model.role === 'history' || model.role === 'reference')
    )
      refuse(
        `${path}.kind`,
        'History and reference roles support browse tasks.',
      );
    if (task.kind === 'related') {
      const relation = table.fields.find(
        (field) => field.key === task.parentField,
      );
      if (
        !task.parentTable ||
        !task.parentField ||
        !relation?.required ||
        relation.reference?.table !== task.parentTable
      )
        refuse(
          path,
          'A related task needs a required reference field pointing to its mapped parent table.',
        );
    } else if (
      task.parentTable !== undefined ||
      task.parentField !== undefined
    ) {
      refuse(path, 'Parent bindings belong to related tasks.');
    }
  });
  if (design.history.kind === 'receipts') {
    const { lines, headers, parent } = receiptTables(plan, design.history);
    if (
      models.get(lines.key)?.role !== 'history' ||
      models.get(headers.key)?.role !== 'history'
    )
      refuse('.history', 'Mark both receipt models as history.');
    if (design.sales && design.sales.history.table !== lines.key)
      refuse(
        '.sales.history.table',
        'Use the same historical sales lines for receipt grouping and sales proof.',
      );
    if (design.sales) {
      const { product, quantity, unitPrice, total } = design.sales.history;
      const saleFields = new Set([product, quantity, unitPrice, total]);
      const saleColumns = new Set(
        lines.fields
          .filter((field) => saleFields.has(field.key))
          .flatMap((field) => field.reference?.columns ?? [field.column]),
      );
      if (parent.reference?.columns.some((column) => saleColumns.has(column)))
        refuse(
          '.history.lineReceipt',
          'Receipt IDs must come from columns separate from products, quantities and amounts.',
        );
    }
  }
  if (
    design.sales &&
    (models.get(design.sales.history.table)?.role !== 'history' ||
      !['primary', 'reference'].includes(
        models.get(design.sales.stock.table)?.role ?? '',
      ))
  )
    refuse(
      '.sales',
      'Bind sales to a historical line model and a primary or reference stock model.',
    );
}

export function prepareWorkbookDesign(
  plan: ImportPlan,
  input: unknown,
  { unifiedSales = false } = {},
): {
  plan: ImportPlan;
  design: WorkbookDesign;
  proposal?: WorkbookProposal;
} {
  if (!acceptsDesign(input)) {
    const error = acceptsDesign.errors?.[0];
    return refuse(
      error?.instancePath.replaceAll('/', '.') ?? '',
      'Use version 1 of the workbook design with supported roles, tasks and bounded evidence.',
    );
  }
  const design = structuredClone(input);
  validateBindings(plan, design);
  if (!design.sales) return { plan, design };
  if (!unifiedSales)
    return { ...prepareWorkbookProposal(plan, design.sales), design };
  const sources = new Set([design.sales.history.table]);
  if (design.history.kind === 'receipts') sources.add(design.history.headers);
  const prepared = prepareWorkbookProposal(
    {
      ...plan,
      reports: plan.reports?.filter(
        (report) => !sources.has(parseRuntimeReportSpec(report.spec).source),
      ),
    },
    design.sales,
  );
  return {
    plan: prepared.plan,
    design,
    proposal: { ...prepared.proposal, projection: 'unified-sale-v1' },
  };
}

export function compileWorkbookDesign(
  plan: ImportPlan,
  design: WorkbookDesign,
  names: ImportNames,
  existing: AppDefinition,
  sale?: {
    saleModel: string;
    lineModel: string;
    sourceTables?: readonly string[];
  },
): AppExperience {
  validateBindings(plan, design);
  if (Boolean(design.sales) !== Boolean(sale))
    refuse(
      '.sales',
      'The compiled sales capability must match the reviewed workbook design.',
    );
  const previous = existing.experience;
  const sourceTables = new Set(sale?.sourceTables);
  const navigation = [
    ...(previous?.navigation ?? []),
    ...design.models.map((model) => {
      const name = names.tables[model.table].model;
      return sourceTables.has(model.table)
        ? { model: name, visible: false, internal: true as const }
        : { model: name, visible: model.visibility === 'visible' };
    }),
  ];
  const tasks: AppExperienceTask[] = [...(previous?.tasks ?? [])];
  let remappedSalesBrowse = false;
  for (const task of design.tasks) {
    if (sale && sourceTables.has(task.table)) {
      if (!remappedSalesBrowse && task.kind === 'browse') {
        remappedSalesBrowse = true;
        tasks.push({
          id: task.key,
          label: 'Browse sales',
          kind: 'browse',
          model: sale.saleModel,
        });
      }
      continue;
    }
    const model = names.tables[task.table];
    const base = { id: task.key, label: task.label, model: model.model };
    if (task.kind === 'related') {
      if (!task.parentTable || !task.parentField)
        refuse('.tasks', 'A related task needs a parent model and link field.');
      if (sourceTables.has(task.parentTable)) continue;
      tasks.push({
        ...base,
        kind: 'related',
        parentModel: names.tables[task.parentTable].model,
        parentField: model.fields[task.parentField],
      });
    } else tasks.push({ ...base, kind: task.kind });
  }
  if (sale) {
    navigation.push(
      { model: sale.saleModel, visible: true },
      sale.sourceTables
        ? { model: sale.lineModel, visible: false, internal: true }
        : { model: sale.lineModel, visible: false },
    );
    tasks.splice(previous?.tasks.length ?? 0, 0, {
      id: RECORD_SALE,
      label: 'Record a sale',
      kind: 'create',
      model: sale.saleModel,
    });
  }
  if (new Set(tasks.map((task) => task.id)).size !== tasks.length)
    refuse('.tasks', 'The landing tasks need unique keys.');
  const goal = design.goal.trim();
  const firstSentence = goal.match(/^.+?[.!?](?=\s)/)?.[0] ?? goal;
  const prefix = firstSentence.slice(0, 99);
  const title =
    firstSentence.length <= 100
      ? firstSentence
      : `${prefix.replace(/\s+[^\s]*$/, '').trimEnd()}…`;
  return {
    title: previous?.title ?? title,
    description: goal,
    navigation,
    tasks,
  };
}

function receiptValueMatches(
  field: PlanField,
  expected: unknown,
  stored: unknown,
) {
  if (expected == null) return stored == null;
  if (field.type === 'boolean')
    return stored === expected || stored === Number(expected);
  if (field.type === 'date') {
    const date = stored instanceof Date ? stored.toISOString() : stored;
    return typeof date === 'string' && date.slice(0, 10) === expected;
  }
  return stored === expected;
}

export function observeWorkbookHistory(
  plan: ImportPlan,
  design: WorkbookDesign,
  names: ImportNames,
  proposal?: WorkbookProposal,
): {
  observe(batch: LoadBatch): void;
  prove(host: AppHost, caller: EnginePrincipal): Promise<HistoryProof>;
} {
  const policy = design.history;
  if (policy.kind === 'rows')
    return {
      observe() {},
      async prove() {
        return { kind: 'rows' };
      },
    };
  const { headers } = receiptTables(plan, policy);
  const headerModel = names.tables[policy.headers];
  const lineModel = names.tables[policy.lines];
  const receiptField = lineModel.fields[policy.lineReceipt];
  const totalField = proposal
    ? lineModel.fields[proposal.history.total]
    : undefined;
  const keys = headers.lookupKey ?? [];
  const directHeaderFields = headers.fields.filter(
    (field) => field.column !== undefined,
  );
  const expectedHeaders = new Map<
    string,
    { sourceRow: number; values: Record<string, unknown> }
  >();
  const expectedLines = new Map<number, { lookup: string; total?: number }>();
  const mismatch = () =>
    refuse(
      '.history',
      'Stored receipts and lines must match every workbook row and receipt link.',
    );

  return {
    observe(batch) {
      for (const { sourceRow, values, references } of batch.records) {
        if (batch.table === policy.headers) {
          const parts = keys.map((key) => values[key]);
          if (parts.some((part) => part == null || part === ''))
            refuse('.history.headers', 'Every receipt needs its workbook key.');
          const lookup = JSON.stringify(parts);
          if (expectedHeaders.has(lookup))
            refuse(
              '.history.headers',
              'Each receipt key must identify one consistent header.',
            );
          expectedHeaders.set(lookup, { sourceRow, values });
        } else if (batch.table === policy.lines) {
          const ref = references[policy.lineReceipt];
          if (
            !ref ||
            ref.table !== policy.headers ||
            !expectedHeaders.has(JSON.stringify(ref.key))
          )
            return refuse(
              '.history.lineReceipt',
              'Every line needs a verified source receipt.',
            );
          if (expectedLines.has(sourceRow)) mismatch();
          const total = proposal
            ? Number(values[proposal.history.quantity]) *
              Number(values[proposal.history.unitPrice])
            : undefined;
          expectedLines.set(sourceRow, {
            lookup: JSON.stringify(ref.key),
            total,
          });
        }
      }
    },
    async prove(host, caller) {
      const headerRows = await host.readStoredRows(
        caller,
        headerModel.model,
        [
          'id',
          WORKBOOK_ROW,
          WORKBOOK_LOOKUP,
          ...directHeaderFields.map((field) => headerModel.fields[field.key]),
        ],
        WORKBOOK_ROW,
      );
      const lineRows = await host.readStoredRows(
        caller,
        lineModel.model,
        [WORKBOOK_ROW, receiptField, ...(totalField ? [totalField] : [])],
        WORKBOOK_ROW,
      );
      if (
        !expectedHeaders.size ||
        !expectedLines.size ||
        headerRows.length !== expectedHeaders.size ||
        lineRows.length !== expectedLines.size
      )
        mismatch();
      const ids = new Map<string, unknown>();
      for (const row of headerRows) {
        const lookup = String(row[WORKBOOK_LOOKUP]);
        const expected = expectedHeaders.get(lookup);
        if (
          ids.has(lookup) ||
          !expected ||
          expected.sourceRow !== row[WORKBOOK_ROW] ||
          typeof row.id !== 'string' ||
          !row.id ||
          directHeaderFields.some(
            (field) =>
              !receiptValueMatches(
                field,
                expected.values[field.key],
                row[headerModel.fields[field.key]],
              ),
          )
        )
          mismatch();
        ids.set(lookup, row.id);
      }
      const seenLines = new Set<number>();
      const linked = new Set<string>();
      let revenue = 0;
      for (const row of lineRows) {
        const sourceRow = Number(row[WORKBOOK_ROW]);
        const line = expectedLines.get(sourceRow);
        if (
          !line ||
          seenLines.has(sourceRow) ||
          !ids.has(line.lookup) ||
          ids.get(line.lookup) !== row[receiptField] ||
          (totalField && row[totalField] !== line.total)
        )
          return mismatch();
        seenLines.add(sourceRow);
        linked.add(line.lookup);
        if (line.total !== undefined) {
          revenue += line.total;
          if (!Number.isSafeInteger(revenue)) mismatch();
        }
      }
      if (linked.size !== expectedHeaders.size)
        refuse(
          '.history.headers',
          'Every historical receipt must have at least one verified line.',
        );
      return {
        kind: 'receipts',
        headers: headerRows.length,
        lines: lineRows.length,
        ...(totalField ? { revenue } : {}),
      };
    },
  };
}
