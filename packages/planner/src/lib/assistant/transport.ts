import {
  ASSISTANT_QUESTION_KIND,
  type AssistantAnswerQuestionInput,
  type AssistantMessage,
  type AssistantQuestion,
  type AssistantQuestionAnswer,
  type AssistantSendMessageInput,
  type AssistantSendMessageResult,
  type AssistantThreadSummary,
  type AssistantTransport,
  matchAssistantQuestionText,
  validateAssistantQuestionAnswer,
} from '@happyvertical/smrt-chat/svelte';
import { resolveRuntimeReportTimeRange } from '@happyvertical/smrt-reports/spec';
import { applySampleContext } from '../data/sample-context.ts';
import { formatPlannerReceipt } from '../i18n/receipts.js';
import { plannerErrorMessage, renderPlannerMessage } from '../i18n/stock.js';
import {
  english,
  type PlannerMessageReference,
  type PlannerPresenter,
  type PlannerTranslate,
} from '../i18n/translate.js';
import {
  createSliceController,
  type PlannerController,
} from '../planner/commands/index.ts';
import type { CommandResult } from '../planner/commands/types.ts';
import type { Recipe } from '../recipes/types.ts';
import {
  mergeReportIntent,
  presentReportTemplate,
  type ReportFollowUp,
  type ReportFollowUpOption,
  type ReportIntent,
  sourceFollowUp,
  whichSourceQuestion,
} from '../reports/intent.ts';
import type { PlannerReports } from '../reports/store.ts';
import type { ThemeSetting } from '../theme/theme.ts';
import {
  type AppliedChange,
  buildResponseSchema,
  describeChange,
  parseChange,
  type RecipeStore,
  type SettingsStore,
  type ThemeStore,
} from './change.ts';
import { appliedCoaching } from './coaching.ts';
import { buildMatchIndex, matchText } from './match.ts';
import type { OfferRef } from './offers.svelte.ts';
import {
  buildSystemPrompt,
  type CookbookBrief,
  REPORTS_RECIPE,
} from './prompt.ts';
import type { ThemeUndoRef } from './theme-undo.svelte.ts';

/** The slice of `@happyvertical/ai`'s provider the transport uses. */
export interface ChatModel {
  message(
    text: string,
    options?: {
      history?: { role: 'system' | 'user' | 'assistant'; content: string }[];
      responseSchema?: Record<string, unknown> | string;
      temperature?: number;
      maxTokens?: number;
      signal?: AbortSignal;
    },
  ): Promise<string>;
}

export interface PlannerHostTurn {
  userMessage: AssistantMessage;
  conversation: AssistantMessage[];
  signal: AbortSignal;
}
/** A trusted host callback, never a model tool or a restored-history event. */
export type PlannerHostTurnHandler = (
  turn: PlannerHostTurn,
) => Promise<{ content: string } | null>;

export interface BrowserTransportOptions {
  hostTurn?: (turn: PlannerHostTurn) => Promise<{ content: string } | null>;
  conversationStorage?: Storage | null;
  /** The loaded model; null until the visitor has downloaded one. */
  model: () => ChatModel | null;
  store: RecipeStore;
  recipes: readonly Recipe[];
  /** Cookbooks the assistant may offer (id, name, summary). */
  cookbooks?: readonly CookbookBrief[] | (() => readonly CookbookBrief[]);
  /** Proposes a cookbook; the person's click applies it. Null: already pending. */
  offers?: {
    offer(cookbookId: string): OfferRef | null;
    /** True when a cookbook is applied or pending; omit to never back up. */
    engaged?(): boolean;
  };
  /** The app settings the assistant may read and change. */
  settings?: SettingsStore;
  /** The app theme the assistant may change; each change can be undone. */
  theme?: ThemeStore;
  themeUndos?: {
    record(
      previous: ThemeSetting | undefined,
      commandUndoId?: string,
    ): ThemeUndoRef;
  };
  /**
   * The planner controller every change goes through. Omitted, one is made
   * over `store`, `settings` and `theme`, so the assistant needs no more than
   * it did before; the app passes its own so manual edits and the assistant
   * share one Undo history and one snapshot.
   */
  controller?: PlannerController;
  /**
   * Apply `commands` a reply carries, through the controller. Only for a
   * server the host chose (host mode); a local or bring-your-own model's
   * reply is held to the schema's recipes, settings and theme.
   */
  acceptCommands?: boolean | (() => boolean);
  /** Said when `model()` is null; the default asks for a download. */
  unavailable?: string | (() => string);
  /** Optional key for a planner-authored unavailable notice; custom messages have none. */
  unavailableMessageKey?: string | (() => string);
  now?: () => number;
  /** Called with each reply the model produced (not errors), e.g. to read it aloud. */
  onReply?: (text: string) => void;
  /** Native read-aloud can present the same authored reply as the dock. */
  onReplyPresentation?: (text: string, present: PlannerPresenter) => void;
  /**
   * The menu sections the assistant may open (`focus` with a `section`):
   * only where the running app navigates to them. Omitted or empty, the
   * assistant cannot navigate and the schema has no `open`.
   */
  menu?: () => readonly { id: string; label: string }[];
  /**
   * Runtime reports over the app's sample data (#4100). With it the model may
   * answer a report request with a `report` intent, which the transport turns
   * into smrt-reports' `reports.runtime.*` steps: sources, define (preview),
   * run; the person's approval saves. Null or omitted: no report building.
   */
  reports?: () => PlannerReports | null;
}

export interface PlannerConversationSeed {
  /** Stable host handoff id. A repeated seed does nothing. */
  id: string;
  messages: readonly { role: 'user' | 'assistant'; content: string }[];
}

interface ReportDescriptionPresentation {
  specHash: string;
  present: PlannerPresenter;
}

interface PlannerTurnReply {
  reportDescription?: ReportDescriptionPresentation;
  content: string;
  refs?: unknown;
  localization?: PlannerMessageReference;
  present?: PlannerPresenter;
}

