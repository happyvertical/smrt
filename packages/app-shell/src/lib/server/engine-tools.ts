import {
  ENGINE_COMMAND_TYPES,
  ENGINE_TOOLS,
  EngineError,
} from '../../engine/index.ts';

export { ENGINE_TOOLS, isEngineTool } from '../../engine/index.ts';

// Owner-only engine catalog adapters. Presentation summaries carry human labels;
// the existing catalog policy and builder remain the execution and approval gates.
import {
  RUNTIME_REPORT_FILTER_OPS,
  type RuntimeReportSpec,
} from '@happyvertical/smrt-reports';
import type { Command } from '../../engine/index.ts';
import { SALE_POSTING_TOOLS } from '../../engine/tool-definitions.ts';
import { toolSummary } from '../assistant/tool-summary.ts';
import { commandSummary } from '../ui/command-summary.ts';
import { fieldLabel, recordLabel } from '../ui/fields.ts';
import type { RecordRow } from '../ui/types.ts';
import { runCommand } from './builder.ts';
import { readBusinessSettings } from './business-settings.ts';
import { structureHost } from './changes.ts';
import { hostFor } from './host.ts';
import { assertOwner, principalFor } from './owner.ts';
import { reportFailure } from './report-display.ts';
import { createPostedSale, postSale } from './sales.ts';
import type { CallScope } from './target.ts';

function own<T>(
  values: Record<string, T> | undefined,
  name: unknown,
): T | undefined {
  return values && typeof name === 'string' && Object.hasOwn(values, name)
    ? values[name]
    : undefined;
}

function validateArgs(name: string, args: Record<string, unknown>) {
  const tool = [...ENGINE_TOOLS, ...SALE_POSTING_TOOLS].find(
    (tool) => tool.name === name,
  );
  if (!tool) throw new EngineError('unknown engine tool');
  if (!args || typeof args !== 'object' || Array.isArray(args))
    throw new EngineError('tool arguments must be an object');
  const properties = tool.properties as Record<
    string,
    { type: string | readonly string[]; enum?: readonly unknown[] }
  >;
  for (const required of tool.required) {
    if (!Object.hasOwn(args, required))
      throw new EngineError(`${required} is required`);
  }
  for (const [key, value] of Object.entries(args)) {
    const spec = own(properties, key);
    if (!spec) throw new EngineError(`unknown tool argument '${key}'`);
    const types = Array.isArray(spec.type) ? spec.type : [spec.type];
    const type =
      value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    if (
      !types.includes(type) &&
      !(types.includes('integer') && Number.isInteger(value))
    )
      throw new EngineError(`${key} has an invalid type`);
    if (spec.enum && !spec.enum.includes(value))
      throw new EngineError(`${key} has an invalid value`);
    if (typeof value === 'string' && !value.trim())
      throw new EngineError(`${key} must be a non-empty string`);
  }
}

/** Comparison spellings a model reaches for, mapped to the grammar's names. */
const OP_ALIASES: Record<string, string> = {
  '=': 'eq',
  '==': 'eq',
  '!=': 'ne',
  '<>': 'ne',
  '>': 'gt',
  '>=': 'gte',
  '<': 'lt',
  '<=': 'lte',
  neq: 'ne',
  not_equal: 'ne',
  notequal: 'ne',
  not_equals: 'ne',
  notequals: 'ne',
  equals: 'eq',
  is_null: 'isNull',
  isnull: 'isNull',
  is_not_null: 'isNotNull',
  isnotnull: 'isNotNull',
  not_in: 'notIn',
  notin: 'notIn',
  ...Object.fromEntries(
    RUNTIME_REPORT_FILTER_OPS.map((op) => [op.toLowerCase(), op]),
  ),
};
const alsoOp = (entry: unknown) => {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
  const op = (entry as { op?: unknown }).op;
  const mapped =
    typeof op === 'string'
      ? OP_ALIASES[
          op
            .trim()
            .toLowerCase()
            .replace(/[\s-]+/g, '_')
        ]
      : undefined;
  return mapped ? { ...entry, op: mapped } : entry;
};
/** "status != Open" means ne: spell the comparison the grammar's way first. */
export function normalizeReportOps(report: unknown): unknown {
  if (!report || typeof report !== 'object' || Array.isArray(report))
    return report;
  const spec = report as { filters?: unknown; having?: unknown };
  return {
    ...spec,
    ...(Array.isArray(spec.filters)
      ? { filters: spec.filters.map(alsoOp) }
      : {}),
    ...(Array.isArray(spec.having) ? { having: spec.having.map(alsoOp) } : {}),
  };
}

