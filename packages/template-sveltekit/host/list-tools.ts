import type { PrincipalTool } from '@happyvertical/smrt-agents';
import type { ApprovingPrincipalTool } from '@happyvertical/smrt-chat';
import type { AppToolName } from '@happyvertical/smrt-core/cookbook';
import type {
  CookbookToolContext,
  CookbookToolResult,
  CookbookToolService,
} from '@happyvertical/smrt-core/cookbook/tools';
import { CookbookToolError } from '@happyvertical/smrt-core/cookbook/tools';
import {
  OperationError,
  type OperationSchema,
  validateOperationInput,
} from '@happyvertical/smrt-core/operation-surface';

import { INTERNAL } from './record-sources.js';

/**
 * The app's lists and fields for a downloaded model: one lookup and one change
 * in place of eleven tools, whose definitions alone would fill its context.
 *
 * Nothing here edits. Each change goes to the app's own tool service, which
 * resolves the names, pins the app's revision and holds it for the owner.
 */
export const LISTS_DESCRIBE = 'lists.describe';
export const LISTS_CHANGE = 'lists.change';

const ACTIONS: ReadonlyMap<string, AppToolName> = new Map([
  ['add_list', 'app.addList'],
  ['rename_list', 'app.renameList'],
  ['remove_list', 'app.removeList'],
  ['add_field', 'app.addField'],
  ['rename_field', 'app.renameField'],
  ['hide_field', 'app.hideField'],
  ['show_field', 'app.showField'],
  ['remove_field', 'app.removeField'],
  ['undo', 'app.undo'],
] as const);

/** What those edits, and only those, are called in the app's history. */
const LIST_EDITS: ReadonlySet<string> = new Set([
  'create_list',
  'relabel_list',
  'remove_list',
  'add_field',
  'label_field',
  'hide_field',
  'remove_field',
]);

const KINDS = [
  'text',
  'long text',
  'number',
  'money',
  'date',
  'date-time',
  'yes/no',
  'choice',
  'link',
];
const words = { type: 'string', minLength: 1, maxLength: 200 };
const FIELD = {
  kind: { type: 'string', enum: KINDS },
  options: {
    type: 'array',
    items: words,
    maxItems: 100,
    description: 'The choices, for kind choice.',
  },
  currency: { type: 'string', pattern: '^[A-Z]{3}$' },
  linkTo: { ...words, description: 'The list to link to, for kind link.' },
};

interface FieldArgs {
  name?: string;
  kind?: string;
  options?: string[];
  currency?: string;
  linkTo?: string;
}
interface ChangeArgs extends FieldArgs {
  action: string;
  list?: string;
  field?: string;
  newName?: string;
  fields?: FieldArgs[];
}
interface AppField {
  name: string;
  label: string;
  type: string;
  hidden: boolean;
  origin: string;
  options?: string[];
}
interface AppList {
  label: string;
  origin: string;
  fields: AppField[];
}