export interface BrowserAssistantTransport extends AssistantTransport {
  /** Sidecar registered only for an authored tool message, preserved across owned transcript clones by message ID plus validated spec hash. */
  presentReportDescription?(
    messageId: string | undefined,
    specHash: string,
    t: PlannerTranslate,
    locale: string,
  ): string | undefined;
  /** Present only explicitly authored interface messages; model/user text stays verbatim. */
  presentMessage?(
    message: Pick<AssistantMessage, 'id' | 'content' | 'toolCallData'>,
    t: PlannerTranslate,
    locale?: string,
  ): string;
  /** The actual native thread, without the inference wire's history limits. */
  conversation(): AssistantMessage[];
  /** Observe cloned transcript snapshots, including tool outcomes and busy changes. */
  subscribeConversation(
    listener: (messages: AssistantMessage[]) => void,
  ): () => void;
  /** True until the complete user/assistant turn has been recorded. */
  readonly busy: boolean;
  /** Seed plain earlier turns once, before native sends; never executes commands. */
  seed(input: PlannerConversationSeed): boolean;
  /** Host-only sends (for example handoff replay) never invoke hostTurn. */
  sendHostMessage(
    input: AssistantSendMessageInput,
  ): Promise<AssistantSendMessageResult>;
  /** Clear this workspace thread and stop any in-flight completion. */
  reset(): void;
  /** Changes only on reset, so a mounted dock can retire its private UI state. */
  readonly resetRevision: number;
  /** Stop the turn in flight, if any. */
  abort(): void;
  /**
   * Record how a report preview was answered on the transcript's own tool
   * data, so a reloaded transcript shows the outcome, not live buttons.
   */
  recordReportOutcome(specHash: string, outcome: unknown): void;
}

const THREAD_TITLE = 'Plan your app';
/** The one line the chat opens with. */
export const GREETING = 'What would you like to build?';
/** Earlier turns sent back to the model; a small model needs a short context. */
const HISTORY_TURNS = 6;
/** A turn's JSON fits well inside this; a looping model is cut off, not left running. */
const MAX_REPLY_TOKENS = 400;

const hasKeys = (value: object) => Object.keys(value).length > 0;

/** Run one command; what it said, or nothing when it was refused. */
function runCommand(
  controller: PlannerController,
  name: 'set_settings' | 'set_theme',
  input: object,
): {
  summary: string;
  undoId?: string;
  receipt?: import('../planner/commands/types.ts').CommandReceipt;
} {
  const result = controller.run({ name, input });
  return result.ok
    ? {
        summary: result.receipt.summary,
        undoId: result.receipt.undoId,
        receipt: result.receipt,
      }
    : { summary: '' };
}

/**
 * Command calls from a host server, in order. A refused one is said once and
 * stops the rest, so a half-applied sequence never looks complete.
 */
function runCommands(
  controller: PlannerController,
  calls: readonly { name: string; input: unknown }[],
): { summary: string; results: CommandResult[]; present?: PlannerPresenter } {
  const lines: string[] = [];
  const results: CommandResult[] = [];
  for (const call of calls) {
    const result = controller.run(call);
    results.push(result);
    if (!result.ok) {
      lines.push(
        `The server's ${call.name} was refused: ${result.error.message}`,
      );
      break;
    }
    if (result.receipt.summary) lines.push(result.receipt.summary);
  }
  return {
    summary: lines.join(' '),
    results,
    present: (t, locale) =>
      results
        .map((result, index) =>
          result.ok
            ? formatPlannerReceipt(result.receipt, t, locale)
            : t('planner.copy.the_server_s_command_was_refused_detail_2de817', {
                command: calls[index].name,
                detail: result.error.message,
              }),
        )
        .filter(Boolean)
        .join(' '),
  };
}

/** Said when a turn changed nothing and the model's sentence was not a question. */
export const NOTHING_CHANGED = 'Nothing in the app changed.';

/** Said after a report request where this planner has no sample data to report on. */
export const REPORTS_UNAVAILABLE =
  'Building a report needs the planner app and its sample records; it will live under Reports.';

/** The tool call a report preview rides on, as smrt-chat names it. */
export const REPORT_DEFINE_TOOL = 'reports.runtime.define';

function presentReportQuestion(
  followUp: ReportFollowUp,
  t: PlannerTranslate,
): string {
  if (!followUp.promptKey) return followUp.prompt;
  const value = presentReportTemplate(
    t,
    followUp.promptKey,
    followUp.variables,
  );
  return value === followUp.promptKey ? followUp.prompt : value;
}
function presentReportOption(
  option: ReportFollowUpOption,
  t: PlannerTranslate,
): string {
  if (!option.labelKey) return option.label;
  const value = presentReportTemplate(t, option.labelKey, option.variables);
  return value === option.labelKey ? option.label : value;
}

/** A report follow-up as smrt-chat's structured question (a form in the dock). */
export function reportQuestion(
  followUp: ReportFollowUp,
  id: string,
): AssistantQuestion {
  return {
    kind: ASSISTANT_QUESTION_KIND,
    id,
    prompt: followUp.prompt,
    ...(followUp.promptKey ? { promptKey: followUp.promptKey } : {}),
    ...(followUp.variables ? { variables: followUp.variables } : {}),
    fields: [
      {
        name: followUp.field,
        label: followUp.label,
        ...(followUp.labelKey ? { labelKey: followUp.labelKey } : {}),
        ...(followUp.variables ? { variables: followUp.variables } : {}),
        type: 'choice',
        options: followUp.options.map(
          ({ value, label, labelKey, variables, keywords }) => ({
            value,
            label,
            ...(labelKey ? { labelKey } : {}),
            ...(variables ? { variables } : {}),
            ...(keywords ? { keywords } : {}),
          }),
        ),
        default: followUp.default,
        required: true,
      },
    ],
  };
}

