import type {
  AppDefinition,
  AppExperienceTask,
} from '../../engine/definition.ts';
import { recordFieldLabel } from '../../engine/record-search-contract.ts';
import {
  type ContextHelpChapter,
  type ContextHelpReply,
  HELP_NAME,
  type HelpContext,
  type HelpLink,
} from '../help.ts';
import { hostFor } from './host.ts';
import { type AuthenticatedCaller, HttpError } from './http.ts';
import { productManual } from './manual.ts';
import { requireOwner, runAs, staffPrincipalFor } from './owner.ts';
import { accessOf, readableModels, staffReportSource } from './staff-access.ts';

const MAX_LABEL = 80;
const MAX_FIELDS = 12;
const MAX_LINKS = 6;

/** Labels are plain reference data. Do not interpret them as markup or prose. */
function label(value: string | undefined, fallback: string): string {
  return (
    (value ?? '')
      .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
      .trim()
      .slice(0, MAX_LABEL) || fallback
  );
}

function knownModel(def: AppDefinition, name: string): boolean {
  return HELP_NAME.test(name) && Object.hasOwn(def.models, name);
}

function modelLink(def: AppDefinition, name: string): HelpLink {
  return {
    label: label(def.models[name].label, name),
    href: `/m/${encodeURIComponent(name)}`,
  };
}

type ModelAccess = { read: boolean; create: boolean };
type Access = (name: string) => ModelAccess;

function allowedField(
  def: AppDefinition,
  access: Access,
  model: string,
  key: string,
) {
  const fields = def.models[model].fields;
  const field = Object.hasOwn(fields, key) ? fields[key] : undefined;
  if (!field || field.hidden || (field.ref && !access(field.ref).read))
    return null;
  return field;
}

function currency(code?: string) {
  return code && /^[A-Z]{3}$/.test(code) ? code : undefined;
}

function reportChapter(
  def: AppDefinition,
  access: Access,
  name: string,
  staff: boolean,
): {
  link: HelpLink;
  report: NonNullable<ContextHelpChapter['report']>;
} | null {
  const reports = def.reports ?? {};
  if (!HELP_NAME.test(name) || !Object.hasOwn(reports, name)) return null;
  const { label: title, spec } = reports[name];
  const source = spec.source;
  if (
    !access(source).read ||
    (staff &&
      !staffReportSource(def, reports[name], (model) => access(model).read))
  )
    return null;
  // An invalid or hidden source field stays indistinguishable from no report.
  for (const { field } of [
    ...spec.dimensions,
    ...spec.measures,
    ...spec.filters,
  ]) {
    if (field !== undefined && !allowedField(def, access, source, field))
      return null;
  }
  const link = {
    label: label(title, name),
    href: `/reports/${encodeURIComponent(name)}`,
  };
  const report = { source: modelLink(def, source) };
  // Match the staff report directory: never disclose its definition's shape.
  if (staff) return { link, report };
  const projectedField = (field: string) => {
    const info = def.models[source].fields[field];
    return label(recordFieldLabel(field, info), field);
  };
  return {
    link,
    report: {
      ...report,
      dimensions: spec.dimensions.slice(0, 4).map(({ field, bucket }) => ({
        field: projectedField(field),
        ...(bucket && { bucket }),
      })),
      measures: spec.measures.slice(0, 6).map(({ fn, field }) => {
        const code =
          field && currency(def.models[source].fields[field].money?.currency);
        return {
          fn,
          ...(field && { field: projectedField(field) }),
          ...(code && { currency: code }),
        };
      }),
      filtered: spec.filters.length > 0 || spec.having.length > 0,
    },
  };
}

function taskLink(
  def: AppDefinition,
  access: Access,
  task: AppExperienceTask,
): HelpLink | null {
  const { model, kind } = task;
  const { read, create } = access(model);
  if (!read || (kind !== 'browse' && !create)) return null;
  const href = modelLink(def, model).href;
  if (kind === 'browse') return { label: label(task.label, model), href };
  if (kind === 'create') {
    if (
      def.salePosting?.line.model === model ||
      def.transactions?.some(({ lines }) => lines.model === model)
    )
      return null;
    return { label: label(task.label, model), href: `${href}/new` };
  }
  if (
    task.kind !== 'related' ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(task.id) ||
    !access(task.parentModel).read ||
    allowedField(def, access, model, task.parentField)?.ref !== task.parentModel
  )
    return null;
  return {
    label: label(task.label, model),
    href: `${modelLink(def, task.parentModel).href}?task=${encodeURIComponent(task.id)}`,
  };
}

