import type { Feedback } from '../../i18n/feedback.js';
import {
  createLocalizedCommandSummary,
  type SummaryDefinition,
} from '../ui/command-summary.ts';
import { createLocalizedFields } from '../ui/fields.ts';
import {
  type ReportFailureReason,
  reportFailureKey,
  reportFailureReason,
} from '../ui/report-failure.ts';
import type {
  AssistantStatus,
  ThreadMessage,
  TurnEvent,
  TurnStop,
} from './events.ts';
import { NO_APP_TOOLS_NOTE } from './events.ts';
import { modelReviewHref, PROPOSE_MODEL_TOOL } from './model-review.ts';
import {
  createLocalizedToolSummary,
  type reportPresentation,
} from './tool-summary.ts';
export type ApprovalState =
  | 'pending'
  | 'approved'
  | 'denied'
  | 'failed'
  | 'unknown'
  | 'timeout';
export type Item =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'setup'; id: string }
  | { kind: 'assistant'; id: string; text: string; streaming: boolean }
  | {
      kind: 'tool';
      copy?: 'live' | 'draft';
      id: string;
      correlation?: string;
      turn?: number;
      name: string;
      state: 'running' | 'ok' | 'error';
      summary: string;
      report?: ReturnType<typeof reportPresentation>;
      reportHref?: string;
      modelReviewHref?: string;
      reportFailure?: ReportFailureReason;
      cliReportFailure?: true;
    }
  | {
      kind: 'approval';
      id: string;
      approvalId: string;
      summary: string;
      preview: unknown;
      state: ApprovalState;
      busy: boolean;
      message: string;
      /** Left over from an earlier turn (the turn that asked is gone). */
      detached: boolean;
    }
  /** The "N changes waiting" block: its numbers come from the live changes state. */
  | { kind: 'changes'; id: string }
  | {
      kind: 'note';
      id: string;
      tone: 'error' | 'info';
      text: string;
      feedback?: Feedback;
      /** A fix for the problem ("Sign in again"), when there is one. */
      action?: { label: string; href: string };
    };
export interface DockState {
  threadId: string | null;
  items: Item[];
  running: boolean;
  stop: TurnStop | null;
  /** `unknown` until the first status answer. */
  availability: 'unknown' | 'ready' | 'unavailable';
  unavailableMessage: string;
  /** Where to fix an unavailable assistant (a link in the dock), if anywhere. */
  unavailableAction: { label: string; href: string } | null;
  /** Plain-text name of the engine in effect, for the dock's caption. */
  engineLabel: string;
  seq: number;
  turn: number;
}
export type Action =
  | { type: 'status'; status: AssistantStatus }
  | { type: 'send'; text: string }
  | { type: 'event'; event: TurnEvent }
  | { type: 'loaded'; threadId: string; messages: ThreadMessage[] }
  | { type: 'reset' }
  | {
      type: 'pending_approvals';
      approvals: { id: string; summary: string; preview: unknown }[];
    }
  | { type: 'approval_busy'; approvalId: string; busy: boolean }
  | {
      type: 'approval_result';
      approvalId: string;
      state: ApprovalState | null;
      message: string;
    }
  | {
      type: 'note';
      tone: 'error' | 'info';
      text: string;
      feedback?: Feedback;
    }
  | {
      type: 'unavailable';
      message: string;
      action?: { label: string; href: string };
    }
  | { type: 'ended' };
type ToolItem = Extract<Item, { kind: 'tool' }>;
export type ViewItem = Item | (ToolItem & { failures: number });
export interface StepRow {
  id: string;
  /** Plain words: what was done, or why it did not work. */
  label: string;
  detail?: string;
  state: 'running' | 'ok' | 'error';
  failures: number;
  /** What the assistant said between steps (not a step): no tick, kept in order. */
  narration?: boolean;
}
export interface StepsView {
  kind: 'steps';
  id: string;
  rows: StepRow[];
  /** The one line: the step in progress, or up to two finished phrases. */
  line: string;
  /** The turn's last step did not work: red, opens itself, offers Try again. */
  failed: boolean;
  /** The turn is still running (the line shows the step in progress). */
  live: boolean;
  /** What was asked, to send again. */
  retry: string;
}
export interface ReportView {
  kind: 'report';
  id: string;
  report?: ToolItem['report'];
  href?: string;
  /** The owner's request this report answers: it names the columns they want. */
  asked?: string;
}
export type TurnView =
  | Exclude<Item, { kind: 'tool' }>
  | StepsView
  | ReportView
  | { kind: 'model-review'; id: string; href: string };