/** Words that are filler, or time words the report reads itself. */
const ANSWER_FILLER = new Set([
  'a',
  'an',
  'and',
  'the',
  'by',
  'per',
  'of',
  'in',
  'on',
  'for',
  'to',
  'with',
  'please',
  'use',
  'i',
  'want',
  'it',
  'its',
  'group',
  'grouped',
  'show',
  'me',
  'just',
  'ok',
  'okay',
  'yes',
  'that',
  'one',
  'option',
  'last',
  'this',
  'past',
  'previous',
  'current',
  'day',
  'week',
  'month',
  'quarter',
  'year',
  'today',
  'yesterday',
  'ytd',
  'date',
  'time',
]);
const answerWords = (text: string) =>
  text
    .toLowerCase()
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));

/**
 * A typed reply that answers the pending question and says nothing else
 * ("the date month", "status", "status last month"): every word is an
 * option's word, filler, or a time word the report reads itself. Anything
 * more ("invoices over $500", "add invoicing") goes to the model with the
 * pending question in its prompt, so nothing the person said is dropped.
 */
function directAnswer(
  followUp: ReportFollowUp,
  question: AssistantQuestion,
  text: string,
): ReportFollowUpOption | undefined {
  const values = matchAssistantQuestionText(question, text);
  if (!values) return undefined;
  const known = new Set(
    followUp.options.flatMap((o) =>
      answerWords([o.label, o.value, ...(o.keywords ?? [])].join(' ')),
    ),
  );
  // A number counts only when it is part of a period the time parser read
  // ("last 90 days", "Q3", "2025"); "over 500" is a threshold for the model.
  const period = resolveRuntimeReportTimeRange(text, new Date()) !== null;
  const extra = answerWords(text).filter(
    (w) =>
      !known.has(w) &&
      !ANSWER_FILLER.has(w) &&
      !(period && (/^\d+$/.test(w) || /^q[1-4]$/.test(w))),
  );
  if (extra.length) return undefined;
  const chosen = values[followUp.field];
  const value = Array.isArray(chosen) ? chosen[0] : chosen;
  return followUp.options.find((o) => o.value === value);
}

const sameFollowUp = (a: ReportFollowUp, b: ReportFollowUp) =>
  a.field === b.field &&
  a.prompt === b.prompt &&
  a.options.map((o) => o.value).join('|') ===
    b.options.map((o) => o.value).join('|');

/** What the chat says under a report preview. */
export function reportPreviewText(
  title: string,
  rows: number,
  t: PlannerTranslate = english,
  locale?: string,
): string {
  return t(
    rows === 1
      ? 'planner.copy.here_is_a_preview_of_title_count_row_approve_it_to_save_5184ca'
      : 'planner.copy.here_is_a_preview_of_title_count_rows_approve_it_to_sav_38b3be',
    {
      title,
      count: locale ? new Intl.NumberFormat(locale).format(rows) : rows,
    },
  );
}

/** The Reports menu entry (reports.runtime's RuntimeReport). */
const REPORTS_ITEM = 'item:reports:RuntimeReport';

/**
 * What the chat says for a turn. When something ran, the commands' own
 * summaries ("Added Invoicing.", "Opened Billing."), never the model's
 * sentence, which may claim more than ran ("Added a sales report"). When
 * nothing ran, the model's sentence (an answer or a question), plus a plain
 * note that nothing changed unless it asks something or offers a cookbook.
 */
export function honestReply(
  line: string,
  summary: string,
  offered: boolean,
  t: PlannerTranslate = english,
): string {
  if (summary) return summary;
  if (offered || line.trim().endsWith('?')) return line;
  return [line, t('planner.copy.nothing_in_the_app_changed_bc4607')]
    .filter(Boolean)
    .join(' ');
}

/** Open a menu section through `focus`; what happened, failure included. */
function openSection(
  controller: PlannerController,
  id: string,
  menu: readonly { id: string; label: string }[],
  onPresentation?: (present: PlannerPresenter) => void,
): string {
  const label = menu.find((section) => section.id === id)?.label ?? id;
  const result = controller.run({ name: 'focus', input: { section: id } });
  onPresentation?.((t) =>
    result.ok
      ? t('planner.copy.opened_label_968f56', { label })
      : t('planner.copy.could_not_open_label_detail_d71ea4', {
          label,
          detail: result.error.message,
        }),
  );
  return result.ok
    ? `Opened ${label}.`
    : `Could not open ${label}: ${result.error.message}`;
}

/**
 * The model's `add` and `remove` as commands, reported as one change: what
 * really ended up on or off, after `requires`, and what was kept because
 * another recipe needs it.
 */
function applyRecipes(
  controller: PlannerController,
  change: { add: string[]; remove: string[] },
): AppliedChange {
  const added = change.add.length
    ? controller.run({ name: 'add_recipes', input: { ids: change.add } })
    : null;
  const removed = change.remove.length
    ? controller.run({ name: 'remove_recipes', input: { ids: change.remove } })
    : null;
  const on = added?.ok ? (added.receipt.changes?.added ?? []) : [];
  const off = removed?.ok ? (removed.receipt.changes?.removed ?? []) : [];
  return {
    // A recipe added and removed in one turn (one pulled in by the other) is neither.
    added: on.filter((id) => !off.includes(id)),
    removed: off.filter((id) => !on.includes(id)),
    kept: removed?.ok ? (removed.receipt.changes?.kept ?? []) : [],
  };
}

/**
 * An `AssistantTransport` that runs entirely in the browser: one thread, kept
 * in memory, whose turns go to the on-device model with the recipes as a
 * constrained schema. The model's `add`/`remove` are applied through the same
 * recipe store the Planner cards drive. It navigates only to a menu section
 * `menu` offers. What it says it did is what the commands' results say: the
 * model's own sentence stands only when nothing changed, and then says so.
 */
