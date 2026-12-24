import { MINOR_UNITS_HINT } from '@happyvertical/smrt-chat';
import type {
  LocalChatMessage,
  LocalChatTool,
} from '@happyvertical/smrt-desktop/local-inference';

import { currencyDigits } from './record-tools.js';

/**
 * Request shaping for a downloaded model, which has a small context (8,192
 * tokens on a Mac with little memory) and follows the examples in front of it.
 */

/** Bytes of tool definitions offered: under half of the smallest context. */
export const LOCAL_TOOL_BYTES = 12_000;
/** Characters of one tool result shown to the model, at the smallest context. */
export const LOCAL_RESULT_CHARS = 3_000;
const SMALLEST_CONTEXT = 8_192;

/** The same shares of the context the model really has on this computer. */
export function localRoom(contextTokens: number = SMALLEST_CONTEXT) {
  const share = Math.max(1, contextTokens / SMALLEST_CONTEXT);
  return {
    toolBytes: Math.floor(LOCAL_TOOL_BYTES * share),
    resultChars: Math.floor(LOCAL_RESULT_CHARS * share),
  };
}
const SHORT_RESULT_CHARS = 400;
const NOTE_CHARS = 300;
const LAST_ANSWER_CHARS = 1_000;
const NOTES = 8;

/** Schema keywords the app checks itself and the model does not need. */
const UNUSED_KEYWORDS = new Set([
  '$schema',
  'additionalProperties',
  'default',
  'examples',
  'maxItems',
  'maxLength',
  'minItems',
  'minLength',
  'title',
]);

function compactSchema(value: unknown, describe: boolean): unknown {
  if (Array.isArray(value))
    return value.map((entry) => compactSchema(entry, describe));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) => {
      if (UNUSED_KEYWORDS.has(key) || (!describe && key === 'description'))
        return [];
      // The keys here are field names, never keywords.
      if (key === 'properties' && entry && typeof entry === 'object')
        return [
          [
            key,
            Object.fromEntries(
              Object.entries(entry).map(([name, schema]) => [
                name,
                compactSchema(schema, describe),
              ]),
            ),
          ],
        ];
      return [[key, compactSchema(entry, describe)]];
    }),
  );
}

/** The words in a text, singular, so that "supplier" finds `suppliers_delete`. */
const wordsOf = (text: string) =>
  new Set(
    (text.toLowerCase().match(/\p{L}{3,}/gu) ?? []).map((word) =>
      word.replace(/ies$/, 'y').replace(/(?<=ss|x|ch|sh)es$|(?<!s)s$/, ''),
    ),
  );

const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

/**
 * The tools that fit, in their own order. Field descriptions go first when
 * room is short, one tool at a time, then removals, then other changes. Lookups
 * keep both longest: without its descriptions a report counts records where the
 * question was about money. Each list has its own tools, so with many lists the
 * ones the owner is talking about go before the rest.
 */
export function fitLocalTools(
  tools: readonly LocalChatTool[],
  isRead: (name: string) => boolean,
  maxBytes: number = LOCAL_TOOL_BYTES,
  about = '',
): LocalChatTool[] {
  const said = wordsOf(about);
  const compact = (tool: LocalChatTool, describe: boolean) => ({
    ...tool,
    parameters: compactSchema(tool.parameters ?? {}, describe) as Record<
      string,
      unknown
    >,
  });
  const rank = ({ name }: LocalChatTool) =>
    isRead(name)
      ? 0
      : [...wordsOf(name.replace(/_(?:create|update|delete)$/, ''))].some(
            (word) => said.has(word),
          )
        ? 1
        : /_delete$/.test(name)
          ? 3
          : 2;
  const offered = tools.map((tool) => compact(tool, true));
  const order = tools
    .map((tool, index) => ({ index, rank: rank(tool) }))
    .sort((a, b) => a.rank - b.rank);
  let total = size(offered);
  for (const { index } of [...order].reverse()) {
    if (total <= maxBytes) return offered;
    const bare = compact(tools[index], false);
    total += size(bare) - size(offered[index]);
    offered[index] = bare;
  }
  if (total <= maxBytes) return offered;
  const kept = new Set<number>();
  let used = 2;
  for (const { index } of order) {
    const bytes = size(offered[index]) + 1;
    if (used + bytes > maxBytes) continue;
    used += bytes;
    kept.add(index);
  }
  return offered.filter((_, index) => kept.has(index));
}

