import { interfaceCount } from '../../i18n/count.js';
import { api } from './api.ts';
import { createLocalizedCommandSummary, plainStep } from './command-summary.ts';
import type { ChangeCardView, ChangesState } from './types.ts';

type Write = { generation?: number };
export interface QuickEdit {
  label?: string;
  choices?: string[];
  /** Which field of a "new table" change. */
  field?: string;
}
export type PillState = 'ready' | 'checking' | 'blocked';
export interface PillPlan {
  count: number;
  state: PillState;
  /** "changes waiting" beside the count chip (wide screens). */
  long: string;
  /** "waiting" beside the count chip (phones, under 480px). */
  short: string;
  /** Screen readers hear one stable sentence whatever the width. */
  label: string;
}
export type CardKind = 'table' | 'field' | 'data' | 'report' | 'other';
export interface QuickEditField {
  /** `field` of the PATCH (a "new table" change names one of its fields). */
  field?: string;
  /** What the choice list is called on screen. */
  name: string;
  choices: string[];
}
export interface QuickEditPlan {
  /** The current name (label) of the new thing, or null when it has none to edit. */
  label: string | null;
  labelName: string;
  fields: QuickEditField[];
}
export type CardRow =
  | { kind: 'card'; card: ChangeCardView }
  | { kind: 'group'; id: string; title: string; cards: ChangeCardView[] };
export interface ReplyBlock {
  count: number;
  /** What each change is, plain words (the first few). */
  lines: string[];
  more: number;
  /** Questions still unanswered: Review leads while any are open. */
  questions: number;
  /** The open questions' text, shown when the pill opens (answered in Review). */
  questionTexts: string[];
  /** `review`: Review is the main button; `apply`: Apply is. */
  lead: 'review' | 'apply';
  /** One small change the owner asked for: the main button reads "Apply now". */
  applyNow: boolean;
  /** Apply is offered (nothing blocks and the check is done). */
  canApply: boolean;
  /** Plain "N changes waiting" for the block's heading and screen readers. */
  label: string;
}