export function createBrowserAssistantTransport(
  options: BrowserTransportOptions,
): BrowserAssistantTransport {
  const now = options.now ?? (() => Date.now());
  let counter = 0;
  const id = (prefix: string) => `${prefix}-${++counter}`;
  const thread: AssistantThreadSummary = {
    id: 'planner',
    title: THREAD_TITLE,
    isResolved: false,
    messageCount: 0,
    lastMessageAt: null,
  };
  const messages: AssistantMessage[] = [];
  const presenters = new Map<string, PlannerPresenter>();
  const reportDescriptions = new Map<string, ReportDescriptionPresentation>();
  const authoredMessages = new Map<
    string,
    NonNullable<PlannerTurnReply['localization']>
  >();
  const seen = new Map<string, AssistantSendMessageResult>();
  const seeds = new Set<string>();
  const listeners = new Set<(messages: AssistantMessage[]) => void>();
  let busy = false;
  let sent = false;
  let generation = 0;
  const conversation = () => structuredClone(messages);
  const persist = () => {
    try {
      options.conversationStorage?.setItem(
        'smrt-planner:conversation:v1',
        JSON.stringify({ version: 1, messages, sent, counter }),
      );
      options.conversationStorage?.setItem(
        'smrt-planner:conversation-seed:v1',
        JSON.stringify([...seeds]),
      );
    } catch {
      /* A blocked or full browser store must not break a turn. */
    }
  };
  const notify = () => {
    persist();
    for (const listener of listeners) listener(conversation());
  };
  const cookbooksForTurn = () =>
    typeof options.cookbooks === 'function'
      ? options.cookbooks()
      : (options.cookbooks ?? []);
  let controller: AbortController | null = null;
  type Operation = { epoch: number; controller: AbortController };
  const owns = (operation: Operation) =>
    operation.epoch === generation && controller === operation.controller;
  const active = (operation: Operation) =>
    owns(operation) && !operation.controller.signal.aborted;
  /**
   * The report follow-up waiting for an answer: the intent so far, the
   * question asked (its options from the source descriptor), and the words
   * of the original request (their time words still count).
   */
  let pending: {
    intent: ReportIntent;
    followUp: ReportFollowUp;
    question: AssistantQuestion;
    text: string;
  } | null = null;
  let questions = 0;

  /**
   * `reports.runtime.define` (preview) then `run`, by code. A follow-up the
   * intent still needs becomes a form (and the pending question); asking the
   * identical question twice is never done: the sensible default is taken
   * and the reply says so.
   */
  async function buildReport(
    reports: PlannerReports,
    intent: ReportIntent,
    text: string,
    previous: ReportFollowUp | null,
    current: () => boolean,
  ): Promise<{
    text: string;
    ref?: unknown;
    added: string[];
    present?: PlannerPresenter;
    reportDescription?: ReportDescriptionPresentation;
  }> {
    const defined = await reports.define(intent, text);
    if (!current())
      return {
        added: [],
        text: 'Stopped.',
        present: (t) => t('planner.copy.stopped_f8ec77'),
      };
    if (defined.ok) {
      pending = null;
      // Reports must be on to keep the report; turning it on is a command
      // like any other, so the reply says it ran.
      const added = options.store.ids.includes(REPORTS_RECIPE)
        ? []
        : applyRecipes(planner, { add: [REPORTS_RECIPE], remove: [] }).added;
      return {
        added,
        ...(defined.descriptionPresent
          ? {
              reportDescription: {
                specHash: defined.proposal.specHash,
                present: defined.descriptionPresent,
              },
            }
          : {}),
        ref: {
          name: REPORT_DEFINE_TOOL,
          phase: 'preview',
          result: defined.proposal,
        },
        present: (t, locale) =>
          reportPreviewText(
            defined.proposal.spec.title,
            defined.proposal.preview.rowCount,
            t,
            locale,
          ),
        text: reportPreviewText(
          defined.proposal.spec.title,
          defined.proposal.preview.rowCount,
        ),
      };
    }
    const followUp = defined.followUp;
    if (!followUp) {
      pending = null;
      return {
        added: [],
        text: defined.question,
        present:
          defined.questionPresent ??
          (defined.questionMessage
            ? (t) => {
                const reference = defined.questionMessage;
                return reference
                  ? t(reference.key, reference.vars)
                  : defined.question;
              }
            : undefined),
      };
    }
    if (previous && sameFollowUp(previous, followUp)) {
      const pick = followUp.options.find((o) => o.value === followUp.default);
      if (pick) {
        const next = await buildReport(
          reports,
          mergeReportIntent(intent, pick.apply),
          text,
          followUp,
          current,
        );
        if (!current())
          return {
            added: [],
            text: 'Stopped.',
            present: (t) => t('planner.copy.stopped_f8ec77'),
          };
        return {
          ...next,
          text: `I went with ${pick.label}. ${next.text}`,
          present: (t, locale) =>
            t('planner.copy.i_went_with_option_reply_9d2b3b', {
              option: presentReportOption(pick, t),
              reply: next.present?.(t, locale) ?? next.text,
            }),
        };
      }
    }
    const question = reportQuestion(followUp, `report-${++questions}`);
    pending = { intent, followUp, question, text };
    return {
      added: [],
      ref: question,
      text: followUp.prompt,
      present: (t) => presentReportQuestion(followUp, t),
    };
  }

  /** The option a form submission or a typed answer picked. */
  function pickedOption(
    followUp: ReportFollowUp,
    values: AssistantQuestionAnswer,
  ): ReportFollowUpOption | undefined {
    const chosen = values[followUp.field];
    const value = Array.isArray(chosen) ? chosen[0] : chosen;
    return followUp.options.find((o) => o.value === value);
  }

  /** Continue a pending report with a picked option, with no model turn. */
  async function answerPending(
    reports: PlannerReports,
    option: ReportFollowUpOption,
    reply: string,
    isCurrent: () => boolean,
  ): Promise<PlannerTurnReply> {
    const current = pending;
    if (!current) return { content: '' };
    const built = await buildReport(
      reports,
      mergeReportIntent(current.intent, option.apply),
      `${current.text} ${reply}`.trim(),
      current.followUp,
      isCurrent,
    );
    if (!isCurrent())
      return {
        content: 'Stopped.',
        localization: { key: 'planner.copy.stopped_f8ec77' },
      };
    const content = [
      describeChange(
        { added: built.added, removed: [], kept: [] },
        options.recipes,
      ),
      built.text,
    ]
      .filter(Boolean)
      .join(' ');
    const present: PlannerPresenter = (t, locale) =>
      [
        describeChange(
          { added: built.added, removed: [], kept: [] },
          options.recipes,
          t,
          locale,
        ),
        built.present?.(t, locale) ?? built.text,
      ]
        .filter(Boolean)
        .join(' ');
    if (content) {
      options.onReply?.(content);
      options.onReplyPresentation?.(content, present);
    }
    return {
      content,
      refs: built.ref,
      reportDescription: built.reportDescription,
      present,
    };
  }

  const reportsHost = () =>
    options.recipes.some((r) => r.id === REPORTS_RECIPE)
      ? (options.reports?.() ?? null)
      : null;

  const push = (
    role: 'user' | 'assistant',
    content: string,
    clientRequestId?: string,
    toolCallData?: unknown,
    notifyChange = true,
  ): AssistantMessage => {
    const message: AssistantMessage = {
      id: id('m'),
      threadId: thread.id,
      content,
      role,
      createdAt: new Date(now()),
      ...(clientRequestId ? { clientRequestId } : {}),
    };
    if (toolCallData) message.toolCallData = toolCallData;
    messages.push(message);
    thread.messageCount = messages.length;
    thread.lastMessageAt = message.createdAt;
    if (notifyChange) notify();
    return message;
  };
  const pushAuthored = (
    role: 'assistant',
    content: string,
    clientRequestId?: string,
    refs?: unknown,
    localization?: PlannerTurnReply['localization'],
    present?: PlannerPresenter,
    reportDescription?: ReportDescriptionPresentation,
  ) => {
    const message = push(role, content, clientRequestId, refs);
    if (localization) authoredMessages.set(message.id, localization);
    if (present) presenters.set(message.id, present);
    if (reportDescription)
      reportDescriptions.set(message.id, reportDescription);
    return message;
  };
  const planner =
    options.controller ??
    createSliceController({
      store: options.store,
      settings: options.settings,
      theme: options.theme,
    });
  let greeting = push('assistant', GREETING, undefined, undefined, false);
  try {
    const raw = options.conversationStorage?.getItem(
      'smrt-planner:conversation:v1',
    );
    const stored = raw && raw.length <= 2_000_000 ? JSON.parse(raw) : null;
    if (
      stored?.version === 1 &&
      Array.isArray(stored.messages) &&
      stored.messages.length <= 2000 &&
      stored.messages.every(
        (m: AssistantMessage) =>
          m &&
          typeof m.id === 'string' &&
          ['user', 'assistant'].includes(m.role) &&
          typeof m.content === 'string' &&
          m.content.length <= 100_000,
      ) &&
      Number.isSafeInteger(stored.counter) &&
      stored.counter >= stored.messages.length &&
      typeof stored.sent === 'boolean'
    ) {
      messages.splice(0, messages.length, ...structuredClone(stored.messages));
      counter = stored.counter;
      sent = stored.sent;
      greeting = messages[0] ?? push('assistant', GREETING);
      const ids = JSON.parse(
        options.conversationStorage?.getItem(
          'smrt-planner:conversation-seed:v1',
        ) ?? '[]',
      );
      if (
        Array.isArray(ids) &&
        ids.length <= 2000 &&
        ids.every(
          (value: unknown) => typeof value === 'string' && value.length <= 200,
        )
      )
        for (const value of ids) seeds.add(value);
    }
  } catch {
    /* Invalid saved data carries no authority and is ignored. */
  }

  async function send(
    input: AssistantSendMessageInput,
    host: boolean,
  ): Promise<AssistantSendMessageResult> {
    const cached = seen.get(input.clientRequestId);
    if (cached) return cached;
    if (busy) throw new Error('The assistant is still answering.');
    sent = true;
    busy = true;
    const operation = { epoch: generation, controller: new AbortController() };
    controller = operation.controller;
    try {
      const userMessage = push('user', input.content, input.clientRequestId);
      let reply: PlannerTurnReply | null = null;
      if (!host && options.hostTurn) {
        try {
          reply = await options.hostTurn({
            userMessage: structuredClone(userMessage),
            conversation: conversation(),
            signal: operation.controller.signal,
          });
        } catch {
          reply = {
            content:
              'Your request could not be confirmed. Please retry the same request.',
            localization: {
              key: 'planner.copy.your_request_could_not_be_confirmed_please_retry_the_sa_beb65b',
            },
          };
        }
        if (!owns(operation)) return { inProgress: false };
        if (operation.controller.signal.aborted)
          reply = {
            content: 'Stopped.',
            localization: { key: 'planner.copy.stopped_f8ec77' },
          };
      }
      reply ??= await turn(input.content, operation);
      if (!owns(operation)) return { inProgress: false };
      const result: AssistantSendMessageResult = {
        inProgress: false,
        userMessage,
        assistantMessage: pushAuthored(
          'assistant',
          reply.content,
          undefined,
          reply.refs,
          reply.localization,
          reply.present,
          reply.reportDescription,
        ),
      };
      seen.set(input.clientRequestId, result);
      return result;
    } finally {
      if (owns(operation)) {
        controller = null;
        busy = false;
        notify();
      }
    }
  }

  async function turn(
    text: string,
    operation: Operation,
  ): Promise<PlannerTurnReply> {
    // A typed answer to the pending report question resolves against its
    // options in code: no model turn, and "the date month" means the date by
    // month whatever the model would have made of it.
    const pendingReports = pending ? reportsHost() : null;
    if (pending && pendingReports) {
      const option = directAnswer(pending.followUp, pending.question, text);
      // The reply's own time words ("status last month") still count.
      if (option)
        return answerPending(pendingReports, option, text, () =>
          active(operation),
        );
    }
    const model = options.model();
    if (!model) {
      return {
        content:
          (typeof options.unavailable === 'function'
            ? options.unavailable()
            : options.unavailable) ??
          'Download a model first, then I can help. The cards on the Planner page work without one.',
        localization: options.unavailableMessageKey
          ? {
              key:
                typeof options.unavailableMessageKey === 'function'
                  ? options.unavailableMessageKey()
                  : options.unavailableMessageKey,
            }
          : !options.unavailable
            ? {
                key: 'planner.copy.download_a_model_first_then_i_can_help_the_cards_on_the_71875e',
              }
            : undefined,
      };
    }
    try {
      const cookbooks = cookbooksForTurn();
      const index = buildMatchIndex(options.recipes, cookbooks, {
        theme: !!options.theme,
      });
      const prior = messages
        .filter((m) => m !== greeting)
        .slice(0, -1)
        .slice(-HISTORY_TURNS)
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: m.content,
        }));
      const matches = matchText(index, text);
      const menu = options.menu?.() ?? [];
      // `reports.runtime.sources`: what a report may cover in this app.
      const reports = reportsHost();
      const reportSources = reports?.sources() ?? [];
      const asked = pending;
      // Hosted structured replies describe this exact app revision. Local
      // providers may perform their own supported tool work during message().
      const hosted =
        typeof options.acceptCommands === 'function'
          ? options.acceptCommands()
          : options.acceptCommands;
      const inferenceRevision = hosted
        ? planner.snapshot().revision
        : undefined;
      const raw = await model.message(text, {
        history: [
          {
            role: 'system',
            content: buildSystemPrompt(
              options.recipes,
              options.store.ids,
              cookbooks,
              options.settings?.read(),
              matches,
              options.theme ? { current: options.theme.read() } : undefined,
              menu,
              reportSources.map(({ id, label }) => ({ id, label })),
              asked
                ? {
                    source: asked.intent.source,
                    prompt: asked.followUp.prompt,
                    options: asked.followUp.options.map((o) => o.label),
                  }
                : undefined,
            ),
          },
          ...prior,
        ],
        responseSchema: buildResponseSchema(
          options.recipes,
          cookbooks,
          !!options.settings,
          !!options.theme,
          menu.map((section) => section.id),
          reportSources.map((source) => source.id),
        ),
        temperature: 0,
        maxTokens: MAX_REPLY_TOKENS,
        signal: operation.controller.signal,
      });
      // A provider may resolve after abort instead of rejecting. Never apply it.
      if (!active(operation))
        return {
          content: 'Stopped.',
          localization: { key: 'planner.copy.stopped_f8ec77' },
        };
      if (
        inferenceRevision !== undefined &&
        planner.snapshot().revision !== inferenceRevision
      ) {
        return {
          content:
            'The app changed while I was preparing that reply. I have kept your newer changes and applied nothing from this reply. Please try again.',
          localization: {
            key: 'planner.copy.the_app_changed_while_i_was_preparing_that_reply_i_have_dac947',
          },
        };
      }
      const change = parseChange(raw, options.recipes, cookbooks, {
        commands:
          typeof options.acceptCommands === 'function'
            ? options.acceptCommands()
            : options.acceptCommands,
        sections: menu.map((section) => section.id),
        reports: reportSources.length > 0,
      });
      // A report turn is driven by code, not by the model's other choices: a
      // report is never a recipe to add or a section to open ("sales report"
      // must not land in the product catalogue). Settings and theme still apply.
      if (change.report) {
        change.add = [];
        change.remove = [];
        delete change.open;
      }
      const beforeCommands = planner.snapshot();
      const applied = applyRecipes(planner, change);
      const settingsRun =
        options.settings && hasKeys(change.settings)
          ? runCommand(planner, 'set_settings', change.settings)
          : null;
      const settingsText = settingsRun?.summary ?? '';
      const previousTheme = options.theme?.read();
      const themed =
        options.theme && hasKeys(change.theme)
          ? runCommand(planner, 'set_theme', change.theme)
          : null;
      const undo =
        themed?.undoId && options.themeUndos
          ? options.themeUndos.record(previousTheme, themed.undoId)
          : undefined;
      const commandRun = (change.commands ?? []).length
        ? runCommands(planner, change.commands ?? [])
        : { summary: '', results: [] };
      if (
        change.sampleContext &&
        commandRun.results.length === change.commands?.length &&
        commandRun.results.every((result) => result.ok) &&
        commandRun.results.some((result) => result.ok && result.receipt.changed)
      ) {
        applySampleContext(change.sampleContext);
      }
      const commandText = commandRun.summary;
      const coachingAfter = planner.snapshot();
      const coaching = appliedCoaching(
        beforeCommands,
        coachingAfter,
        commandRun.results,
        options.recipes,
      );
      // A request for a report or a summary of the data (the keyword match
      // finds reports.runtime) goes to Reports or nowhere: an `open` of any
      // other section (the product catalogue, say) is dropped.
      const reportRequest = matches.some(
        (m) => m.kind === 'recipe' && m.id === REPORTS_RECIPE,
      );
      const reportsSection = planner
        .snapshot()
        .sections.find((s) => s.items.some((i) => i.id === REPORTS_ITEM))?.id;
      const open =
        change.open && (!reportRequest || change.open === reportsSection)
          ? change.open
          : undefined;
      let openPresent: PlannerPresenter | undefined;
      const openText = open
        ? openSection(planner, open, menu, (present) => {
            openPresent = present;
          })
        : '';
      // `reports.runtime.define` (preview) then `reports.runtime.run`, by code
      // (`buildReport`). An answer to a pending follow-up merges into its
      // intent; a turn that answers nothing takes the sensible default rather
      // than asking the same question again.
      let reportText = '';
      let reportPresent: PlannerPresenter | undefined;
      let reportDescription: ReportDescriptionPresentation | undefined;
      let reportRef: unknown;
      let reportIntent: ReportIntent | null = null;
      let reportWords = text;
      if (asked && change.report) {
        reportIntent = mergeReportIntent(asked.intent, change.report);
        reportWords = `${asked.text} ${text}`;
      } else if (change.report) {
        reportIntent = change.report;
      }
      const didOther =
        applied.added.length > 0 ||
        applied.removed.length > 0 ||
        !!settingsText ||
        !!themed?.summary ||
        !!commandText ||
        !!openText ||
        !!change.cookbook;
      if (reports && reportIntent) {
        const built = await buildReport(
          reports,
          reportIntent,
          reportWords,
          asked?.followUp ?? null,
          () => active(operation),
        );
        if (!active(operation))
          return {
            content: 'Stopped.',
            localization: { key: 'planner.copy.stopped_f8ec77' },
          };
        applied.added.push(...built.added);
        reportText = built.text;
        reportPresent = built.present;
        reportDescription = built.reportDescription;
        reportRef = built.ref;
      } else if (reports && asked && !didOther) {
        // A second miss: never the identical question again.
        const pick = asked.followUp.options.find(
          (o) => o.value === asked.followUp.default,
        );
        if (pick) {
          const built = await buildReport(
            reports,
            mergeReportIntent(asked.intent, pick.apply),
            asked.text,
            asked.followUp,
            () => active(operation),
          );
          if (!active(operation))
            return {
              content: 'Stopped.',
              localization: { key: 'planner.copy.stopped_f8ec77' },
            };
          applied.added.push(...built.added);
          reportText = `I went with ${pick.label}. ${built.text}`;
          reportPresent = (t, locale) =>
            t('planner.copy.i_went_with_option_reply_9d2b3b', {
              option: presentReportOption(pick, t),
              reply: built.present?.(t, locale) ?? built.text,
            });
          reportDescription = built.reportDescription;
          reportRef = built.ref;
        }
      } else if (asked) {
        // The person moved on to something else.
        pending = null;
      }
      const ran = [
        describeChange(applied, options.recipes),
        settingsText,
        themed?.summary ?? '',
        commandText,
        openText,
      ]
        .filter(Boolean)
        .join(' ');
      // The model adding Reports is a report request too, whatever the words.
      const askedForReport =
        reportRequest || applied.added.includes(REPORTS_RECIPE);
      if (
        askedForReport &&
        !change.report &&
        !asked &&
        !openText &&
        !applied.removed.length
      ) {
        // Asked for a report but named nothing to build (adding Reports alone
        // builds nothing): ask which records, never guess, or say this planner
        // cannot build one. Going to the Reports section needs no question.
        const followUp = reports ? sourceFollowUp(reportSources) : null;
        if (followUp) {
          const question = reportQuestion(followUp, `report-${++questions}`);
          pending = { intent: { source: '' }, followUp, question, text };
          reportText = followUp.prompt;
          reportPresent = (t) => presentReportQuestion(followUp, t);
          reportRef = question;
        } else {
          reportText = reports
            ? whichSourceQuestion(reportSources)
            : REPORTS_UNAVAILABLE;
          reportPresent = (t) =>
            reports
              ? t(
                  reportSources.length
                    ? 'planner.copy.which_records_should_the_report_cover_ed36d0'
                    : 'planner.copy.which_records_should_the_report_cover_add_a_recipe_with_668061',
                )
              : t(
                  'planner.copy.building_a_report_needs_the_planner_app_and_its_sample__8b9c84',
                );
        }
      }
      const summary = [ran, reportText].filter(Boolean).join(' ');
      // Backstop: a small model sometimes misses a plain "I run a bakery".
      // A strong cookbook match is offered anyway (never applied without the
      // click) when the model offered none and none is applied or pending.
      // Strong recipe matches are only hinted, never added.
      const strongCookbook = matches.find(
        (m) => m.kind === 'cookbook' && m.confidence === 'strong',
      )?.id;
      const cookbookId =
        change.cookbook ??
        (strongCookbook && options.offers?.engaged?.() === false
          ? strongCookbook
          : null);
      const offer = cookbookId
        ? (options.offers?.offer(cookbookId) ?? undefined)
        : undefined;
      const offered = offer
        ? cookbooks.find((c) => c.id === cookbookId)
        : undefined;
      const line = change.reply || (offered ? `Set up ${offered.name}?` : '');
      const reply = [honestReply(line, summary, !!offer), coaching]
        .filter(Boolean)
        .join(' ');
      const present: PlannerPresenter = (t, locale) => {
        const displayedRan = [
          describeChange(applied, options.recipes, t, locale),
          settingsRun?.receipt
            ? formatPlannerReceipt(settingsRun.receipt, t, locale)
            : settingsText,
          themed?.receipt
            ? formatPlannerReceipt(themed.receipt, t, locale)
            : (themed?.summary ?? ''),
          commandRun.present?.(t, locale) ?? commandText,
          openPresent?.(t, locale) ?? openText,
        ]
          .filter(Boolean)
          .join(' ');
        const displayedSummary = [
          displayedRan,
          reportPresent?.(t, locale) ?? reportText,
        ]
          .filter(Boolean)
          .join(' ');
        const displayedLine =
          (change.replyKey ? t(change.replyKey) : change.reply) ||
          (offered
            ? t('planner.copy.set_up_name_aba2e0', { name: offered.name })
            : '');
        return [
          honestReply(displayedLine, displayedSummary, !!offer, t),
          appliedCoaching(
            beforeCommands,
            coachingAfter,
            commandRun.results,
            options.recipes,
            t,
          ),
        ]
          .filter(Boolean)
          .join(' ');
      };
      if (reply) {
        options.onReply?.(reply);
        options.onReplyPresentation?.(reply, present);
      }
      // One ref renders as is; several in one turn (a cookbook offer, a theme
      // Undo, a report preview) ride together.
      const all = [offer, undo, reportRef].filter(Boolean);
      return {
        content: reply,
        refs: all.length > 1 ? all : all[0],
        reportDescription,
        present,
      };
    } catch (error) {
      if (!active(operation))
        return {
          content: 'Stopped.',
          localization: { key: 'planner.copy.stopped_f8ec77' },
        };
      const detail = error instanceof Error ? error.message : String(error);
      return {
        content: `Sorry, the model could not answer: ${detail}`,
        present: (t, locale) =>
          t('planner.copy.sorry_the_model_could_not_answer_detail_8ed9f1', {
            detail: renderPlannerMessage(plannerErrorMessage(error), t, locale),
          }),
      };
    }
  }

  return {
    presentReportDescription(messageId, specHash, t, locale) {
      const registered = messageId
        ? reportDescriptions.get(messageId)
        : undefined;
      return registered?.specHash === specHash
        ? registered.present(t, locale)
        : undefined;
    },
    presentMessage(message, t, locale = 'en') {
      const presenter = presenters.get(message.id);
      if (presenter) return presenter(t, locale);
      const ref = authoredMessages.get(message.id);
      if (ref) return t(ref.key, ref.vars);
      return message.id === greeting.id && message.content === GREETING
        ? t('planner.copy.what_would_you_like_to_build_43083d')
        : message.content;
    },
    conversation,
    get resetRevision() {
      return generation;
    },
    get busy() {
      return busy;
    },
    subscribeConversation(listener) {
      listeners.add(listener);
      listener(conversation());
      return () => listeners.delete(listener);
    },
    seed(input) {
      if (
        !input ||
        typeof input.id !== 'string' ||
        !input.id.trim() ||
        !Array.isArray(input.messages) ||
        input.messages.some(
          (message) =>
            !message ||
            !['user', 'assistant'].includes(message.role) ||
            typeof message.content !== 'string',
        ) ||
        seeds.has(input.id) ||
        busy ||
        sent
      )
        return false;
      seeds.add(input.id);
      for (const message of input.messages)
        push(message.role, message.content, undefined, undefined, false);
      notify();
      return true;
    },
    async listThreads() {
      return [thread];
    },
    async createThread() {
      return thread;
    },
    async loadMessages() {
      return [...messages];
    },
    sendMessage(input) {
      return send(input, false);
    },
    sendHostMessage(input) {
      return send(input, true);
    },
    reset() {
      generation += 1;
      controller?.abort();
      controller = null;
      pending = null;
      messages.splice(0);
      authoredMessages.clear();
      reportDescriptions.clear();
      presenters.clear();
      seen.clear();
      seeds.clear();
      sent = false;
      busy = false;
      counter = 0;
      greeting = push('assistant', GREETING);
      notify();
    },
    /**
     * The report follow-up's form, submitted: its pick merges into the
     * pending intent and the flow continues (preview, then confirmation) with
     * no model turn. The question is marked answered for the transcript.
     */
    async answerQuestion(
      input: AssistantAnswerQuestionInput,
    ): Promise<AssistantSendMessageResult> {
      const cached = seen.get(input.clientRequestId);
      if (cached) return cached;
      if (busy) throw new Error('The assistant is still answering.');
      const reports = reportsHost();
      if (!pending || !reports || pending.question.id !== input.questionId) {
        throw new Error('That question is no longer open. Ask again?');
      }
      const values = validateAssistantQuestionAnswer(
        pending.question,
        input.values,
      );
      const option = values
        ? pickedOption(pending.followUp, values)
        : undefined;
      if (!values || !option) throw new Error('Choose one of the options.');
      sent = true;
      busy = true;
      const operation = {
        epoch: generation,
        controller: new AbortController(),
      };
      controller = operation.controller;
      try {
        const asked = messages.find((m) => m.id === input.messageId);
        if (asked) {
          const mark = (ref: unknown) => {
            const item = ref as { kind?: string; id?: string } | null;
            return item?.kind === ASSISTANT_QUESTION_KIND &&
              item.id === input.questionId
              ? { ...item, answer: values }
              : ref;
          };
          asked.toolCallData = Array.isArray(asked.toolCallData)
            ? asked.toolCallData.map(mark)
            : mark(asked.toolCallData);
        }
        const reply = await answerPending(reports, option, '', () =>
          active(operation),
        );
        if (!owns(operation)) return { inProgress: false };
        const result: AssistantSendMessageResult = {
          inProgress: false,
          ...(asked ? { messages: [asked] } : {}),
          assistantMessage: pushAuthored(
            'assistant',
            reply.content,
            undefined,
            reply.refs,
            reply.localization,
            reply.present,
            reply.reportDescription,
          ),
        };
        seen.set(input.clientRequestId, result);
        return result;
      } finally {
        if (owns(operation)) {
          controller = null;
          busy = false;
          notify();
        }
      }
    },
    recordReportOutcome(specHash: string, outcome: unknown) {
      for (const message of messages) {
        const refs = Array.isArray(message.toolCallData)
          ? message.toolCallData
          : [message.toolCallData];
        for (const ref of refs) {
          const item = ref as {
            name?: string;
            result?: { specHash?: string };
            outcome?: unknown;
          } | null;
          if (
            item?.name === REPORT_DEFINE_TOOL &&
            item.result?.specHash === specHash
          ) {
            item.outcome = outcome;
          }
        }
      }
      notify();
    },
    async uploadAttachment(file: File) {
      throw new Error(`The assistant cannot take attachments (${file.name}).`);
    },
    abort() {
      controller?.abort();
    },
  };
}