type Schema = {
  description?: string;
  default?: unknown;
  properties?: Record<string, Schema>;
  items?: Schema;
};
// A field may itself be called "description", so this need not be a text.
const isMinorUnits = (schema?: Schema) =>
  typeof schema?.description === 'string' &&
  schema.description.includes(MINOR_UNITS_HINT);

/** The same tool, taking amounts as people say them: 12.50, not 1250. */
export function withPlainAmounts<T extends { parameters?: unknown }>(
  tool: T,
): T {
  const plain = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(plain);
    if (!value || typeof value !== 'object') return value;
    if (isMinorUnits(value as Schema))
      return {
        ...value,
        type: 'number',
        description: 'An amount of money, such as 12.50 or 500.',
      };
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => {
        const usual = (entry as Schema | null)?.default;
        return [
          key,
          /currency$/i.test(key) && typeof usual === 'string'
            ? {
                ...entry,
                description: `Leave out, unless the owner names a currency other than ${usual}.`,
              }
            : plain(entry),
        ];
      }),
    );
  };
  return { ...tool, parameters: plain(tool.parameters) };
}

/**
 * Turns a call's amounts into the minor units the app stores, or back. A small
 * model told to send cents still sends 500 for 500 dollars, so the app does it.
 */
export function convertAmounts(
  parameters: unknown,
  json: string,
  to: 'minor' | 'plain',
  /** The record being changed, for the currency it already has. */
  saved?: Readonly<Record<string, unknown>>,
): string {
  let args: unknown;
  try {
    args = JSON.parse(json);
  } catch {
    return json;
  }
  const top = (args ?? {}) as Record<string, unknown>;
  const walk = (schema: Schema | undefined, value: unknown): unknown => {
    if (Array.isArray(value))
      return value.map((entry) => walk(schema?.items, entry));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => {
        const field = schema?.properties?.[key];
        if (!isMinorUnits(field)) return [key, walk(field, entry)];
        const amount =
          typeof entry === 'string' && entry.trim() ? Number(entry) : entry;
        if (typeof amount !== 'number' || !Number.isFinite(amount))
          return [key, entry];
        // Left out, the currency is the record's own, else the usual one.
        const beside = (name: string) =>
          top[name] ??
          (saved?.[name] || undefined) ??
          (parameters as Schema | undefined)?.properties?.[name]?.default;
        const digits = currencyDigits(
          beside(`${key}Currency`) ?? beside('currency') ?? 'USD',
        );
        return [
          key,
          to === 'minor'
            ? // Through text: 1.005 * 100 is not 100.5.
              Math.round(Number(`${amount}e${digits}`))
            : amount / 10 ** digits,
        ];
      }),
    );
  };
  return JSON.stringify(walk(parameters as Schema, args));
}

/**
 * A change's result with its amounts as the model gave them. Shown the stored
 * 50000 after it saved 500, a small model tells the owner about both.
 */
export function plainResult(parameters: unknown, content: string): string {
  const money = new Set<string>();
  const collect = (schema: Schema | undefined) => {
    for (const [key, field] of Object.entries(schema?.properties ?? {})) {
      if (isMinorUnits(field)) money.add(key);
      collect(field);
      collect(field?.items);
    }
  };
  collect(parameters as Schema | undefined);
  if (!money.size) return content;
  const usual = (parameters as Schema).properties ?? {};
  const walk = (value: unknown, currency: unknown): unknown => {
    if (Array.isArray(value))
      return value.map((entry) => walk(entry, currency));
    if (!value || typeof value !== 'object') return value;
    const row = value as Record<string, unknown>;
    const own = row.currency || currency;
    return Object.fromEntries(
      Object.entries(row).map(([key, entry]) => {
        if (!money.has(key) || typeof entry !== 'number')
          return [key, walk(entry, own)];
        const code =
          row[`${key}Currency`] ||
          own ||
          usual[`${key}Currency`]?.default ||
          usual.currency?.default ||
          'USD';
        return [key, entry / 10 ** currencyDigits(code)];
      }),
    );
  };
  try {
    return JSON.stringify(walk(JSON.parse(content), undefined));
  } catch {
    return content;
  }
}