import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
/** Request-local presentation helpers. Canonical persisted command grammar stays unchanged. */
export function createLocalizedChanges(
  shellTranslate: InterfaceTranslator = englishTranslate,
  locale = 'en',
) {
  const { plainStep } = createLocalizedCommandSummary(shellTranslate, locale);
  const CHANGES_WAITING_NAME = 'Changes waiting';
  function applySummary(count: number): string {
    return `Apply ${count} waiting change${count === 1 ? '' : 's'}`;
  }
  function isApplySummary(summary: string): boolean {
    return /^Apply \d+ waiting changes?$/.test(summary);
  }
  const plural = (count: number, word: string): string =>
    interfaceCount(count, word, shellTranslate, locale);
  const batchUndoConfirmation = (count: number): string =>
    shellTranslate(
      new Intl.PluralRules(locale).select(count) === 'one'
        ? 'app_shell.history.batch_undo_one'
        : 'app_shell.history.batch_undo_other',
      { count: new Intl.NumberFormat(locale).format(count) },
    );
  const call = <T>(path: string, method: string, body?: unknown) =>
    api<T>(`/api/shell/changes${path}`, { method, body, target: null });
  const changesApi = {
    get: () => call<ChangesState>('', 'GET'),
    removeCard: (id: string, w: Write = {}) =>
      call<ChangesState>(`/cards/${encodeURIComponent(id)}/remove`, 'POST', w),
    restoreCard: (id: string, w: Write = {}) =>
      call<ChangesState>(`/cards/${encodeURIComponent(id)}/restore`, 'POST', w),
    editCard: (id: string, edit: QuickEdit, w: Write = {}) =>
      call<ChangesState>(`/cards/${encodeURIComponent(id)}`, 'PATCH', {
        ...edit,
        ...w,
      }),
    /** `expect` is the digest of the state the owner reviewed (409: review again). */
    apply: (
      expect: string,
      w: Write & { welcomeAttempt?: string } = {},
      source?: 'chat',
    ) =>
      call<{ id: string; status: string }>('/apply', 'POST', {
        expect,
        ...w,
        ...(source ? { source } : {}),
      }),
    /** Comment on one change: the assistant revises that card (never applies). */
    comment: (id: string, text: string) =>
      call<ChangesState>(`/cards/${encodeURIComponent(id)}/comment`, 'POST', {
        text,
      }),
    /** Click a choice of a review question (`choice` is its index). */
    answer: (questionId: string, choice: number, w: Write = {}) =>
      call<ChangesState>(
        `/questions/${encodeURIComponent(questionId)}/answer`,
        'POST',
        { choice, ...w },
      ),
    /** "Remove those too": the flagged change and every other that needs the same removed one. */
    removeDependents: (id: string, w: Write = {}) =>
      call<ChangesState>(
        `/cards/${encodeURIComponent(id)}/remove-dependents`,
        'POST',
        w,
      ),
    discard: (w: Write & { workbookRevision?: string } = {}) =>
      call<ChangesState>('/discard', 'POST', w),
    /** "Put them back" after a discard. */
    restoreDiscarded: (w: Write = {}) =>
      call<ChangesState>('/restore', 'POST', w),
    /** `expect` is `lastApplied.undoDigest`. */
    undo: (batchId: string, expect: string) =>
      call<{ batchId: string; version: number; summary: string }>(
        '/undo',
        'POST',
        { batchId, expect },
      ),
  };
  function planPill(changes: ChangesState | null | undefined): PillPlan | null {
    if (!changes || changes.count <= 0) return null;
    const count = changes.count;
    const state: PillState =
      changes.checkState === 'blocked' || changes.blockers.length
        ? 'blocked'
        : changes.checkState === 'stale' || changes.checkState === 'checking'
          ? 'checking'
          : 'ready';
    const one = new Intl.PluralRules(locale).select(count) === 'one';
    const waiting = shellTranslate(
      one ? 'app_shell.count.waiting_one' : 'app_shell.count.waiting_other',
      {
        count: new Intl.NumberFormat(locale).format(count),
      },
    );
    const label = shellTranslate(
      one
        ? 'app_shell.count.waiting_label_one'
        : 'app_shell.count.waiting_label_other',
    );
    return {
      count,
      state,
      // The count rides in the pill's own number chip, except while checking.
      long:
        state === 'blocked'
          ? shellTranslate('app_shell.changes.needs_a_look_7c7e1f', {
              waiting: waiting,
            })
          : state === 'checking'
            ? waiting
            : label,
      short:
        state === 'blocked'
          ? shellTranslate('app_shell.changes.needs_a_look_5ce96f')
          : state === 'checking'
            ? waiting
            : label,
      label:
        state === 'blocked'
          ? shellTranslate('app_shell.changes.needs_a_look_review_e3ead4', {
              waiting: waiting,
            })
          : state === 'checking'
            ? shellTranslate('app_shell.changes.checking_review_c90978', {
                waiting: waiting,
              })
            : shellTranslate('app_shell.changes.review_2ed2e4', {
                waiting: waiting,
              }),
    };
  }
  const KIND: Record<string, CardKind> = {
    defineModel: 'table',
    removeModel: 'table',
    addField: 'field',
    renameField: 'field',
    removeField: 'field',
    hideField: 'field',
    changeFieldType: 'field',
    setCalculation: 'field',
    loadRecords: 'data',
    mergeRecords: 'data',
    extractModel: 'data',
    defineReport: 'report',
    renameReport: 'report',
    removeReport: 'report',
  };
  function cardKind(card: ChangeCardView): CardKind {
    const type = card.commands[0]?.type;
    return (typeof type === 'string' && KIND[type]) || 'other';
  }
  const text = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value : null;
  function planQuickEdit(card: ChangeCardView): QuickEditPlan | null {
    if (card.status !== 'active' || card.opaque || !card.editable) return null;
    // An imported table is its definition plus its loads: only the definition is edited.
    if (
      card.commands.length !== 1 &&
      !(card.source === 'import' && card.commands[0]?.type === 'defineModel')
    )
      return null;
    const command = card.commands[0];
    const choicesOf = (def: unknown): string[] | null => {
      const d = def as { type?: unknown; choices?: unknown } | null;
      return d?.type === 'choice' &&
        Array.isArray(d.choices) &&
        d.choices.every((c) => typeof c === 'string')
        ? (d.choices as string[])
        : null;
    };
    if (command.type === 'addField' || command.type === 'changeFieldType') {
      const def = (
        command.type === 'addField' ? command.definition : command.to
      ) as { label?: unknown } | undefined;
      const name = text(def?.label) ?? text(command.field) ?? '';
      const choices = choicesOf(def);
      return {
        label: name,
        labelName: shellTranslate('app_shell.changes.name_dcd1d5'),
        fields: choices
          ? [
              {
                name: shellTranslate('app_shell.changes.choices_2f75b6'),
                choices,
              },
            ]
          : [],
      };
    }
    if (command.type === 'defineModel') {
      const fields = Object.entries(
        (command.fields ?? {}) as Record<string, unknown>,
      ).flatMap(([field, def]) => {
        const choices = choicesOf(def);
        const label = text((def as { label?: unknown }).label) ?? field;
        return choices
          ? [
              {
                field,
                name: shellTranslate('app_shell.changes.choices_93e9b7', {
                  label: label,
                }),
                choices,
              },
            ]
          : [];
      });
      return {
        label: text(command.label) ?? text(command.name) ?? '',
        labelName: shellTranslate('app_shell.changes.name_dcd1d5'),
        fields,
      };
    }
    return null;
  }
  function quickEditCalls(
    plan: QuickEditPlan,
    next: { label: string; choices: string[][] },
  ): QuickEdit[] {
    const calls: QuickEdit[] = [];
    const addField =
      plan.fields.length > 0 && plan.fields[0].field === undefined;
    const label = next.label.trim();
    if (plan.label !== null && label && label !== plan.label) {
      // A "new field" change keeps its label and choices in one command; a "new
      // table" change sends the table's name without `field`.
      calls.push({ label });
    }
    plan.fields.forEach((f, i) => {
      const choices = (next.choices[i] ?? f.choices)
        .map((c) => c.trim())
        .filter(Boolean);
      if (JSON.stringify(choices) === JSON.stringify(f.choices)) return;
      calls.push(addField ? { choices } : { field: f.field, choices });
    });
    return calls;
  }
  function overwriteLines(changes: ChangesState): string[] {
    const o = changes.overwrites;
    const replaced = (o?.recordsUpdated ?? 0) + (o?.recordsMerged ?? 0);
    const lines = [
      replaced === 0
        ? shellTranslate(
            'app_shell.changes.no_existing_records_are_replaced_6d57d2',
          )
        : shellTranslate('app_shell.changes.replaced_8219d8', {
            value1: plural(replaced, 'existing record'),
          }),
    ];
    if (o && (o.archivedValues > 0 || o.archivedTables > 0))
      lines.push(
        shellTranslate(
          'app_shell.changes.kept_aside_so_undo_can_bring_them_back_7eb7e4',
          { value1: plural(o.archivedValues, 'value') },
        ),
      );
    return lines;
  }
  const isChecking = (changes: ChangesState): boolean =>
    changes.checkState === 'stale' || changes.checkState === 'checking';
  function dependencyActions(
    card: ChangeCardView,
  ): { putBack: string | null } | null {
    const flag = card.checks.find((c) => c.code === 'depends_on_removed');
    if (!flag || card.status !== 'active') return null;
    return { putBack: flag.cause || null };
  }
  const activeCards = (changes: ChangesState): ChangeCardView[] =>
    changes.cards
      .filter((c) => c.status === 'active')
      .sort((a, b) => a.position - b.position);
  const removedCards = (changes: ChangesState): ChangeCardView[] =>
    changes.cards
      .filter((c) => c.status === 'removed')
      .sort((a, b) => a.position - b.position);
  const groupTitle = (group: string): string =>
    group.startsWith('import:') || group.startsWith('cloud-import:')
      ? shellTranslate('app_shell.changes.imported_from_your_workbook_a0d96a')
      : shellTranslate('app_shell.changes.changes_bbd4b6');
  function groupCards(cards: ChangeCardView[]): CardRow[] {
    const rows: CardRow[] = [];
    for (const card of cards) {
      const last = rows[rows.length - 1];
      if (card.group && last?.kind === 'group' && last.id === card.group)
        last.cards.push(card);
      else if (card.group)
        rows.push({
          kind: 'group',
          id: card.group,
          title: groupTitle(card.group),
          cards: [card],
        });
      else rows.push({ kind: 'card', card });
    }
    return rows;
  }
  function cardSummary(card: ChangeCardView): string {
    if (card.opaque) {
      const refresh = /^Refresh workbook: (\d+) new sales?, (\d+) items?$/.exec(
        card.summary,
      );
      if (refresh)
        return shellTranslate('app_shell.workbook_refresh.change_summary', {
          sales: plural(Number(refresh[1]), 'new workbook sale'),
          items: plural(Number(refresh[2]), 'workbook sale item'),
        });
    }
    if (card.commands.some(({ type }) => type === 'setBusinessSettings'))
      return shellTranslate('app_shell.business_settings.summary');
    if (!card.workbookTable) return card.summary;
    const { label, fields, rows } = card.workbookTable;
    const pluralRules = new Intl.PluralRules(locale);
    const fieldForm = pluralRules.select(fields) === 'one' ? 'one' : 'other';
    const rowForm = pluralRules.select(rows) === 'one' ? 'one' : 'other';
    const number = new Intl.NumberFormat(locale);
    return shellTranslate(
      rows
        ? `app_shell.changes.workbook_table_${fieldForm}_${rowForm}`
        : `app_shell.changes.workbook_table_${fieldForm}`,
      {
        label,
        fields: number.format(fields),
        ...(rows ? { rows: number.format(rows) } : {}),
      },
    );
  }
  function heldDetail(changes: ChangesState): string | null {
    return changes.heldReason === 'workbook_import'
      ? shellTranslate('app_shell.changes.workbook_hold')
      : changes.held;
  }
  function applyBlock(changes: ChangesState): string | null {
    if (changes.held) return heldDetail(changes);
    if (changes.blockers.length)
      return shellTranslate('app_shell.changes.cant_apply_yet_923996');
    if (changes.checkState === 'stale' || changes.checkState === 'checking')
      return shellTranslate('app_shell.changes.checking_your_changes_05dedc');
    if (!changes.canApply)
      return shellTranslate(
        'app_shell.changes.these_changes_are_not_ready_to_apply_yet_454ddf',
      );
    return null;
  }
  const undoBlockedNote = (count: number): string =>
    shellTranslate('app_shell.changes.apply_or_discard_your_first_e57d9b', {
      value1: plural(count, 'waiting change'),
    });
  function planReplyBlock(
    changes: ChangesState | null | undefined,
  ): ReplyBlock | null {
    if (!changes || changes.count <= 0) return null;
    const active = changes.cards.filter((c) => c.status === 'active');
    const open = active.flatMap((c) =>
      c.questions.filter((q) => q.state === 'open'),
    );
    const questions = open.length;
    const lines = active
      .slice(0, 4)
      .map((c) =>
        plainStep(
          cardSummary(c) || shellTranslate('app_shell.changes.a_change_207f6b'),
        ),
      );
    return {
      count: changes.count,
      lines,
      more: Math.max(0, active.length - lines.length),
      questions,
      questionTexts: open.map((q) => q.text),
      lead: questions > 0 || !changes.canApply ? 'review' : 'apply',
      // A question open means Review leads, even for a small addition.
      applyNow: changes.applyNow && questions === 0,
      canApply: changes.canApply,
      label: shellTranslate(
        new Intl.PluralRules(locale).select(changes.count) === 'one'
          ? 'app_shell.count.waiting_one'
          : 'app_shell.count.waiting_other',
        {
          count: new Intl.NumberFormat(locale).format(changes.count),
        },
      ),
    };
  }
  const openQuestions = (changes: ChangesState) =>
    changes.cards
      .filter((c) => c.status === 'active')
      .flatMap((c) => c.questions.filter((q) => q.state === 'open'));
  return {
    CHANGES_WAITING_NAME,
    applySummary,
    isApplySummary,
    plural,
    batchUndoConfirmation,
    changesApi,
    planPill,
    cardKind,
    planQuickEdit,
    quickEditCalls,
    overwriteLines,
    isChecking,
    dependencyActions,
    activeCards,
    removedCards,
    groupTitle,
    groupCards,
    applyBlock,
    cardSummary,
    heldDetail,
    undoBlockedNote,
    planReplyBlock,
    openQuestions,
  };
}
export const {
  CHANGES_WAITING_NAME,
  applySummary,
  isApplySummary,
  plural,
  changesApi,
  planPill,
  cardKind,
  planQuickEdit,
  quickEditCalls,
  overwriteLines,
  isChecking,
  dependencyActions,
  activeCards,
  removedCards,
  groupTitle,
  groupCards,
  applyBlock,
  undoBlockedNote,
  planReplyBlock,
  openQuestions,
} = createLocalizedChanges();