export async function runEngineTool(
  name: string,
  args: Record<string, unknown>,
  scope: CallScope,
) {
  const owner = await assertOwner();
  validateArgs(name, args);
  if (name === 'app_getbusinesssettings') return readBusinessSettings(owner);
  if (name === 'app_postsale') return postSale(owner, String(args.id));
  if (name === 'app_createpostedsale') return createPostedSale(owner, args);
  if (name === 'app_runreport') {
    const host = await hostFor(scope.records);
    const result = await host
      .runReport(
        principalFor(owner, host.def),
        normalizeReportOps(args.report) as string | RuntimeReportSpec,
        {
          maxRows: args.maxRows as number | undefined,
          timeoutMs: args.timeoutMs as number | undefined,
        },
      )
      .catch((error) => {
        const report =
          typeof args.report === 'string'
            ? own(host.def.reports, args.report)
            : { spec: args.report as RuntimeReportSpec };
        throw reportFailure(error, host.def, report);
      });
    const saved = typeof args.report === 'string' ? args.report : undefined;
    const title = saved
      ? (own(host.describe().reports, saved)?.label ?? result.title)
      : result.title;
    return {
      ...result,
      summary: toolSummary(
        name,
        `Ran ${title}: ${result.rowCount} ${result.rowCount === 1 ? 'row' : 'rows'}`,
      ),
      ...(saved ? { reportName: saved } : {}),
    };
  }
  const type = own(ENGINE_COMMAND_TYPES, name);
  if (!type) throw new Error('unknown engine tool');
  // The caller cannot override the command discriminant or supply approval.
  // Planned against the app as it will be (the changes waiting included).
  const host = await structureHost();
  const command = { ...args, type } as Command;
  const plan = await host.plan(command);
  const before = structuredClone(host.def);
  const description = host.describe();
  const model = own(description.models, args.model);
  const report = own(description.reports, args.name ?? args.from);
  let summary = commandSummary(command, before, undefined, plan.preview);
  switch (name) {
    case 'app_definereport': {
      const definition = args.definition as
        | { label?: string; spec?: { title?: string } }
        | undefined;
      summary = `Made the report ${definition?.label ?? definition?.spec?.title ?? 'you asked for'}`;
      break;
    }
    case 'app_renamereport':
      summary = `Changed the link of report ${report?.label ?? report?.spec.title ?? 'you chose'}.`;
      break;
    case 'app_removereport':
      summary = `Removed the report ${report?.label ?? report?.spec.title ?? 'you chose'}`;
      break;
    case 'app_setcalculation': {
      const field = own(model?.fields, args.field);
      summary = `${args.calculated === null ? 'Cleared the calculation for' : 'Calculated'} ${field ? fieldLabel(String(args.field), field) : 'the field'}`;
      break;
    }
    case 'app_loadrecords':
      summary = `Loaded ${Array.isArray(args.rows) ? args.rows.length : 0} ${model?.label ?? 'records'}`;
      break;
    case 'app_extractmodel': {
      const field = own(model?.fields, args.field);
      summary = `Made linked records from ${field ? fieldLabel(String(args.field), field) : 'the selected field'}`;
      break;
    }
    case 'app_mergerecords': {
      const keep = await host.get(
        principalFor(owner, host.def),
        String(args.model),
        String(args.keep),
      );
      const label = keep && model ? recordLabel(model, keep as RecordRow) : '';
      summary = `Merged ${Array.isArray(args.merge) ? args.merge.length : 0} ${model?.label ?? 'records'} into ${label && label !== String(args.keep) && !label.endsWith('…') ? label : 'the selected record'}`;
      break;
    }
  }
  const result = await runCommand(
    { ...args, type } as Command,
    owner,
    'live',
    scope.source ?? 'api',
  );
  if ('status' in result && result.status === 'pending_approval') return result;
  if (
    name === 'app_loadrecords' &&
    'loadCounts' in result &&
    result.loadCounts
  ) {
    const counts = result.loadCounts;
    summary = `Loaded ${counts.insert + counts.update} ${model?.label ?? 'records'}: ${counts.insert} inserted, ${counts.update} updated, ${counts.unchanged} unchanged`;
  }
  return {
    ...result,
    humanSummary: commandSummary(command, before, host.def, plan.preview),
    summary: toolSummary(name, summary),
  };
}