export type StepDefinition = SummaryDefinition;

import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
/** Request-local presentation helpers. Canonical persisted command grammar stays unchanged. */
export function createLocalizedReducer(
  shellTranslate: InterfaceTranslator = englishTranslate,
  locale = 'en',
) {
  const { plainStep, parseVersionSummary } = createLocalizedCommandSummary(
    shellTranslate,
    locale,
  );
  const { humanize, singularLabel } = createLocalizedFields(
    shellTranslate,
    locale,
  );
  const { reportLink, reportPresentation, shownSummary } =
    createLocalizedToolSummary(shellTranslate, locale);
  const initialState: DockState = {
    threadId: null,
    items: [],
    running: false,
    stop: null,
    availability: 'unknown',
    unavailableMessage: '',
    unavailableAction: null,
    engineLabel: '',
    seq: 0,
    turn: 0,
  };
  const next = (s: DockState, prefix: string) => `${prefix}${s.seq + 1}`;
  function closeStreaming(items: Item[]): Item[] {
    return items.map((i) =>
      i.kind === 'assistant' && i.streaming ? { ...i, streaming: false } : i,
    );
  }
  function patch(
    items: Item[],
    match: (i: Item) => boolean,
    change: (i: Item) => Item,
  ): Item[] {
    return items.map((i) => (match(i) ? change(i) : i));
  }
  function reduce(state: DockState, action: Action): DockState {
    switch (action.type) {
      case 'status':
        return action.status.configured
          ? {
              ...state,
              availability: 'ready',
              unavailableMessage: '',
              unavailableAction: null,
              engineLabel: action.status.engineLabel ?? '',
            }
          : {
              ...state,
              availability: 'unavailable',
              unavailableMessage:
                action.status.message ??
                shellTranslate(
                  'app_shell.reducer.the_assistant_is_not_available_088d7f',
                ),
              unavailableAction: action.status.action ?? null,
              // Never claim an engine is "in use" when it cannot answer.
              engineLabel: '',
            };
      case 'unavailable':
        return {
          ...state,
          running: false,
          availability: 'unavailable',
          unavailableMessage: action.message,
          unavailableAction: action.action ?? state.unavailableAction,
          items: state.items.filter(
            (i) => !(i.kind === 'user' && i.id === `u${state.seq}`),
          ),
        };
      case 'send':
        return {
          ...state,
          running: true,
          stop: null,
          seq: state.seq + 1,
          turn: state.seq + 1,
          items: [
            ...closeStreaming(state.items),
            { kind: 'user', id: `u${state.seq + 1}`, text: action.text },
          ],
        };
      case 'reset':
        return {
          ...initialState,
          availability: state.availability,
          unavailableMessage: state.unavailableMessage,
          unavailableAction: state.unavailableAction,
          engineLabel: state.engineLabel,
          seq: state.seq,
        };
      case 'ended':
        return {
          ...state,
          running: false,
          items: closeStreaming(state.items),
        };
      case 'note':
        return {
          ...state,
          seq: state.seq + 1,
          items: [
            ...state.items,
            {
              kind: 'note',
              id: next(state, 'n'),
              tone: action.tone,
              text: action.text,
              ...(action.feedback ? { feedback: action.feedback } : {}),
            },
          ],
        };
      case 'loaded': {
        let seq = state.seq;
        const items: Item[] = [];
        for (const m of action.messages) {
          seq += 1;
          if (m.role === 'user')
            items.push({ kind: 'user', id: `m${seq}`, text: m.content });
          else if (m.role === 'assistant' && m.source === 'blank-setup')
            items.push({ kind: 'setup', id: `m${seq}` });
          else if (m.block === 'changes')
            items.push({ kind: 'changes', id: `m${seq}` });
          else if (m.role === 'assistant') {
            if (m.noAppTools)
              items.push({
                kind: 'note',
                id: `m${seq}-outcome`,
                tone: 'info',
                text: NO_APP_TOOLS_NOTE,
              });
            if (m.content)
              items.push({
                kind: 'assistant',
                id: `m${seq}`,
                text: m.content,
                streaming: false,
              });
          } else if (m.tool)
            items.push({
              kind: 'tool',
              id: `m${seq}`,
              name: m.tool.name,
              state: m.tool.ok ? 'ok' : 'error',
              summary:
                m.tool.cliReportFailure === true
                  ? m.tool.summary
                  : shownSummary(m.tool.name, m.tool.summary, m.tool.ok),
              ...(m.tool.name === 'app_runreport' && !m.tool.ok
                ? {
                    reportFailure: reportFailureReason(m.tool.reportFailure),
                    cliReportFailure:
                      m.tool.cliReportFailure === true ? true : undefined,
                  }
                : {}),
              ...(reportLink(m.tool.reportHref)
                ? { reportHref: reportLink(m.tool.reportHref) }
                : {}),
              ...(m.tool.ok && m.tool.name === PROPOSE_MODEL_TOOL
                ? { modelReviewHref: modelReviewHref(m.tool.modelReviewId) }
                : {}),
              ...(m.tool.copy ? { copy: m.tool.copy } : {}),
            });
        }
        return {
          ...state,
          threadId: action.threadId,
          items,
          seq,
          running: false,
          stop: null,
        };
      }
      case 'pending_approvals': {
        const have = new Set(
          state.items.flatMap((i) =>
            i.kind === 'approval' ? [i.approvalId] : [],
          ),
        );
        let seq = state.seq;
        const added: Item[] = [];
        for (const a of action.approvals) {
          if (have.has(a.id)) continue;
          seq += 1;
          added.push({
            kind: 'approval',
            id: `a${seq}`,
            approvalId: a.id,
            summary: a.summary,
            preview: a.preview,
            state: 'pending',
            busy: false,
            message: '',
            detached: true,
          });
        }
        return added.length
          ? { ...state, seq, items: [...state.items, ...added] }
          : state;
      }
      case 'approval_busy':
        return {
          ...state,
          items: patch(
            state.items,
            (i) => i.kind === 'approval' && i.approvalId === action.approvalId,
            (i) => ({
              ...(i as Extract<Item, { kind: 'approval' }>),
              busy: action.busy,
              message: '',
            }),
          ),
        };
      case 'approval_result':
        return {
          ...state,
          items: patch(
            state.items,
            (i) => i.kind === 'approval' && i.approvalId === action.approvalId,
            (i) => {
              const a = i as Extract<Item, { kind: 'approval' }>;
              return {
                ...a,
                busy: false,
                message: action.message,
                state: action.state ?? a.state,
              };
            },
          ),
        };
      case 'event':
        return onEvent(state, action.event);
    }
  }
  function onEvent(state: DockState, e: TurnEvent): DockState {
    switch (e.type) {
      case 'thread':
        return { ...state, threadId: e.threadId };
      case 'no_app_tools':
        return reduce(state, {
          type: 'note',
          tone: 'info',
          text: NO_APP_TOOLS_NOTE,
        });
      case 'changes_block':
        return {
          ...state,
          seq: state.seq + 1,
          items: [
            ...closeStreaming(state.items),
            { kind: 'changes', id: next(state, 'c') },
          ],
        };
      case 'text': {
        const last = state.items.at(-1);
        if (last?.kind === 'assistant' && last.streaming)
          return {
            ...state,
            items: [
              ...state.items.slice(0, -1),
              { ...last, text: last.text + e.delta },
            ],
          };
        return {
          ...state,
          seq: state.seq + 1,
          items: [
            ...state.items,
            {
              kind: 'assistant',
              id: next(state, 'r'),
              text: e.delta,
              streaming: true,
            },
          ],
        };
      }
      case 'tool_call':
        if (
          state.items.some(
            (item) =>
              item.kind === 'tool' &&
              item.turn === state.turn &&
              item.correlation === e.id,
          )
        )
          return state;
        return {
          ...state,
          seq: state.seq + 1,
          items: [
            ...closeStreaming(state.items),
            {
              kind: 'tool',
              id: next(state, 't'),
              correlation: e.id,
              turn: state.turn,
              name: e.name,
              state: 'running',
              summary: '',
            },
          ],
        };
      case 'tool_result':
        return {
          ...state,
          items: patch(
            state.items,
            (i) =>
              i.kind === 'tool' &&
              i.turn === state.turn &&
              i.correlation === e.id &&
              i.name === e.name &&
              i.state === 'running',
            (i) => ({
              ...(i as Extract<Item, { kind: 'tool' }>),
              state: e.ok ? 'ok' : 'error',
              summary:
                e.cliReportFailure === true
                  ? e.summary
                  : shownSummary(e.name, e.summary, e.ok),
              ...(e.name === 'app_runreport' && !e.ok
                ? {
                    reportFailure: reportFailureReason(e.reportFailure),
                    cliReportFailure:
                      e.cliReportFailure === true ? true : undefined,
                  }
                : { reportFailure: undefined, cliReportFailure: undefined }),
              ...(e.report && reportPresentation(e.name, e.report.result, e.ok)
                ? {
                    report: {
                      result: e.report.result,
                      href: reportLink(e.report.href),
                    },
                  }
                : {}),
              ...(e.ok && e.name === PROPOSE_MODEL_TOOL
                ? { modelReviewHref: modelReviewHref(e.modelReviewId) }
                : {}),
              ...(e.copy ? { copy: e.copy } : {}),
            }),
          ),
        };
      case 'approval_required':
        return {
          ...state,
          seq: state.seq + 1,
          items: [
            ...closeStreaming(state.items).filter(
              (i) => !(i.kind === 'approval' && i.approvalId === e.approvalId),
            ),
            {
              kind: 'approval',
              id: next(state, 'a'),
              approvalId: e.approvalId,
              summary: e.summary,
              preview: e.preview,
              state: 'pending',
              busy: false,
              message: '',
              detached: false,
            },
          ],
        };
      case 'approval_decided':
        return {
          ...state,
          items: patch(
            state.items,
            (i) => i.kind === 'approval' && i.approvalId === e.approvalId,
            (i) => ({
              ...(i as Extract<Item, { kind: 'approval' }>),
              state: e.status,
              busy: false,
              message: '',
            }),
          ),
        };
      case 'error':
        return {
          ...state,
          seq: state.seq + 1,
          items: [
            ...closeStreaming(state.items),
            {
              kind: 'note',
              id: next(state, 'n'),
              tone: 'error',
              text: e.message,
              ...(e.action ? { action: e.action } : {}),
            },
          ],
        };
      case 'done':
        return {
          ...state,
          running: false,
          stop: e.stop,
          items: closeStreaming(state.items),
        };
    }
  }
  const TOOL_LABELS: Record<string, string> = {
    app_definereport: shellTranslate(
      'app_shell.reducer.making_a_report_5d73a2',
    ),
    app_renamereport: shellTranslate(
      'app_shell.reducer.renaming_a_report_5cd35a',
    ),
    app_removereport: shellTranslate(
      'app_shell.reducer.removing_a_report_7ab462',
    ),
    app_removetransaction: shellTranslate(
      'app_shell.reducer.removing_transaction',
    ),
    app_runreport: shellTranslate('app_shell.reducer.running_a_report_ae9884'),
    app_describe: shellTranslate(
      'app_shell.reducer.looking_at_your_app_eaabc7',
    ),
    app_history: shellTranslate(
      'app_shell.reducer.checking_recent_changes_d92d42',
    ),
    approval_pending: shellTranslate(
      'app_shell.reducer.checking_what_needs_your_approval_823e18',
    ),
    app_setcalculation: shellTranslate(
      'app_shell.reducer.setting_up_a_calculated_field_8a15ad',
    ),
    app_loadrecords: shellTranslate('app_shell.reducer.loading_records_262b94'),
    app_extractmodel: shellTranslate(
      'app_shell.reducer.splitting_out_linked_records_8eed70',
    ),
    app_mergerecords: shellTranslate(
      'app_shell.reducer.merging_records_abf355',
    ),
  };
  function toolLabel(name: string): string {
    if (TOOL_LABELS[name]) return TOOL_LABELS[name];
    const words = name.replace(/^app_/, '').replace(/[_-]+/g, ' ').trim();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
  }
  function stepLabel(name: string): string {
    return (
      TOOL_LABELS[name] ??
      shellTranslate('app_shell.reducer.working_on_it_d55b6d')
    );
  }
  function stopNote(stop: TurnStop | null): string {
    switch (stop) {
      case 'max_steps':
      case 'max_tokens':
        return shellTranslate(
          'app_shell.reducer.i_stopped_to_keep_things_short_ask_me_to_continue_if_you_want_more_53518c',
        );
      case 'timeout':
        return shellTranslate(
          'app_shell.reducer.that_took_too_long_so_i_stopped_5d8f85',
        );
      case 'waiting':
        return shellTranslate(
          'app_shell.reducer.waiting_for_your_decision_nothing_has_changed_yet_0d5bc3',
        );
      case 'aborted':
        return shellTranslate('app_shell.reducer.stopped_f8ec77');
      default:
        return '';
    }
  }
  function announcement(state: DockState): string {
    if (state.running)
      return shellTranslate(
        'app_shell.reducer.the_assistant_is_working_f375cb',
      );
    return state.items.at(-1)?.kind === 'assistant'
      ? shellTranslate('app_shell.reducer.the_assistant_replied_a62ab0')
      : '';
  }
  function collapseFailures(items: Item[]): ViewItem[] {
    const out: ViewItem[] = [];
    for (const item of items) {
      const prev = out.at(-1);
      if (item.kind === 'tool' && item.state === 'error') {
        if (prev?.kind === 'tool' && prev.state === 'error') {
          const failures = ('failures' in prev ? prev.failures : 1) + 1;
          out[out.length - 1] = { ...item, id: prev.id, failures };
          continue;
        }
        out.push({ ...item, failures: 1 });
        continue;
      }
      out.push(item);
    }
    return out;
  }
  function workingStep(state: DockState): string {
    if (!state.running) return '';
    const last = state.items.at(-1);
    if (last?.kind === 'tool' && last.state === 'running')
      return stepLabel(last.name);
    if (last?.kind === 'approval' && last.state === 'pending')
      return shellTranslate(
        'app_shell.reducer.waiting_for_your_decision_027404',
      );
    if (last?.kind === 'assistant' && last.streaming)
      return shellTranslate('app_shell.reducer.writing_a_reply_28ab68');
    return shellTranslate('app_shell.reducer.thinking_a20d12');
  }
  function newestReplyId(items: Item[]): string | undefined {
    return items.findLast((i) => i.kind === 'assistant')?.id;
  }
  const FOLD_LINES = 7;
  const LINE_CHARS = 44;
  function foldsReply(text: string): boolean {
    let lines = 0;
    for (const line of text.split('\n'))
      lines += Math.max(1, Math.ceil(line.length / LINE_CHARS));
    return lines > FOLD_LINES;
  }
  const PHRASES_SHOWN = 2;
  const squash = (value: string) =>
    value.toLowerCase().replace(/[^a-z0-9]/g, '');
  const lowerFirst = (text: string) =>
    /^[A-Z][a-z]/.test(text)
      ? text.charAt(0).toLowerCase() + text.slice(1)
      : text;
  const upperFirst = (text: string) =>
    text.charAt(0).toUpperCase() + text.slice(1);
  function pluralNoun(word: string): string {
    if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
    if (/(?:s|x|z|ch|sh)$/i.test(word)) return `${word}es`;
    return `${word}s`;
  }
  const RECORD_WRITE =
    /^([a-z][a-z\d]*(?:[._-][a-z][a-z\d]*)*)[._-](create|update|delete|remove)$/i;
  const RECORD_VERB = {
    create: shellTranslate('app_shell.reducer.added_6b02e0'),
    update: shellTranslate('app_shell.reducer.updated_3a5ecc'),
    delete: shellTranslate('app_shell.reducer.deleted_b48ff3'),
    remove: shellTranslate('app_shell.reducer.deleted_b48ff3'),
  } as const;
  function recordWrite(name: string, def: StepDefinition) {
    const match = name.startsWith('app_') ? null : RECORD_WRITE.exec(name);
    if (!match) return;
    const key = match[1];
    const wanted = squash(key);
    const found = Object.entries(def.models).find(
      ([model, info]) => info?.label && squash(model) === wanted,
    );
    const label = found?.[1].label?.trim();
    // The model's label is its plural ("Orders"); its singular comes from the
    // same label. A label that does not look plural, or a key with no label,
    // gets a regular plural only for the many form.
    const one = label
      ? singularLabel(label)
      : humanize(key.replace(/[._-]/g, ' '));
    const many = label && label !== one ? label : pluralNoun(one);
    return {
      verb: RECORD_VERB[match[2].toLowerCase() as keyof typeof RECORD_VERB],
      one: lowerFirst(one),
      many: lowerFirst(many),
      key: `${match[2].toLowerCase() === 'remove' ? 'delete' : match[2].toLowerCase()}:${wanted}`,
    };
  }
  // Presentation-only provenance; never add flags to persisted messages or domain DTOs.
  const literalRows = new WeakSet<StepRow>();
  function stepRow(
    item: ViewItem & { kind: 'tool' },
    def: StepDefinition,
  ): StepRow {
    const failures = 'failures' in item ? item.failures : 1;
    const parsed =
      item.state === 'ok' && item.summary
        ? parseVersionSummary(item.summary, def, def)
        : null;
    const literal = parsed?.kind === 'unrecognized';
    const label =
      item.state === 'running'
        ? stepLabel(item.name)
        : item.reportFailure
          ? shellTranslate(reportFailureKey(item.reportFailure))
          : parsed?.kind === 'recognized'
            ? plainStep(parsed.summary, 'past')
            : item.summary ||
              (item.state === 'ok'
                ? stepLabel(item.name)
                : shellTranslate('app_shell.reducer.this_did_not_work_001a2b'));
    const cliReportFailed =
      item.state === 'error' && item.cliReportFailure === true;
    const row: StepRow = {
      id: item.id,
      label: cliReportFailed
        ? shellTranslate('app_shell.native.report.failed')
        : literal
          ? label
          : upperFirst(label),
      ...(cliReportFailed ? { detail: item.summary } : {}),
      state: item.state,
      failures,
    };
    if (literal) literalRows.add(row);
    return row;
  }
  function stepRows(items: ViewItem[], def: StepDefinition): StepRow[] {
    const rows: StepRow[] = [];
    const groups = new Map<string, { row: StepRow; n: number }>();
    for (const item of items) {
      if (item.kind === 'assistant') {
        rows.push({
          id: item.id,
          label: item.text.trim(),
          state: 'ok',
          failures: 1,
          narration: true,
        });
        continue;
      }
      if (item.kind !== 'tool') continue;
      const write =
        item.state === 'ok' ? recordWrite(item.name, def) : undefined;
      if (!write) {
        rows.push(stepRow(item, def));
        continue;
      }
      const group = groups.get(write.key);
      if (group) {
        group.n += 1;
        group.row.label = recordPhrase(write, group.n);
        continue;
      }
      const row: StepRow = {
        id: item.id,
        label: recordPhrase(write, 1),
        state: 'ok',
        failures: 1,
      };
      groups.set(write.key, { row, n: 1 });
      rows.push(row);
    }
    return rows;
  }
  function recordPhrase(
    write: NonNullable<ReturnType<typeof recordWrite>>,
    n: number,
  ) {
    return `${write.verb} ${n} ${n === 1 ? write.one : write.many}`;
  }
  function stepsLine(rows: StepRow[], failed: boolean): string {
    if (failed)
      return shellTranslate('app_shell.reducer.something_didnt_work_217fd6');
    const done: StepRow[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      if (row.state === 'ok' && !row.narration && !seen.has(row.label)) {
        seen.add(row.label);
        done.push(row);
      }
    }
    if (done.length === 0)
      return shellTranslate('app_shell.reducer.working_on_it_d55b6d');
    const shown = done
      .slice(0, PHRASES_SHOWN)
      .map((row, i) =>
        literalRows.has(row)
          ? row.label
          : i === 0
            ? upperFirst(row.label)
            : lowerFirst(row.label),
      )
      .join(' · ');
    const more = done.length - PHRASES_SHOWN;
    return more > 0
      ? shellTranslate('app_shell.reducer.and_more_aa4ef3', {
          shown: shown,
          more: more,
        })
      : shown;
  }
  function groupTurns(
    state: DockState,
    definition: StepDefinition = { models: {} },
  ): TurnView[] {
    const items = collapseFailures(state.items);
    const out: TurnView[] = [];
    let start = 0;
    while (start < items.length) {
      let end = start + 1;
      while (end < items.length && items[end].kind !== 'user') end += 1;
      const turn = items.slice(start, end);
      start = end;
      const tools = turn.filter(
        (i): i is ViewItem & { kind: 'tool' } => i.kind === 'tool',
      );
      if (tools.length === 0) {
        out.push(...(turn as TurnView[]));
        continue;
      }
      // One reply per turn: the final text. Earlier chunks (the engine
      // narrating between tool calls) move into the steps list.
      const replies = turn.filter((i) => i.kind === 'assistant');
      const finalReply = replies.at(-1);
      const rows = stepRows(
        turn.filter(
          (i) =>
            i.kind === 'tool' || (i.kind === 'assistant' && i !== finalReply),
        ),
        definition,
      );
      const failed = rows.findLast((r) => !r.narration)?.state === 'error';
      const live = state.running && end === items.length;
      const asked = turn[0].kind === 'user' ? turn[0].text : '';
      const steps: StepsView = {
        kind: 'steps',
        id: tools[0].id,
        rows,
        live,
        failed: failed && !live,
        line: live ? `${workingStep(state)}…` : stepsLine(rows, failed),
        retry: asked,
      };
      const reports: ReportView[] = tools.flatMap((t) =>
        t.report || t.reportHref
          ? [
              {
                kind: 'report' as const,
                id: `${t.id}:report`,
                ...(t.report ? { report: t.report } : {}),
                ...(asked ? { asked } : {}),
                ...(t.reportHref ? { href: t.reportHref } : {}),
              },
            ]
          : [],
      );
      const rest = turn.filter(
        (i) =>
          i.kind !== 'tool' && !(i.kind === 'assistant' && i !== finalReply),
      ) as TurnView[];
      const lastReply = rest.findLastIndex((i) => i.kind === 'assistant');
      const at = lastReply === -1 ? rest.length : lastReply + 1;
      const first = rest[0]?.kind === 'user' ? 1 : 0;
      out.push(
        ...rest.slice(0, first),
        steps,
        ...rest.slice(first, at),
        ...reports,
        ...tools.flatMap((tool) =>
          tool.modelReviewHref
            ? [
                {
                  kind: 'model-review' as const,
                  id: `${tool.id}:model-review`,
                  href: tool.modelReviewHref,
                },
              ]
            : [],
        ),
        ...rest.slice(at),
      );
    }
    return out;
  }
  return {
    initialState,
    reduce,
    toolLabel,
    stepLabel,
    stopNote,
    announcement,
    collapseFailures,
    workingStep,
    newestReplyId,
    foldsReply,
    groupTurns,
  };
}
export const {
  initialState,
  reduce,
  toolLabel,
  stepLabel,
  stopNote,
  announcement,
  collapseFailures,
  workingStep,
  newestReplyId,
  foldsReply,
  groupTurns,
} = createLocalizedReducer();