const invalid = (message: string) => new OperationError('invalid', message);
/** A name as people write it: a model may say `deliveryDay` or `delivery_day`. */
const tidy = (name: string) => {
  const words = name
    .trim()
    .replace(/_+/g, ' ')
    .replace(/^[a-z]{2,}(?:[A-Z][a-z]+)+$/, (word) =>
      word.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`),
    );
  return words === words.toLowerCase()
    ? words.charAt(0).toUpperCase() + words.slice(1)
    : words;
};
const same = (a: string, b: string) =>
  tidy(a).toLowerCase() === tidy(b).toLowerCase();
/** The app's own spelling of a name, or the name as given. */
const known = (entries: readonly { label: string }[], name: string) =>
  entries.find(({ label }) => same(label, name))?.label ?? name.trim();

/** The fields an owner knows: not ids, a price's currency or housekeeping. */
const ownerFields = (fields: readonly AppField[]) => {
  const money = new Set(
    fields.flatMap(({ name, type }) =>
      type === 'money' ? [`${name}Currency`] : [],
    ),
  );
  return fields.filter(
    ({ name }) =>
      !INTERNAL.has(name) &&
      name !== 'displayLabel' &&
      !money.has(name) &&
      !/[a-z\d]Id$/.test(name),
  );
};

/** One field as the app's service takes it, dropping what its kind ignores. */
function fieldInput(
  field: FieldArgs,
  label: string,
  lists: readonly AppList[],
  currency?: string,
): Record<string, unknown> {
  const kind = field.kind ?? 'text';
  const options = field.options?.map((option) => option.trim()).filter(Boolean);
  return {
    label: tidy(label),
    kind,
    ...(kind === 'choice' && options?.length
      ? { options: [...new Set(options)] }
      : {}),
    ...(kind === 'money' && (field.currency ?? currency)
      ? { currency: field.currency ?? currency }
      : {}),
    ...(kind === 'link' && field.linkTo
      ? { linkTo: known(lists, field.linkTo) }
      : {}),
  };
}

/** The app tool a change means, with its arguments; throws what is missing. */
export function listChange(
  args: ChangeArgs,
  lists: readonly AppList[],
  currency?: string,
): { tool: AppToolName; args: Record<string, unknown> } {
  const tool = ACTIONS.get(args.action);
  if (!tool) throw invalid('Unknown action.');
  const need = (value: string | undefined, what: string) => {
    if (!value?.trim()) throw invalid(`${args.action} needs ${what}.`);
    return value.trim();
  };
  if (args.action === 'undo') return { tool, args: {} };
  if (args.action === 'add_list') {
    const label = tidy(
      need(args.newName ?? args.list, 'newName, the list’s name'),
    );
    const fields = (args.fields ?? []).map((field) =>
      fieldInput(
        field,
        need(field.name, 'a name for each field'),
        lists,
        currency,
      ),
    );
    // Every record needs a name to show it by. Another text field, such as a
    // location, would otherwise be where the names end up.
    const names = ({ kind, label: field }: Record<string, unknown>) =>
      kind === 'text' &&
      (/\b(name|title|subject)\b/i.test(String(field)) ||
        label.toLowerCase().startsWith(String(field).toLowerCase()));
    if (!fields.some(names)) fields.unshift({ label: 'Name', kind: 'text' });
    return {
      tool,
      args: {
        label,
        fields,
        nameField: fields.find(names)?.label,
      },
    };
  }
  const list = known(lists, need(args.list, 'list'));
  if (args.action === 'remove_list') return { tool, args: { list } };
  if (args.action === 'rename_list')
    return { tool, args: { list, label: tidy(need(args.newName, 'newName')) } };
  if (args.action === 'add_field') {
    const label = need(args.field ?? args.newName, 'field, its name');
    if (!args.kind) throw invalid(`add_field needs kind: ${KINDS.join(', ')}.`);
    if (args.kind === 'link') need(args.linkTo, 'linkTo, the list to link to');
    return {
      tool,
      args: { list, ...fieldInput(args, label, lists, currency) },
    };
  }
  const field = known(
    lists.find(({ label }) => label === list)?.fields ?? [],
    need(args.field, 'field'),
  );
  return {
    tool,
    args: {
      list,
      field,
      ...(args.action === 'rename_field'
        ? { label: tidy(need(args.newName, 'newName')) }
        : {}),
    },
  };
}

/** A question from the app's service, as one sentence the model can act on. */
function asked({ summary, candidates }: CookbookToolResult): string {
  const labels = (Array.isArray(candidates) ? candidates : []).flatMap(
    (candidate: { label?: unknown }) =>
      typeof candidate?.label === 'string' ? [candidate.label] : [],
  );
  return labels.length
    ? `${summary} There are: ${labels.join(', ')}.`
    : summary;
}

const kindOf = ({ kind, options, currency, linkTo }: Record<string, unknown>) =>
  `${String(kind).charAt(0).toUpperCase()}${String(kind).slice(1)}${
    Array.isArray(options)
      ? `: ${options.join(', ')}`
      : currency
        ? ` (${currency})`
        : linkTo
          ? ` to ${linkTo}`
          : ''
  }`;

/** What a held change to the lists would do, as rows the owner can check. */
export function listChangeDetails(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  summary: string,
): { label: string; value: string }[] {
  const row = (label: string, value: unknown) =>
    value === undefined ? [] : [{ label, value: String(value) }];
  if (tool === 'app.undo')
    return row(
      'Change to reverse',
      summary.replace(/^.*?Undid change \d+: /, ''),
    );
  if (tool === 'app.addList')
    return [
      ...row('New list', args.label),
      ...((args.fields ?? []) as Record<string, unknown>[]).flatMap((field) =>
        row(`Field: ${field.label}`, kindOf(field)),
      ),
    ];
  if (!tool.startsWith('app.')) return [];
  return [
    ...row('List', args.list),
    ...row('Field', args.field ?? (args.kind ? args.label : undefined)),
    ...(args.kind ? row('Kind', kindOf(args)) : row('New name', args.label)),
    ...(/^app\.(remove|hide)/.test(tool) ? row('Existing data', 'Kept') : []),
  ];
}

export async function createListTools(input: {
  service: Pick<CookbookToolService, 'list' | 'invoke'>;
  context: CookbookToolContext;
  /** The currency for a money field that names none. */
  currency?: () => Promise<string | undefined>;
  /** Runs a call as this person, so the app can replay it once approved. */
  capture<T>(
    tool: AppToolName,
    permissions: readonly string[],
    work: () => Promise<T>,
  ): Promise<T>;
}): Promise<PrincipalTool[]> {
  const { service, context } = input;
  const permitted = new Set(
    (await service.list(context)).map(({ name }) => name as string),
  );
  if (!permitted.has('app.describe')) return [];
  const actions = [...ACTIONS].flatMap(([action, tool]) =>
    permitted.has(tool) && (action !== 'undo' || permitted.has('app.history'))
      ? [action]
      : [],
  );
  const describe = async () => {
    const { revision, lists } = await service.invoke(
      'app.describe',
      {},
      context,
    );
    return { revision: Number(revision), lists: lists as AppList[] };
  };
  /**
   * The app keeps one history for lists, recipes and templates, and undo
   * reverses its newest change whatever that was. The approval pins the
   * revision, so what is newest now is what an approval would reverse.
   */
  const assertUndoesListChange = async (expected: number) => {
    const { revision, changes } = await service.invoke(
      'app.history',
      {},
      context,
    );
    const rows = changes as {
      revision: number;
      status: string;
      undoes?: number;
      change: { type: string };
    }[];
    const undone = new Set(
      rows.flatMap((row) => (row.status === 'abandoned' ? [] : [row.undoes])),
    );
    const last = [...rows]
      .reverse()
      .find(
        (row) =>
          row.status === 'applied' &&
          row.undoes === undefined &&
          !undone.has(row.revision),
      );
    if (revision !== expected)
      throw invalid('The app just changed. Ask for this again.');
    if (last && !LIST_EDITS.has(last.change.type))
      throw invalid(
        'The last change was not to a list or field, so it cannot be undone here. The owner can undo it in Change history.',
      );
  };
  const define = (
    slug: string,
    description: string,
    properties: Record<string, unknown>,
    required: string[] = [],
  ) => ({
    slug,
    aiTool: {
      type: 'function' as const,
      function: {
        name: slug.replace('.', '_'),
        description,
        parameters: {
          type: 'object',
          properties,
          required,
          additionalProperties: false,
        },
      },
    },
  });
  const lookup: PrincipalTool = {
    ...define(
      LISTS_DESCRIBE,
      'The fields of one of the app’s lists, hidden ones included. Leave list out for the names of all lists.',
      { list: words },
    ),
    async execute({ run, args }) {
      run.assertToolAllowed(LISTS_DESCRIBE);
      const { lists } = await describe();
      if (typeof args.list !== 'string')
        return { lists: lists.map(({ label }) => label) };
      const name = args.list;
      const list = lists.find(({ label }) => same(label, name));
      if (!list)
        throw invalid(
          `There is no list called ${name}. There are: ${lists.map(({ label }) => label).join(', ')}.`,
        );
      return {
        list: list.label,
        fields: ownerFields(list.fields).map(
          ({ label, type, hidden, options }) => ({
            name: label,
            kind: type,
            ...(options ? { options } : {}),
            ...(hidden ? { hidden } : {}),
          }),
        ),
      };
    },
  };
  if (!actions.length) return [lookup];
  const shape = define(
    LISTS_CHANGE,
    'Change the app’s lists or their fields, not the records in them. A field is a column on every record. add_list takes newName and fields. add_field takes list, field and kind. Use kind date unless the time of day matters. Renaming takes newName. undo reverses the last such change.',
    {
      action: { type: 'string', enum: actions },
      list: words,
      field: words,
      newName: words,
      ...FIELD,
      fields: {
        type: 'array',
        maxItems: 50,
        items: {
          type: 'object',
          properties: { name: words, ...FIELD },
          required: ['name', 'kind'],
          additionalProperties: false,
        },
      },
    },
    ['action'],
  );
  // Each request pins the app as it is, so a second one could never apply.
  let waiting = false;
  const change: ApprovingPrincipalTool = {
    ...shape,
    async requestApproval({ callId, args, permissions }) {
      if (waiting)
        throw invalid(
          'One change to the lists at a time. The first is waiting for the owner; ask for the next once it is done.',
        );
      const problem = validateOperationInput(
        shape.aiTool.function.parameters as unknown as OperationSchema,
        args,
      );
      if (problem) throw invalid(problem);
      const { revision, lists } = await describe();
      const wanted = args as unknown as ChangeArgs;
      const money = [wanted, ...(wanted.fields ?? [])].some(
        ({ kind, currency }) => kind === 'money' && !currency,
      );
      const { tool, args: change } = listChange(
        wanted,
        lists,
        money ? await input.currency?.() : undefined,
      );
      if (tool === 'app.undo') await assertUndoesListChange(revision);
      let result: CookbookToolResult;
      try {
        result = await input.capture(tool, permissions, () =>
          service.invoke(
            tool,
            { ...change, expectedRevision: revision },
            context,
          ),
        );
      } catch (error) {
        if (error instanceof CookbookToolError)
          throw invalid(error.publicMessage);
        throw error;
      }
      if (result.status !== 'approval_required') {
        if (result.status === 'ok')
          // The host holds every change made here; one that ran is a fault.
          throw new Error('A list change ran without the owner’s approval');
        // A name no list here has belongs to a part that is not in use.
        const hidden =
          result.status === 'collision' &&
          tool === 'app.addList' &&
          !lists.some(({ label }) => same(label, String(change.label)));
        throw invalid(
          hidden
            ? `The app already has its own ${change.label} list, which is not turned on. Do not add another. Tell the owner they can turn it on in Settings, with Review app setup again.`
            : asked(result),
        );
      }
      waiting = true;
      return {
        id: String(result.approvalId),
        tool,
        callId,
        summary: result.summary,
      };
    },
    // Only the approval's own replay changes anything.
    async execute() {
      throw new Error('A list change needs the owner’s approval');
    },
  };
  return [lookup, change];
}