/** The record a call changes whose own currency decides what its amounts mean. */
export function amountsRecord(
  parameters: unknown,
  json: string,
): string | undefined {
  try {
    const args = JSON.parse(json) as Record<string, unknown> | null;
    const fields = (parameters as Schema | undefined)?.properties ?? {};
    return typeof args?.id === 'string' &&
      Object.keys(args).some(
        (key) =>
          isMinorUnits(fields[key]) &&
          !args[`${key}Currency`] &&
          !args.currency,
      )
      ? args.id
      : undefined;
  } catch {
    return undefined;
  }
}

/** Bookkeeping that costs room and answers nothing. */
const NOISE = new Set([
  'context',
  'created_at',
  'createdAt',
  'slug',
  'tenant_id',
  'tenantId',
  'updated_at',
  'updatedAt',
]);

function withoutNoise(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNoise);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) =>
      NOISE.has(key) || entry === null || entry === ''
        ? []
        : [[key, withoutNoise(entry)]],
    ),
  );
}

/**
 * The app's description of its lists, a line of fields for each. Every list is
 * named, the person's own first: a model that is not shown the one it was asked
 * about makes up an address for it. The tools take the names shown here.
 */
function briefLists(value: unknown, maxChars: number): unknown {
  const described = value as { lists?: unknown } | null;
  if (!Array.isArray(described?.lists)) return value;
  const lists = described.lists as Record<string, unknown>[];
  if (lists.some((list) => !list?.label || !Array.isArray(list.fields)))
    return value;
  const own = (list: Record<string, unknown>) =>
    Number(list.origin !== 'pre-built');
  const names = lists.map(({ label }) => ({ list: label }));
  let room = maxChars - JSON.stringify({ ...described, lists: names }).length;
  return {
    ...described,
    lists: [...lists]
      .sort((a, b) => own(b) - own(a))
      .map(({ label, fields }) => {
        const line = (fields as Record<string, unknown>[])
          .filter((field) => !/ Id$/.test(String(field.label)))
          .map(({ label: name, type, options, hidden }) => {
            const about = [
              type === 'text' ? '' : String(type),
              Array.isArray(options) ? options.join('/') : '',
              hidden ? 'hidden' : '',
            ].filter(Boolean);
            return `${name}${about.length ? ` (${about.join(', ')})` : ''}`;
          })
          .join(', ');
        room -= JSON.stringify(line).length + 10;
        return { list: label, ...(room > 0 ? { fields: line } : {}) };
      }),
  };
}

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}… (cut short)` : text;

/** Whole rows while they fit, then how many are missing. */
export function localToolResult(
  content: string,
  maxChars: number = LOCAL_RESULT_CHARS,
): string {
  let value: unknown;
  try {
    value = briefLists(withoutNoise(JSON.parse(content)), maxChars);
  } catch {
    return cut(content, maxChars);
  }
  const text = JSON.stringify(value);
  if (text.length <= maxChars) return text;
  const entries =
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.entries(value)
      : [];
  const [field, rows] = Array.isArray(value)
    ? ['rows', value as unknown[]]
    : (entries.find((entry): entry is [string, unknown[]] =>
        Array.isArray(entry[1]),
      ) ?? []);
  if (!field || !rows) return cut(text, maxChars);
  const rest = Object.fromEntries(entries.filter(([key]) => key !== field));
  const shown: unknown[] = [];
  let used = JSON.stringify(rest).length + 120;
  for (const row of rows) {
    used += JSON.stringify(row).length + 1;
    if (used > maxChars) break;
    shown.push(row);
  }
  if (!shown.length) return cut(text, maxChars);
  return JSON.stringify({
    ...rest,
    [field]: shown,
    notShown: rows.length - shown.length,
    note: 'More rows exist. Say so, or narrow the lookup.',
  });
}

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const SHOWN_ID = new RegExp(
  `\\s*(?:\\(\\s*(?:id:?\\s*)?${UUID}\\s*\\)|(?:,\\s*)?(?:with|under)\\s+(?:the\\s+)?id:?\\s+${UUID})`,
  'gi',
);
/** An answer without the record ids a small model sometimes recites. */
export const localAnswer = (text: string) => text.replace(SHOWN_ID, '');

type Line = Record<string, unknown>;
interface Report {
  list: string;
  from?: string;
  to?: string;
  rows: Line[];
  overall?: Line[];
  rowsNotShown?: number;
}
const isMeasure = (key: string) =>
  key === 'count' || /^(sum|average|min|max) /.test(key);
/** "2026-07" as people say it. */
const said = (value: unknown) => {
  const text = String(value);
  const month = /^(\d{4})-(\d{2})$/.exec(text);
  return month
    ? new Date(Date.UTC(+month[1], +month[2] - 1)).toLocaleDateString('en', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : text;
};
const labelOf = (line: Line) =>
  Object.entries(line)
    .filter(([key]) => !isMeasure(key))
    .map(([, value]) => said(value));

const WORDS: Record<string, string> = {
  average: 'average',
  min: 'lowest',
  max: 'highest',
};

/** A report in the app's own words, so no figure passes through the model. */
function writtenReport(report: Report): string {
  const write = (line: Line, total = false) => {
    const measures = Object.entries(line).filter(([key]) => isMeasure(key));
    const counted = measures.find(([key]) => key === 'count')?.[1];
    const values = measures
      .filter(([key]) => key !== 'count')
      .map(([key, value]) =>
        key.startsWith('sum ')
          ? said(value)
          : `${WORDS[key.split(' ')[0]]} ${said(value)}`,
      );
    const number =
      counted === undefined
        ? ''
        : `${said(counted)} ${counted === 1 ? 'record' : 'records'}`;
    // "Honey, jar 500g: 35 jar 500g" says the unit twice.
    const name = [...(total ? ['Total'] : []), ...labelOf(line)].filter(
      (label) => !values.some((value) => value.endsWith(` ${label}`)),
    );
    return `- ${name.join(', ') || 'Total'}: ${
      values.length ? `${values.join(', ')}${number && ` (${number})`}` : number
    }`;
  };
  const days =
    report.from && report.to
      ? `, ${report.from} to ${report.to}`
      : report.from
        ? `, from ${report.from}`
        : report.to
          ? `, up to ${report.to}`
          : '';
  return [
    `${report.list}${days}:`,
    ...report.rows.map((line) => write(line)),
    ...(report.rowsNotShown ? [`- ${report.rowsNotShown} more not shown`] : []),
    ...(report.overall ?? []).map((line) => write(line, true)),
  ].join('\n');
}

const MONTHS =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const DATES = new RegExp(
  `\\d{4}-\\d{2}(?:-\\d{2})?|(?:\\d{1,2}\\s+)?\\b(?:${MONTHS})\\b\\.?(?:\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?!\\.\\d))?(?:,?\\s+\\d{4})?|\\b(?:19|20)\\d{2}\\b(?![.,]\\d)`,
  'gi',
);
const figuresIn = (text: string) =>
  (text.replace(DATES, ' ').match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((figure) =>
    Number(figure.replaceAll(',', '')),
  );

/**
 * An answer whose figures all came from this exchange's lookups. A small model
 * can miscopy a figure or put it beside the wrong name, so a list of figures
 * is written by the app, and so is any answer that does not match.
 */
export function checkedAnswer(
  text: string,
  messages: readonly ReplayedMessage[],
): string {
  const start = messages.map(({ role }) => role).lastIndexOf('user');
  const results = messages.slice(start + 1).flatMap(({ role, content }) => {
    if (role !== 'tool' || typeof content !== 'string') return [];
    try {
      return [JSON.parse(content) as unknown];
    } catch {
      return [];
    }
  });
  if (!results.length) return text;
  const report = results
    .filter(
      (result): result is Report =>
        !!result &&
        typeof result === 'object' &&
        'list' in result &&
        'rows' in result &&
        Array.isArray(result.rows) &&
        result.rows.length > 0,
    )
    .at(-1);
  const asked = start < 0 ? '' : String(messages[start].content);
  const known = new Set(figuresIn(`${JSON.stringify(results)} ${asked}`));
  const stated = figuresIn(text);
  // Small whole numbers are mostly counts of what is listed, or days.
  const unknown = stated.some(
    (figure) =>
      !known.has(figure) && !(Number.isInteger(figure) && figure < 10),
  );
  if (!report)
    return unknown
      ? `${text}\n\nI could not match every figure here to your records. Please check them on the page.`
      : text;
  const answer = text.toLowerCase();
  const measuresOf = (line: Line) =>
    Object.entries(line).flatMap(([key, value]) =>
      isMeasure(key) ? figuresIn(String(value)) : [],
    );
  const totals = new Set((report.overall ?? []).flatMap(measuresOf));
  const amounts = stated.filter((figure) =>
    report.rows.some((line) => measuresOf(line).includes(figure)),
  );
  const named = report.rows.filter((line) =>
    labelOf(line).some((label) => answer.includes(label.toLowerCase())),
  );
  // Safe to repeat: only totals and no name, or one name with its own figures.
  const [only] = named;
  const kept =
    named.length === 0
      ? amounts.every((figure) => totals.has(figure)) ||
        report.rows.length === 1
      : named.length === 1 &&
        amounts.every((figure) => measuresOf(only).includes(figure)) &&
        (amounts.length > 0 || !stated.some((figure) => totals.has(figure)));
  return unknown || (stated.length > 0 && !kept) ? writtenReport(report) : text;
}

export interface ReplayedMessage {
  role: string;
  content: unknown;
  // biome-ignore lint/style/useNamingConvention: the AI client's own field
  tool_calls?: {
    id: string;
    function: { name: string; arguments: string };
  }[];
  // biome-ignore lint/style/useNamingConvention: the AI client's own field
  tool_call_id?: string;
}

/**
 * The current exchange as messages, and everything before it as notes. Chat
 * replays earlier turns without their tool calls; given those as examples, a
 * small model learns to answer "Added" without calling anything.
 */
export function localConversation(
  messages: readonly ReplayedMessage[],
  options: { notes?: boolean; short?: boolean; resultChars?: number } = {},
): { messages: LocalChatMessage[]; latest: string } | null {
  if (messages.some((message) => typeof message.content !== 'string'))
    return null;
  const text = (message: ReplayedMessage) => message.content as string;
  const system = messages.filter(({ role }) => role === 'system').map(text);
  const talk = messages.filter(({ role }) => role !== 'system');
  // Stored turns hold no tool messages, so the first one is this exchange's.
  const firstTool = talk.findIndex(
    ({ role, tool_calls }) => role === 'tool' || tool_calls?.length,
  );
  const start = talk
    .slice(0, firstTool < 0 ? undefined : firstTool)
    .map(({ role }) => role)
    .lastIndexOf('user');
  if (start < 0) return null;
  const earlier = talk
    .slice(0, start)
    .filter(({ role }) => role === 'user' || role === 'assistant')
    .slice(-NOTES);
  const lastAnswer = earlier.map(({ role }) => role).lastIndexOf('assistant');
  const notes = earlier.flatMap((message, index) =>
    message.role === 'user'
      ? [`Owner: ${cut(text(message), NOTE_CHARS)}`]
      : index === lastAnswer
        ? [`You: ${cut(text(message), LAST_ANSWER_CHARS)}`]
        : [],
  );
  if (notes.length && options.notes !== false)
    system.push(
      `Earlier in this chat, for reference only. A change mentioned here may not have been saved: call the tool for each new request, and look a record up again before you say anything about it.\n${notes.join('\n')}`,
    );
  const current = talk.slice(start);
  const asked = new Set<string>();
  const exchange = current.map((message): LocalChatMessage | null => {
    if (message.role === 'tool') {
      if (!message.tool_call_id || !asked.has(message.tool_call_id))
        return null;
      return {
        role: 'tool',
        toolCallId: message.tool_call_id,
        content: localToolResult(
          text(message),
          options.short
            ? SHORT_RESULT_CHARS
            : (options.resultChars ?? LOCAL_RESULT_CHARS),
        ),
      };
    }
    if (message.role === 'user')
      return { role: 'user', content: text(message) };
    if (message.role !== 'assistant') return null;
    const toolCalls = (message.tool_calls ?? []).map((call) => {
      asked.add(call.id);
      return {
        id: call.id,
        name: call.function.name,
        arguments: call.function.arguments,
      };
    });
    return {
      role: 'assistant',
      content: text(message),
      ...(toolCalls.length ? { toolCalls } : {}),
    };
  });
  if (exchange.some((message) => !message)) return null;
  return {
    latest: text(current[0]),
    messages: [
      { role: 'system', content: system.join('\n\n') },
      ...(exchange as LocalChatMessage[]),
    ],
  };
}

/** What a model on this computer is told. `today` is the owner's local date. */
export const localRecordsPrompt = (
  today: string,
  facts: {
    now?: string;
    currency?: string;
    recordingOff?: boolean;
    /** It may propose changes to the lists and fields themselves. */
    lists?: boolean;
    /** It may also turn recipes on or off and apply templates. */
    recipes?: boolean;
    /** Some of its changes are saved without asking. */
    direct?: boolean;
    /** The app has Help it can search. */
    help?: boolean;
  } = {},
) =>
  `You help the owner with their business records in this app. Today is ${today}.
