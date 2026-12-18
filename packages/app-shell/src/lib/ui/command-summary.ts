import type { GeneratedExpression } from '@happyvertical/smrt-core';
import type { Command } from '../../engine/commands.ts';
import { interfaceCount } from '../../i18n/count.js';
import { createLocalizedFields, fieldLabel, humanize } from './fields.ts';
import { createLocalizedFormula } from './formula.ts';
import type { FieldDef, TransactionBinding } from './types.ts';
/** Presentation provenance only; never persisted on domain or transport objects. */
export type ParsedVersionSummary =
  | { kind: 'recognized'; summary: string }
  | { kind: 'unrecognized'; raw: string }
  | { kind: 'absent' };
export interface SummaryDefinition {
  models: Record<
    string,
    {
      label?: string;
      fields: Record<string, FieldDef>;
      methods?: Record<string, unknown>;
    }
  >;
  reports?: Record<string, { label?: string; spec?: { title?: string } }>;
  transactions?: readonly TransactionBinding[];
}

import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
/** Request-local presentation helpers. Canonical persisted command grammar stays unchanged. */
export function createLocalizedCommandSummary(
  shellTranslate: InterfaceTranslator = englishTranslate,
  locale = 'en',
) {
  const { formulaWords } = createLocalizedFormula(shellTranslate, locale);
  const { fieldLabel, humanize } = createLocalizedFields(
    shellTranslate,
    locale,
  );
  const text = (value: unknown, fallback: string) =>
    typeof value === 'string' && value.trim() ? value.trim() : fallback;
  const count = (n: number) =>
    interfaceCount(n, 'record', shellTranslate, locale);
  function commandSummary(
    input: Command | Record<string, unknown>,
    before?: SummaryDefinition,
    after?: SummaryDefinition,
    preview: Record<string, unknown> = {},
  ): string {
    const command = input as Record<string, unknown>;
    const key = String(command.model ?? command.name ?? '');
    const model = after?.models[key] ?? before?.models[key];
    const modelName = text(
      preview.modelLabel,
      model?.label ||
        humanize(key) ||
        shellTranslate('app_shell.vocabulary.records'),
    );
    const field = (name: unknown, definition = before) => {
      const key = String(name ?? '');
      const def =
        definition?.models[String(command.model)]?.fields[key] ??
        before?.models[String(command.model)]?.fields[key];
      return fieldLabel(key, def ?? { type: 'text' });
    };
    const fieldName = text(
      preview.fieldLabel,
      field(command.field, after ?? before),
    );
    const report =
      after?.reports?.[String(command.name ?? command.to)] ??
      before?.reports?.[String(command.name ?? command.from)];
    const reportDef = command.definition as
      | { label?: string; spec?: { title?: string } }
      | undefined;
    const reportName =
      reportDef?.label ??
      reportDef?.spec?.title ??
      report?.label ??
      report?.spec?.title ??
      shellTranslate('app_shell.command_summary.the_selected_report_79487f');
    switch (command.type) {
      case 'defineModel':
        return shellTranslate('app_shell.command_summary.add_model_99b940', {
          value1: text(command.label, modelName),
        });
      case 'removeModel':
        return shellTranslate('app_shell.command_summary.remove_model_246b40', {
          modelName: modelName,
        });
      case 'addField': {
        const def = command.definition as FieldDef | undefined;
        return shellTranslate('app_shell.command_summary.add_field_in_a8bbe2', {
          value1: def ? fieldLabel(String(command.field), def) : fieldName,
          modelName: modelName,
        });
      }
      case 'removeField':
        return shellTranslate(
          'app_shell.command_summary.remove_field_in_d5e6ac',
          { fieldName: fieldName, modelName: modelName },
        );
      case 'hideField':
        return shellTranslate(
          'app_shell.command_summary.hide_field_in_f1c71b',
          { fieldName: fieldName, modelName: modelName },
        );
      case 'renameField': {
        const from = field(command.from);
        const to = field(command.to, after);
        return from === to
          ? shellTranslate(
              'app_shell.command_summary.change_field_link_in_5355bf',
              { from: from, modelName: modelName },
            )
          : shellTranslate(
              'app_shell.command_summary.rename_field_to_in_61ad8f',
              { from: from, to: to, modelName: modelName },
            );
      }
      case 'changeFieldType':
        return shellTranslate(
          'app_shell.command_summary.change_field_type_in_460ceb',
          { fieldName: fieldName, modelName: modelName },
        );
      case 'setCalculation': {
        const formula = command.calculated
          ? formulaWords(
              command.calculated as GeneratedExpression,
              model?.fields ?? {},
            )
          : '';
        return shellTranslate(
          'app_shell.command_summary.calculation_in_daa6d1',
          {
            value1:
              command.calculated === null
                ? shellTranslate('app_shell.vocabulary.remove')
                : shellTranslate('app_shell.vocabulary.change'),
            fieldName: fieldName,
            modelName: modelName,
            value4: formula ? ` = ${formula}` : '',
          },
        );
      }
      case 'loadRecords':
        return shellTranslate('app_shell.command_summary.load_into_53a34c', {
          value1: count(
            Array.isArray(command.rows)
              ? command.rows.length
              : Number(command.count ?? 0),
          ),
          modelName: modelName,
        });
      case 'mergeRecords':
        return shellTranslate('app_shell.command_summary.merge_in_ef679e', {
          value1: count(
            Array.isArray(command.merge)
              ? command.merge.length
              : Number(preview.removed ?? command.count ?? 0),
          ),
          modelName: modelName,
        });
      case 'extractModel':
        return shellTranslate(
          'app_shell.command_summary.make_linked_records_from_in_e6c210',
          { fieldName: fieldName, modelName: modelName },
        );
      case 'setBusinessSettings':
        return shellTranslate('app_shell.business_settings.summary');
      case 'setAppExperience':
        return shellTranslate('app_shell.command_summary.set_app_experience');
      case 'defineTransaction':
      case 'removeTransaction': {
        const removing = command.type === 'removeTransaction';
        const explicit = command.definition as TransactionBinding | undefined;
        const name = String(explicit?.model ?? command.model ?? '');
        const definition = removing ? before : (after ?? before);
        const binding =
          explicit ??
          definition?.transactions?.find((entry) => entry.model === name);
        const label = text(
          definition?.models[name]?.label,
          humanize(name) || modelName,
        );
        const relation = binding?.lines;
        if (!relation)
          return shellTranslate(
            removing
              ? 'app_shell.command_summary.remove_transaction'
              : 'app_shell.command_summary.define_transaction',
            { modelName: label },
          );
        const line = definition?.models[relation.model];
        return shellTranslate(
          removing
            ? 'app_shell.command_summary.remove_transaction_roles'
            : 'app_shell.command_summary.define_transaction_roles',
          {
            modelName: label,
            lineModel: text(line?.label, humanize(relation.model)),
            parentField: text(
              line?.fields[relation.parentField]?.label,
              humanize(relation.parentField),
            ),
            quantity: text(
              line?.fields[relation.quantity]?.label,
              humanize(relation.quantity),
            ),
            unitPrice: text(
              line?.fields[relation.unitPrice]?.label,
              humanize(relation.unitPrice),
            ),
          },
        );
      }
      case 'defineSalePosting':
        return 'Set up sales and stock posting';
      case 'defineReport':
        return shellTranslate('app_shell.command_summary.report_6265f8', {
          value1: before?.reports?.[String(command.name)]
            ? shellTranslate('app_shell.vocabulary.change')
            : shellTranslate('app_shell.vocabulary.add'),
          reportName: reportName,
        });
      case 'renameReport':
        return shellTranslate(
          'app_shell.command_summary.change_report_link_c97a92',
          { reportName: reportName },
        );
      case 'removeReport':
        return shellTranslate(
          'app_shell.command_summary.remove_report_5fdab4',
          { reportName: reportName },
        );
      case 'addMethod':
        return before?.models[key]?.methods?.[String(command.name)]
          ? shellTranslate('app_shell.command_summary.change_code_in_d53f7e', {
              modelName: modelName,
            })
          : shellTranslate('app_shell.command_summary.add_code_to_860a93', {
              modelName: modelName,
            });
      case 'enableRecipe':
        return shellTranslate(
          'app_shell.command_summary.enable_recipe_af7384',
          { value1: humanize(String(command.recipe ?? '')) },
        );
      case 'importTemplate':
        return shellTranslate(
          'app_shell.command_summary.import_app_template_a5ade0',
        );
      case 'exportTemplate':
        return shellTranslate(
          'app_shell.command_summary.export_app_template_fa91a1',
        );
      case 'cleanUp':
        return shellTranslate(
          'app_shell.command_summary.clean_up_older_changes_86ec84',
        );
      case 'undoTo':
        return shellTranslate('app_shell.command_summary.undo_changes_ba0624');
      case 'undo': {
        const kinds = preview.undoKinds as
          | { kind: string; modelLabel?: string; fieldLabel?: string }[]
          | undefined;
        const step = kinds?.[0];
        if (!step)
          return shellTranslate(
            'app_shell.command_summary.undo_the_latest_change_4a32e3',
          );
        const actions: Record<string, string> = {
          loadRecords: shellTranslate(
            'app_shell.command_summary.load_into_e581f5',
          ),
          mergeRecords: shellTranslate(
            'app_shell.command_summary.merge_in_8cca1f',
          ),
          extractModel: shellTranslate(
            'app_shell.command_summary.linked_records_in_319a27',
          ),
          calculation: shellTranslate(
            'app_shell.command_summary.calculation_in_9fec51',
          ),
          convertColumn: shellTranslate(
            'app_shell.command_summary.field_type_change_in_4871e1',
          ),
        };
        const action =
          actions[step.kind] ??
          shellTranslate('app_shell.command_summary.change_in_9dbb0f');
        return shellTranslate('app_shell.command_summary.undo_d515e3', {
          action: action,
          value2:
            step.modelLabel ??
            shellTranslate('app_shell.vocabulary.the_selected_model'),
        });
      }
      default:
        return shellTranslate(
          'app_shell.command_summary.change_your_app_e0964b',
        );
    }
  }
  function parsedVersionCaption(
    raw: string,
    before?: SummaryDefinition,
    after?: SummaryDefinition,
  ): string | null {
    const summary = raw.replace(/^\[[^\]]*\]\s*/, '');
    if (summary.startsWith('undo: ')) {
      const original = versionSummary(
        summary.slice(6).split('; skipped ')[0],
        after,
        before,
      );
      return shellTranslate('app_shell.command_summary.undo_76898b', {
        value1: original.charAt(0).toLowerCase(),
        value2: original.slice(1),
      });
    }
    let m: RegExpMatchArray | null;
    const format = (command: Record<string, unknown>) =>
      commandSummary(command, before, after);
    m = summary.match(/^load (\d+) (\w+) records$/);
    if (m)
      return format({ type: 'loadRecords', count: Number(m[1]), model: m[2] });
    m = summary.match(/^merge (\d+) (\w+) records into /);
    if (m)
      return format({ type: 'mergeRecords', count: Number(m[1]), model: m[2] });
    m = summary.match(/^extract (\w+)\.(\w+) into (\w+)$/);
    if (m)
      return format({
        type: 'extractModel',
        model: m[1],
        field: m[2],
        into: m[3],
      });
    m = summary.match(/^set calculation (\w+)\.(\w+)$/);
    if (m)
      return format({
        type: 'setCalculation',
        model: m[1],
        field: m[2],
        calculated: after?.models[m[1]]?.fields[m[2]]?.calculated ?? null,
      });
    m = summary.match(/^rename (\w+)\.(\w+) -> (\w+)$/);
    if (m)
      return format({ type: 'renameField', model: m[1], from: m[2], to: m[3] });
    m = summary.match(/^(add|remove|hide|change) (\w+)\.(\w+)(?: .*)?$/);
    if (m)
      return format({
        type: (
          {
            add: 'addField',
            remove: 'removeField',
            hide: 'hideField',
            change: 'changeFieldType',
          } as Record<string, string>
        )[m[1]],
        model: m[2],
        field: m[3],
        definition: after?.models[m[2]]?.fields[m[3]],
      });
    m = summary.match(/^(define|remove model) (\w+)$/);
    if (m)
      return format({
        type: m[1] === 'define' ? 'defineModel' : 'removeModel',
        name: m[2],
        model: m[2],
      });
    m = summary.match(/^remove transaction view for (\w+)$/);
    if (m) return format({ type: 'removeTransaction', model: m[1] });
    m = summary.match(
      /^define (?:sale|order|invoice|purchase-order) transaction for (\w+)$/,
    );
    if (m) return format({ type: 'defineTransaction', model: m[1] });
    m = summary.match(/^(define|remove) report (\w+)$/);
    if (m)
      return format({
        type: m[1] === 'define' ? 'defineReport' : 'removeReport',
        name: m[2],
      });
    m = summary.match(/^rename report (\w+) -> (\w+)$/);
    if (m) return format({ type: 'renameReport', from: m[1], to: m[2] });
    m = summary.match(/^(add|replace) method (\w+)\./);
    if (m)
      return m[1] === 'replace'
        ? shellTranslate('app_shell.command_summary.change_code_in_7e1805', {
            value1:
              after?.models[m[2]]?.label ??
              before?.models[m[2]]?.label ??
              humanize(m[2]),
          })
        : format({ type: 'addMethod', model: m[2] });
    m = summary.match(/^enable (\w+)$/);
    if (m) return format({ type: 'enableRecipe', recipe: m[1] });
    if (summary === 'empty app')
      return shellTranslate('app_shell.command_summary.new_app_747f14');
    if (summary.startsWith('clean up:'))
      return shellTranslate(
        'app_shell.command_summary.clean_up_older_changes_86ec84',
      );
    if (summary === 'import template')
      return shellTranslate(
        'app_shell.command_summary.import_app_template_a5ade0',
      );
    if (summary.startsWith('undo '))
      return shellTranslate('app_shell.command_summary.undo_changes_ba0624');
    if (summary.includes('published '))
      return shellTranslate('app_shell.command_summary.publish_draft_b59a5e');
    return null;
  }
  function parseVersionSummary(
    raw: string | null | undefined,
    before?: SummaryDefinition,
    after?: SummaryDefinition,
  ): ParsedVersionSummary {
    if (raw === null || raw === undefined || raw === '')
      return { kind: 'absent' };
    const summary = parsedVersionCaption(raw, before, after);
    return summary === null
      ? { kind: 'unrecognized', raw }
      : { kind: 'recognized', summary };
  }
  /** Preserve the legacy public fallback; callers needing raw prose use parseVersionSummary. */
  function versionSummary(
    raw: string,
    before?: SummaryDefinition,
    after?: SummaryDefinition,
  ): string {
    return (
      parsedVersionCaption(raw, before, after) ??
      shellTranslate('app_shell.command_summary.change_your_app_e0964b')
    );
  }
  const PAST: Record<string, string> = {
    Add: shellTranslate('app_shell.command_summary.added_6b02e0'),
    Remove: shellTranslate('app_shell.command_summary.removed_4118fb'),
    Change: shellTranslate('app_shell.command_summary.changed_2a6141'),
    Hide: shellTranslate('app_shell.command_summary.hid_9f28b6'),
    Rename: shellTranslate('app_shell.command_summary.renamed_05487a'),
    Load: shellTranslate('app_shell.command_summary.loaded_d01476'),
    Merge: shellTranslate('app_shell.command_summary.merged_bd0a06'),
  };
  const lowerFirst = (text: string) =>
    /^[A-Z][a-z]/.test(text)
      ? text.charAt(0).toLowerCase() + text.slice(1)
      : text;
  function plainStep(
    card: string,
    tense: 'present' | 'past' = 'present',
  ): string {
    const verb = (v: string) => (tense === 'past' ? PAST[v] : v);
    let m = /^Add field: (.+) in (.+)$/.exec(card);
    if (m)
      return shellTranslate('app_shell.command_summary.a_field_to_04cf34', {
        value1: verb(shellTranslate('app_shell.vocabulary.add')),
        value2: m[1],
        value3: lowerFirst(m[2]),
      });
    m = /^(Remove|Hide) field: (.+) in (.+)$/.exec(card);
    if (m)
      return shellTranslate('app_shell.command_summary.the_field_in_1a5143', {
        value1: verb(m[1]),
        value2: m[2],
        value3: lowerFirst(m[3]),
      });
    m = /^Enable recipe: (.+)$/.exec(card);
    if (m)
      return shellTranslate('app_shell.command_summary.set_up_38331c', {
        value1: lowerFirst(m[1]),
      });
    m = /^Add model: (.+)$/.exec(card);
    if (m)
      return `${verb(shellTranslate('app_shell.command_summary.add_9fd728'))} ${lowerFirst(m[1])}`;
    m = /^(Add|Remove|Change|Hide|Rename|Load|Merge) (.+)$/.exec(card);
    if (m) return `${verb(m[1])} ${lowerFirst(m[2])}`;
    return card;
  }
  return { commandSummary, versionSummary, parseVersionSummary, plainStep };
}
export const { commandSummary, versionSummary, plainStep } =
  createLocalizedCommandSummary();
