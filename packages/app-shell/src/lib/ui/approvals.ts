import type { GeneratedExpression } from '@happyvertical/smrt-core';
import { interfaceCount } from '../../i18n/count.js';
import {
  commandSummary,
  createLocalizedCommandSummary,
} from './command-summary.ts';
import { createLocalizedFields, humanize } from './fields.ts';
import { createLocalizedFormula } from './formula.ts';
import {
  createLocalizedPublish,
  publishLines,
  publishMethodLabel,
} from './publish.ts';
import type { ApprovalView, FieldDef, PublishPreview } from './types.ts';
export interface CodeBlock {
  /** `Model.method()`. */
  title: string;
  code: string;
}
export interface ApprovalDescription {
  /** Short sentences saying what will happen. */
  lines: string[];
  /** Code to show in read-only blocks (new methods): what is approved is what is shown. */
  blocks: CodeBlock[];
  /** True when something is lost for good (not restorable by undo). */
  destructive: boolean;
  refusal?: string;
  labels?: string[];
  keptLabel?: string;
}

import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
/** Request-local presentation helpers. Canonical persisted command grammar stays unchanged. */
export function createLocalizedApprovals(
  shellTranslate: InterfaceTranslator = englishTranslate,
  locale = 'en',
) {
  const { formulaWords } = createLocalizedFormula(shellTranslate, locale);
  const { commandSummary } = createLocalizedCommandSummary(
    shellTranslate,
    locale,
  );
  const { humanize } = createLocalizedFields(shellTranslate, locale);
  const { publishLines, publishMethodLabel } = createLocalizedPublish(
    shellTranslate,
    locale,
  );
  function obj(v: unknown): Record<string, unknown> {
    return v && typeof v === 'object' && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  }
  function num(v: unknown): number {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  function plural(n: number, one: string, _many?: string): string {
    return interfaceCount(n, one, shellTranslate, locale);
  }
  function typeWords(value: unknown): string {
    return (
      (
        {
          integer: shellTranslate('app_shell.approvals.whole_numbers_2b3ec6'),
          decimal: shellTranslate('app_shell.vocabulary.numbers'),
          text: shellTranslate('app_shell.vocabulary.text'),
          boolean: shellTranslate('app_shell.vocabulary.yes_no'),
          date: shellTranslate('app_shell.vocabulary.dates'),
          reference: shellTranslate('app_shell.vocabulary.links'),
          json: shellTranslate('app_shell.approvals.structured_data_e808e4'),
          choice: shellTranslate('app_shell.vocabulary.choices'),
        } as Record<string, string>
      )[String(value)] ??
      shellTranslate('app_shell.approvals.the_selected_type_037f75')
    );
  }
  function approvalHeading(view: ApprovalView): string {
    if (view.humanSummary) return view.humanSummary;
    const preview = obj(view.preview);
    if (view.action?.kind === 'command' && /^[a-z]/.test(view.summary))
      return commandSummary(view.action.command, undefined, undefined, preview);
    if (view.action?.kind === 'restore-backup')
      return shellTranslate('app_shell.backup.restore_confirm');
    if (
      view.action?.kind === 'record-delete' ||
      view.action?.kind === 'rest' ||
      view.action?.kind === 'tool'
    )
      return `${view.action.kind !== 'tool' || view.action.name.endsWith('_delete') ? shellTranslate('app_shell.approvals.delete_record_ca3ee2') : shellTranslate('app_shell.approvals.run_action_6df427')}${preview.modelLabel ? shellTranslate('app_shell.approvals.in_935a17', { value1: preview.modelLabel }) : ''}`;
    return view.summary;
  }
  function commandLines(
    command: Record<string, unknown>,
    preview: Record<string, unknown>,
  ): ApprovalDescription {
    const op = String(command.type ?? '');
    const base: ApprovalDescription = {
      lines: [],
      blocks: [],
      destructive: false,
    };
    const model = String(
      preview.modelLabel ??
        humanize(
          String(
            command.model ??
              preview.model ??
              shellTranslate('app_shell.vocabulary.records'),
          ),
        ),
    );
    const field = String(
      preview.fieldLabel ??
        humanize(
          String(
            command.field ??
              preview.field ??
              shellTranslate('app_shell.approvals.the_field_0a59e3'),
          ),
        ),
    );
    switch (op) {
      case 'mergeRecords': {
        const references = obj(preview.references);
        const labels = obj(preview.referenceLabels);
        return {
          ...base,
          keptLabel: String(
            preview.keepLabel ||
              shellTranslate('app_shell.approvals.the_selected_record_ed63d0'),
          ),
          labels: Array.isArray(preview.removedLabels)
            ? preview.removedLabels.map(String)
            : [],
          lines: [
            shellTranslate(
              'app_shell.approvals.merges_in_into_the_kept_record_7bd6ba',
              { value1: plural(num(preview.removed), 'record'), model: model },
            ),
            ...Object.entries(references).map(([name, count]) =>
              shellTranslate(
                'app_shell.approvals.in_will_point_to_the_kept_record_96db08',
                {
                  value1: plural(num(count), 'reference'),
                  value2: labels[name] ?? humanize(name),
                },
              ),
            ),
            shellTranslate('app_shell.approvals.removes_in_total_6fb9e8', {
              value1: plural(num(preview.removed), 'record'),
            }),
            shellTranslate(
              'app_shell.approvals.the_merged_records_are_removed_undo_restores_them_until_old_archives_a_5066f0',
            ),
          ],
        };
      }
      case 'extractModel':
        return {
          ...base,
          lines: [
            shellTranslate(
              'app_shell.approvals.turns_in_into_links_to_526b13',
              {
                field: field,
                model: model,
                value3:
                  preview.intoLabel ??
                  humanize(
                    String(
                      command.into ??
                        shellTranslate('app_shell.vocabulary.linked_records'),
                    ),
                  ),
              },
            ),
            shellTranslate(
              'app_shell.approvals.will_be_linked_created_and_matched_f902cd',
              {
                value1: plural(num(preview.rows), 'record'),
                value2: plural(num(preview.create), 'linked record'),
                value3: plural(num(preview.matched), 'existing record'),
              },
            ),
            shellTranslate(
              'app_shell.approvals.combined_by_normalization_undo_restores_the_original_values_until_old__ecadbc',
              {
                value1: plural(num(preview.distinct), 'distinct value'),
                value2: plural(num(preview.folded), 'value'),
              },
            ),
          ],
        };
      case 'loadRecords':
        return {
          ...base,
          lines: [
            shellTranslate(
              'app_shell.approvals.loads_records_into_inserted_updated_unchanged_rejected_ec8867',
              {
                model: model,
                value2: num(preview.insert),
                value3: num(preview.update),
                value4: num(preview.unchanged),
                value5: num(preview.rejected),
              },
            ),
            ...(num(preview.update) > 0
              ? [
                  shellTranslate(
                    'app_shell.approvals.updates_overwrite_stored_values_undo_restores_the_originals_until_old__cf95da',
                  ),
                ]
              : [
                  shellTranslate(
                    'app_shell.approvals.undo_removes_the_loaded_records_until_old_archives_are_cleaned_up_late_c71e1e',
                  ),
                ]),
          ],
        };
      case 'setCalculation': {
        const fields = obj(preview.fields) as Record<string, FieldDef>;
        const from = preview.from as GeneratedExpression | null | undefined;
        const to = preview.to as GeneratedExpression | null | undefined;
        const words = (expression: GeneratedExpression) =>
          formulaWords(expression, fields);
        if (to === null)
          return {
            ...base,
            lines: [
              shellTranslate(
                'app_shell.approvals.removes_the_calculation_from_in_f87c1c',
                {
                  field: field,
                  model: model,
                  value3: from ? `: ${words(from)}` : '',
                },
              ),
              shellTranslate(
                'app_shell.approvals.current_future_edits_can_set_this_field_directly_58739f',
                {
                  value1: plural(num(preview.rows), 'record'),
                  value2:
                    num(preview.rows) === 1
                      ? shellTranslate('app_shell.vocabulary.keeps_its')
                      : shellTranslate('app_shell.vocabulary.keep_their'),
                  value3:
                    num(preview.rows) === 1
                      ? shellTranslate('app_shell.vocabulary.value')
                      : shellTranslate('app_shell.vocabulary.values'),
                },
              ),
              shellTranslate(
                'app_shell.approvals.undo_restores_the_calculation_until_old_archives_are_cleaned_up_195f36',
              ),
            ],
          };
        return {
          ...base,
          lines: [
            from && to
              ? shellTranslate(
                  'app_shell.approvals.changes_the_calculation_for_in_from_to_e7ead8',
                  {
                    field: field,
                    model: model,
                    value3: words(from),
                    value4: words(to),
                  },
                )
              : to
                ? shellTranslate('app_shell.approvals.calculates_as', {
                    field,
                    model,
                    expression: words(to),
                  })
                : shellTranslate('app_shell.approvals.calculates_in_41b403', {
                    field,
                    model,
                    value3: '',
                  }),
            shellTranslate('app_shell.approvals.will_be_recalculated_10af58', {
              value1: plural(num(preview.rows), 'record'),
            }),
            ...(!from && num(preview.withValue) > 0
              ? [
                  shellTranslate(
                    'app_shell.approvals.will_be_overwritten_with_calculated_values_10cf46',
                    { value1: plural(num(preview.withValue), 'stored value') },
                  ),
                ]
              : []),
            from && to
              ? shellTranslate(
                  'app_shell.approvals.future_edits_cannot_set_this_field_directly_undo_restores_the_previous_2ea21c',
                )
              : shellTranslate(
                  'app_shell.approvals.future_edits_cannot_set_this_field_directly_undo_restores_the_original_c26b52',
                ),
          ],
        };
      }

      case 'removeField': {
        const n = num(preview.valuesArchived);
        return {
          ...base,
          lines: [
            shellTranslate('app_shell.approvals.removes_from_ffc204', {
              field: field,
              model: model,
            }),
            shellTranslate(
              'app_shell.approvals.will_be_archived_undo_restores_until_old_archives_are_cleaned_up_cf6740',
              {
                value1: plural(n, 'stored value'),
                value2:
                  n === 1
                    ? shellTranslate('app_shell.vocabulary.it')
                    : shellTranslate('app_shell.vocabulary.them'),
              },
            ),
          ],
        };
      }
      case 'removeModel': {
        const n = num(preview.rows);
        return {
          ...base,
          lines: [
            shellTranslate('app_shell.approvals.removes_the_model_a4d0a3', {
              model: model,
            }),
            shellTranslate(
              'app_shell.approvals.will_be_moved_aside_undo_restores_until_old_archives_are_cleaned_up_56c427',
              {
                value1: plural(n, 'record'),
                value2:
                  n === 1
                    ? shellTranslate('app_shell.vocabulary.it')
                    : shellTranslate('app_shell.vocabulary.them'),
              },
            ),
          ],
        };
      }
      case 'changeFieldType': {
        const failing = num(preview.failingCount);
        const withValue = num(preview.withValue);
        const lines = [
          shellTranslate('app_shell.approvals.changes_in_from_to_81dca9', {
            field: field,
            model: model,
            value3: typeWords(preview.from),
            value4: typeWords(preview.to),
          }),
          shellTranslate('app_shell.approvals.a_value_cleanly_94b98d', {
            value1: plural(withValue, 'record'),
            value2:
              withValue === 1
                ? shellTranslate('app_shell.vocabulary.holds')
                : shellTranslate('app_shell.vocabulary.hold'),
            value3: num(preview.convertible),
            value4:
              num(preview.convertible) === 1
                ? shellTranslate('app_shell.vocabulary.converts')
                : shellTranslate('app_shell.vocabulary.convert'),
          }),
        ];
        if (failing > 0)
          lines.push(
            shellTranslate(
              'app_shell.approvals.cannot_convert_and_will_become_empty_the_originals_are_archived_so_und_317a8f',
              { value1: plural(failing, 'value') },
            ),
          );
        return { ...base, lines };
      }
      case 'addMethod':
        return {
          ...base,
          lines: [
            shellTranslate('app_shell.approvals.adds_code_to_94aaff', {
              value1: humanize(
                String(
                  preview.method ??
                    command.name ??
                    shellTranslate('app_shell.vocabulary.the_method'),
                ),
              ),
              model: model,
            }),
            String(preview.description ?? ''),
            shellTranslate(
              'app_shell.approvals.it_runs_in_a_sandbox_and_can_only_propose_changes_to_your_records_read_c9b5e8',
            ),
          ].filter(Boolean),
          blocks:
            typeof preview.code === 'string'
              ? [
                  {
                    title: shellTranslate('app_shell.approvals.in_abf9a3', {
                      value1: humanize(
                        String(
                          preview.method ??
                            command.name ??
                            shellTranslate('app_shell.vocabulary.the_method'),
                        ),
                      ),
                      model: model,
                    }),
                    code: preview.code,
                  },
                ]
              : [],
        };
      case 'cleanUp': {
        const versions = Array.isArray(preview.versions)
          ? preview.versions.length
          : 0;
        return {
          ...base,
          destructive: true,
          lines: [
            shellTranslate(
              'app_shell.approvals.can_no_longer_be_undone_228160',
              { value1: plural(versions, 'older change') },
            ),
            shellTranslate(
              'app_shell.approvals.and_will_be_deleted_for_good_eaae37',
              {
                value1: plural(num(preview.archivedValues), 'archived value'),
                value2: plural(num(preview.archivedTables), 'archived table'),
              },
            ),
          ],
        };
      }
      case 'importTemplate': {
        const models = Array.isArray(preview.models)
          ? preview.models.length
          : 0;
        const methods = Array.isArray(preview.methods)
          ? preview.methods.map(obj)
          : [];
        const lines = [
          shellTranslate(
            'app_shell.approvals.builds_the_app_from_a_template_b4effa',
            {
              value1: plural(models, 'model'),
              value2: plural(methods.length, 'code method'),
              value3: plural(num(preview.records), 'starter record'),
            },
          ),
        ];
        if (methods.length > 0)
          lines.push(
            shellTranslate(
              'app_shell.approvals.the_template_carries_code_that_will_run_on_your_data_read_all_of_it_be_d4afcb',
            ),
          );
        return {
          ...base,
          lines,
          blocks: methods.flatMap((m) =>
            typeof m.code === 'string'
              ? [
                  {
                    title: shellTranslate('app_shell.approvals.in_42fb97', {
                      value1: humanize(String(m.name)),
                      value2:
                        obj(preview.modelLabels)[String(m.model)] ??
                        humanize(String(m.model)),
                      value3: m.description ? `: ${m.description}` : '',
                    }),
                    code: m.code,
                  },
                ]
              : [],
          ),
        };
      }
      case 'undoTo':
      case 'undo': {
        const kinds = (
          Array.isArray(preview.undoKinds) ? preview.undoKinds : []
        ).map(obj);
        const lines = kinds.map((step) => {
          const model = String(
            step.modelLabel ??
              shellTranslate('app_shell.approvals.the_model_36cc7e'),
          );
          const field = String(
            step.fieldLabel ??
              shellTranslate('app_shell.approvals.the_field_0a59e3'),
          );
          switch (step.kind) {
            case 'loadRecords':
              return shellTranslate(
                'app_shell.approvals.undoes_the_load_in_removes_and_restores_other_fields_keep_later_edits_5a51ef',
                {
                  model: model,
                  value2: plural(num(step.inserted), 'inserted record'),
                  value3: plural(num(step.restoredValues), 'updated value'),
                },
              );
            case 'mergeRecords':
              return shellTranslate(
                'app_shell.approvals.undoes_the_merge_in_recreates_and_points_back_to_those_records_43e58e',
                {
                  model: model,
                  value2: plural(num(step.recreated), 'removed record'),
                  value3: plural(num(step.references), 'reference'),
                },
              );
            case 'extractModel':
              return shellTranslate(
                'app_shell.approvals.undoes_the_extraction_of_in_restores_and_removes_6197f9',
                {
                  field: field,
                  model: model,
                  value3: plural(
                    num(step.restoredValues),
                    'original text value',
                  ),
                  value4: plural(num(step.inserted), 'created linked record'),
                },
              );
            case 'calculation':
              return step.calculationRestore === 'calculation'
                ? shellTranslate(
                    'app_shell.approvals.restores_the_previous_calculation_for_in_afd4c5',
                    { field: field, model: model },
                  )
                : shellTranslate(
                    'app_shell.approvals.removes_the_calculation_for_in_and_restores_d3fbb7',
                    {
                      field: field,
                      model: model,
                      value3: plural(
                        num(step.restoredValues),
                        'original stored value',
                      ),
                    },
                  );
            case 'convertColumn':
              return shellTranslate(
                'app_shell.approvals.undoes_the_type_change_for_in_restores_values_written_since_the_type_c_42a327',
                {
                  field: field,
                  model: model,
                  value3: plural(
                    num(step.restoredValues),
                    'archived original value',
                  ),
                },
              );
            default:
              return shellTranslate(
                'app_shell.approvals.undoes_the_selected_change_d3ed50',
              );
          }
        });
        const refusal =
          typeof preview.refusal === 'string' ? preview.refusal : undefined;
        return {
          ...base,
          refusal,
          lines: [
            ...(lines.length
              ? lines
              : [
                  shellTranslate(
                    'app_shell.approvals.undoes_the_selected_change_d3ed50',
                  ),
                ]),
            ...(refusal
              ? [refusal]
              : kinds.some((step) => step.kind === 'convertColumn')
                ? []
                : [
                    shellTranslate(
                      'app_shell.approvals.undo_checks_again_and_refuses_conflicts_that_would_discard_later_edits_9cfd53',
                    ),
                  ]),
          ],
        };
      }
      default:
        return base;
    }
  }
  function describeApproval(view: ApprovalView): ApprovalDescription {
    const preview = obj(view.preview);
    const action = view.action;
    const empty: ApprovalDescription = {
      lines: [],
      blocks: [],
      destructive: false,
    };
    if (!action) return empty;
    switch (action.kind) {
      case 'publish-draft': {
        const p = preview as unknown as PublishPreview;
        return {
          ...empty,
          lines: [
            shellTranslate('app_shell.approvals.publishes_b4fd51', {
              value1: action.draftName,
            }),
            ...publishLines(p),
            shellTranslate(
              'app_shell.approvals.this_approval_is_pinned_to_the_reviewed_changes_draft_records_are_thro_fb701a',
            ),
          ],
          blocks: p.methods.map((m) => ({
            title: publishMethodLabel(m, p),
            code: m.code,
          })),
        };
      }
      case 'discard-draft':
        return {
          ...empty,
          destructive: true,
          lines: [
            shellTranslate(
              'app_shell.approvals.discards_and_its_test_records_your_live_app_stays_unchanged_193682',
              { value1: action.draftName },
            ),
          ],
        };
      case 'command':
        return commandLines(action.command, preview);
      case 'record-delete':
        return {
          ...empty,
          destructive: true,
          lines: [
            shellTranslate(
              'app_shell.approvals.deletes_this_cannot_be_undone_from_history_6056dd',
              {
                value1: preview.recordLabel
                  ? shellTranslate('app_shell.approvals.record_in', {
                      record: preview.recordLabel,
                      model: preview.modelLabel ?? humanize(action.model),
                    })
                  : shellTranslate('app_shell.approvals.one_record_in', {
                      model: preview.modelLabel ?? humanize(action.model),
                    }),
              },
            ),
          ],
        };
      case 'package-operation':
        // The package's own words for what runs are the approval's summary;
        // the details are everything the person filled in, nested rows and
        // yes/no answers too: what is approved is what is shown.
        return {
          ...empty,
          destructive: true,
          lines: [
            ...inputLines(action.input, humanize),
            shellTranslate('app_shell.page.cannot_be_undone'),
          ],
        };
      case 'restore-backup': {
        const { choice } = action;
        return {
          ...empty,
          destructive: true,
          lines: [
            `${shellTranslate('app_shell.backup.restore_from')}: ${
              choice.source === 'vault'
                ? shellTranslate('app_shell.backup.target_vault')
                : choice.folder
            }`,
            // Which one, when it is not simply the latest.
            ...[choice.set, choice.snapshot, choice.expectHead].filter(
              (value) => value !== undefined,
            ),
            // What the caller says the owner confirmed.
            ...(choice.originRetired
              ? [shellTranslate('app_shell.backup.retired')]
              : []),
            ...(choice.acceptUnverifiedHead
              ? [shellTranslate('app_shell.backup.accept')]
              : []),
            shellTranslate('app_shell.backup.restore_confirm_body'),
          ],
        };
      }
      case 'tool': {
        const kind = action.name.endsWith('_delete')
          ? shellTranslate('app_shell.approvals.deletes_e8e430', {
              value1: preview.recordLabel
                ? `“${preview.recordLabel}”`
                : shellTranslate('app_shell.vocabulary.the_selected_record'),
              value2: preview.modelLabel
                ? shellTranslate('app_shell.approvals.in_935a17', {
                    value1: preview.modelLabel,
                  })
                : '',
            })
          : shellTranslate('app_shell.approvals.runs_83ea03', {
              value1:
                preview.methodLabel ??
                shellTranslate('app_shell.vocabulary.the_selected_action'),
              value2: preview.modelLabel
                ? shellTranslate('app_shell.approvals.in_935a17', {
                    value1: preview.modelLabel,
                  })
                : '',
            });
        return {
          ...empty,
          destructive: action.name.endsWith('_delete'),
          lines: [
            shellTranslate(
              'app_shell.approvals.this_cannot_be_undone_from_history_5c0edb',
              { kind: kind },
            ),
          ],
        };
      }
      case 'apply-batch': {
        const changes = Array.isArray(preview.changes)
          ? preview.changes.filter(
              (c): c is string => typeof c === 'string' && c.length > 0,
            )
          : [];
        return { ...empty, lines: changes };
      }
      case 'rest':
        return {
          ...empty,
          destructive: action.method === 'DELETE',
          lines: [
            action.method === 'DELETE'
              ? shellTranslate(
                  'app_shell.approvals.deletes_this_cannot_be_undone_from_history_d80115',
                  {
                    value1: preview.recordLabel
                      ? `“${preview.recordLabel}”`
                      : shellTranslate(
                          'app_shell.vocabulary.the_selected_record',
                        ),
                    value2: preview.modelLabel
                      ? shellTranslate('app_shell.approvals.in_935a17', {
                          value1: preview.modelLabel,
                        })
                      : '',
                  },
                )
              : shellTranslate(
                  'app_shell.approvals.runs_the_selected_request_e657ad',
                ),
          ],
        };
      default:
        return empty;
    }
  }
  const OUTCOME: Record<string, string> = {
    approved: shellTranslate('app_shell.approvals.approved_87b42e'),
    denied: shellTranslate('app_shell.approvals.denied_da404d'),
    failed: shellTranslate('app_shell.approvals.failed_031a8f'),
    unknown: shellTranslate('app_shell.approvals.outcome_unknown_164557'),
    pending: shellTranslate('app_shell.approvals.waiting_6e293a'),
  };
  function statusLabel(status: string): string {
    return (
      OUTCOME[status] ??
      shellTranslate('app_shell.approvals.outcome_unknown_164557')
    );
  }
  function failureText(view: ApprovalView): string | null {
    if (view.status === 'unknown')
      return shellTranslate(
        'app_shell.approvals.whether_this_was_applied_is_not_known_yet_reopen_the_app_and_check_bef_096e8d',
      );
    if (view.status !== 'failed') return null;
    const r = obj(view.result);
    return typeof r.error === 'string' ? r.error : null;
  }
  function splitApprovals(approvals: ApprovalView[]): {
    pending: ApprovalView[];
    decided: ApprovalView[];
  } {
    return {
      pending: approvals.filter((a) => a.status === 'pending'),
      decided: approvals.filter((a) => a.status !== 'pending'),
    };
  }
  return {
    approvalHeading,
    describeApproval,
    statusLabel,
    failureText,
    splitApprovals,
  };
}
export const {
  approvalHeading,
  describeApproval,
  statusLabel,
  failureText,
  splitApprovals,
} = createLocalizedApprovals();

/**
 * What an operation was asked to do, one line per value at any depth: a list
 * of rows reads "Lines 2 · Qty: 3". The request key is the shell's own.
 */
export function inputLines(
  input: Record<string, unknown>,
  words: (name: string) => string,
): string[] {
  const lines: string[] = [];
  const walk = (value: unknown, path: string[]): void => {
    // An answer given as nothing is not the same as none given: a package
    // may read it as "clear this". It is shown, as a dash.
    const nothing =
      value === null ||
      value === '' ||
      (typeof value === 'object' && Object.keys(value as object).length === 0);
    if (value === undefined) return;
    if (nothing) {
      lines.push(`${path.join(' · ')}: —`);
      return;
    }
    if (Array.isArray(value))
      value.forEach((item, at) => {
        const last = path.at(-1) ?? '';
        walk(item, [...path.slice(0, -1), `${last} ${at + 1}`.trim()]);
      });
    else if (typeof value === 'object')
      for (const [name, inner] of Object.entries(value))
        walk(inner, [...path, words(name)]);
    else lines.push(`${path.join(' · ')}: ${String(value)}`);
  };
  for (const [name, value] of Object.entries(input))
    if (name !== 'operationId') walk(value, [words(name)]);
  return lines;
}