- Look records up with the tools before you state any figure, name or detail. Never guess one.
- A question, or asking what you think, only needs looking up. Change something only when the owner tells you to.
- Ids come only from a tool result. To change, remove or use a record, find it first, then use its id.
- For totals, counts, averages, best, worst or a period, use records_report and repeat its figures exactly. Never add figures up yourself.
- The best customers or products are the ones that brought in the most money, so sum the amount. Count only for how many or how often.
- If a filter finds nothing, look again without the filter.
- Call the tool for a change as soon as you have what it needs. ${
    facts.direct
      ? 'The app saves some changes at once and asks the owner to approve others, so do not ask first in words. Say a change is saved only when its result says so.'
      : 'The app then asks the owner to approve it, so do not ask first in words, and never say a change is saved.'
  }
- Fill in only what the owner told you. Leave every other field out, above all dates and amounts.
- For operationId make up a short unique text. For effectiveAt use ${facts.now ?? `${today}T12:00:00Z`}, unless the owner gives a date.
- If something is missing or several records match, ask the owner one short question.
- If no tool fits, say so. The owner can do it on its page in the app. ${
    facts.lists
      ? `${
          facts.recipes
            ? 'To turn a recipe on or off or apply a template, search for it first, then use its tool.'
            : 'You cannot turn recipes on or off; the owner can do that in Settings.'
        }
- A field is a column every record in a list has, such as Phone. To add, rename, hide, show or remove a list or a field, use lists_change, one change at a time. To fill in or correct one record, change that record instead.`
      : 'You cannot add or change lists, fields or recipes; the owner can do that in Settings.'
  }
${
  facts.currency
    ? `- Prices are in ${facts.currency} unless the owner names another currency.\n`
    : ''
}${
  facts.recordingOff
    ? '- You can look up stock and sales but not record new ones yet: recording is off. If asked to record stock, a sale or a delivery, tell the owner to open Operations and choose "Turn on recording", then ask again.\n'
    : ''
}${
  facts.help
    ? '- If the owner asks how to use the app, look it up with manual_search and answer only from what it finds.\n'
    : ''
}Answer briefly in plain words. Do not show ids or tool names.`;