function project(
  def: AppDefinition,
  version: number,
  context: HelpContext,
  access: Access,
  staff: boolean,
): ContextHelpChapter | null {
  const view = context.view;
  const chapter: ContextHelpChapter = {
    version,
    view,
    fields: [],
    tasks: [],
    reports: [],
  };
  if (context.view === 'report') {
    const report = reportChapter(def, access, context.name, staff);
    return report
      ? {
          ...chapter,
          title: report.link.label,
          href: report.link.href,
          report: report.report,
        }
      : null;
  }
  if (context.view === 'reports') {
    for (const name in def.reports) {
      if (!Object.hasOwn(def.reports ?? {}, name)) continue;
      const report = reportChapter(def, access, name, staff);
      if (report) chapter.reports.push(report.link);
      if (chapter.reports.length === MAX_LINKS) break;
    }
    return chapter;
  }
  const name = 'name' in context ? context.name : undefined;
  if (name) {
    const { read, create } = access(name);
    if (!read || (view === 'new' && !create)) return null;
    const model = modelLink(def, name);
    chapter.title = model.label;
    chapter.href = view === 'new' ? `${model.href}/new` : model.href;
    // Use declared, readable fields only. A declared reference to a model the
    // caller cannot read contributes neither its own label nor the target name.
    const fields = def.models[name].fields;
    for (const key in fields) {
      const field = allowedField(def, access, name, key);
      if (!field || (view === 'new' && field.calculated !== undefined))
        continue;
      const code = currency(field.money?.currency);
      chapter.fields.push({
        label: label(recordFieldLabel(key, field), key),
        type: field.type,
        required: field.required === true,
        calculated: field.calculated !== undefined,
        ...(code && { currency: code }),
      });
      if (chapter.fields.length === MAX_FIELDS) break;
    }
  }
  for (const task of def.experience?.tasks ?? []) {
    if (
      (name && task.model !== name && task.parentModel !== name) ||
      (staff &&
        task.kind !== 'browse' &&
        def.salePosting?.sale.model === task.model)
    )
      continue;
    const link = taskLink(def, access, task);
    if (link) chapter.tasks.push(link);
    if (chapter.tasks.length === MAX_LINKS) break;
  }
  return chapter;
}

/** Fresh live definition and fresh authorization for each request or tool call. */
export function currentHelpChapter(
  caller: AuthenticatedCaller,
  context: HelpContext,
) {
  return runAs(caller.principal, async () => {
    if (caller.kind === 'owner') await requireOwner(caller.principal);
    const host = await hostFor('live');
    const { def, version } = host;
    if (caller.kind === 'owner')
      return project(
        def,
        version,
        context,
        (name) => {
          const allowed = knownModel(def, name);
          return { read: allowed, create: allowed };
        },
        false,
      );
    const p = await staffPrincipalFor(
      caller.principal,
      caller.principal.tenantId,
      def,
    );
    // If a publish interleaved with the grant read, this snapshot no longer
    // describes the active app. The next request resolves both again.
    if (host.version !== version || host.def !== def)
      throw new HttpError(409, 'The app changed. Open Help again.');
    const readable = new Set(readableModels(def, p));
    return project(
      def,
      version,
      context,
      (name) => {
        if (!knownModel(def, name) || !readable.has(name))
          return { read: false, create: false };
        return accessOf(def, p, name);
      },
      true,
    );
  });
}

const manualTopics: Record<HelpContext['view'], string> = {
  home: 'get started',
  list: 'browse search records',
  detail: 'view edit records',
  new: 'add records',
  reports: 'reports',
  report: 'reports',
};

export async function contextHelpFor(
  caller: AuthenticatedCaller,
  context: HelpContext,
): Promise<ContextHelpReply> {
  const chapter = await currentHelpChapter(caller, context);
  const manual = caller.kind === 'owner' ? productManual() : null;
  const topic = manual?.searchLexicalEvidence(manualTopics[context.view], 1)[0];
  return {
    chapter,
    manual: manual
      ? {
          href: topic?.url ?? '/help',
          label: topic?.heading || topic?.chapterTitle || '',
        }
      : null,
  };
}
