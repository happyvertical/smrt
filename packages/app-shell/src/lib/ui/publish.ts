import {
  WORKBOOK_LOOKUP,
  WORKBOOK_ROW,
} from '../../engine/import-bookkeeping.ts';
import { interfaceCount } from '../../i18n/count.js';
import {
  createLocalizedCommandSummary,
  versionSummary,
} from './command-summary.ts';
import { createLocalizedFields, fieldLabel, humanize } from './fields.ts';
import { createLocalizedFormula } from './formula.ts';
import type { FieldDef, PublishPreview, VersionInfo } from './types.ts';
export interface PublishDataTable {
  model: string;
  label: string;
  inserted: number;
  /** "12 records added", plus any non-zero other counts. */
  sentence: string;
  columns: { key: string; label: string; field: FieldDef }[];
  /** Tables the link columns point to, to label their cells. */
  links: { model: string; fields: Record<string, FieldDef> }[];
}
export interface PublishGroup {
  name: string;
  count: number;
  items: string[];
  note?: string;
}
export interface HistoryGroup {
  id: string;
  name: string | null;
  versions: VersionInfo[];
  before: number | null;
  canUndo: boolean;
}
export interface HistoryEntry {
  group: HistoryGroup;
  title: string;
  /** Each change of the entry, oldest first, importer bookkeeping removed. */
  changes: string[];
  /** The newest version of the entry, which dates it. */
  newest: VersionInfo;
  current: boolean;
  purged: boolean;
}

import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
/** Request-local presentation helpers. Canonical persisted command grammar stays unchanged. */
export function createLocalizedPublish(
  shellTranslate: InterfaceTranslator = englishTranslate,
  locale = 'en',
) {
  const { formulaWords } = createLocalizedFormula(shellTranslate, locale);
  const { versionSummary } = createLocalizedCommandSummary(
    shellTranslate,
    locale,
  );
  const { fieldLabel, humanize } = createLocalizedFields(
    shellTranslate,
    locale,
  );
  function publishModelLabel(model: string, preview: PublishPreview) {
    return preview.modelLabels?.[model]?.trim() || humanize(model);
  }
  const modelLabel = publishModelLabel;
  function publishMethodLabel(
    method: PublishPreview['methods'][number],
    preview: PublishPreview,
  ) {
    return shellTranslate('app_shell.publish.in_c5b318', {
      value1: humanize(method.name),
      value2: modelLabel(method.model, preview),
    });
  }
  function publishVersionSummary(
    version: PublishPreview['versions'][number],
    preview: PublishPreview,
  ) {
    if (version.humanSummary) return version.humanSummary;
    const names = new Set([
      ...Object.keys(preview.fields ?? {}),
      ...Object.keys(preview.modelLabels ?? {}),
    ]);
    const definition = {
      models: Object.fromEntries(
        [...names].map((name) => [
          name,
          {
            label: modelLabel(name, preview),
            fields: preview.fields?.[name] ?? {},
          },
        ]),
      ),
    };
    return versionSummary(version.summary, definition, definition);
  }
  function fieldName(model: string, field: string, preview: PublishPreview) {
    const def = preview.fields?.[model]?.[field];
    return fieldLabel(
      field,
      def ??
        preview.definition.models[model]?.fieldsChanged.find(
          (change) => change.field === field,
        )?.to ?? { type: 'text' },
    );
  }
  function fieldSubject(model: string, field: string, preview: PublishPreview) {
    return shellTranslate('app_shell.publish.in_c5b318', {
      value1: fieldName(model, field, preview),
      value2: modelLabel(model, preview),
    });
  }
  function renames(preview: PublishPreview) {
    return preview.fieldRenames ?? [];
  }
  function renameLines(preview: PublishPreview) {
    return renames(preview).map((rename) => {
      const from =
        rename.fromLabel === rename.from
          ? humanize(rename.from)
          : rename.fromLabel;
      const to =
        rename.fromLabel === rename.toLabel
          ? rename.to
          : rename.toLabel === rename.to
            ? humanize(rename.to)
            : rename.toLabel;
      return from === to
        ? shellTranslate('app_shell.publish.rename_field_in_1ba12c', {
            from,
            value2: '',
            value3: modelLabel(rename.model, preview),
          })
        : shellTranslate('app_shell.publish.rename_field_to', {
            from,
            to,
            model: modelLabel(rename.model, preview),
          });
    });
  }
  function renamed(
    preview: PublishPreview,
    model: string,
    field: string,
    side: 'from' | 'to',
  ) {
    return renames(preview).some(
      (rename) => rename.model === model && rename[side] === field,
    );
  }
  function rewriteRenamedOperands(
    value: unknown,
    model: string,
    preview: PublishPreview,
  ): unknown {
    if (Array.isArray(value))
      return value.map((item) => rewriteRenamedOperands(item, model, preview));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        key === 'col' && typeof item === 'string'
          ? renames(preview)
              .filter((r) => r.model === model)
              .reduce((name, r) => (name === r.from ? r.to : name), item)
          : rewriteRenamedOperands(item, model, preview),
      ]),
    );
  }
  function meaningfulChange(
    model: string,
    from: FieldDef,
    to: FieldDef,
    preview: PublishPreview,
  ) {
    return (
      JSON.stringify(rewriteRenamedOperands(from, model, preview)) !==
      JSON.stringify(to)
    );
  }
  function archiveItems(preview: PublishPreview) {
    const steps = preview.versions.flatMap((v) => v.steps);
    if (
      !steps.some(
        (s) =>
          ['dropColumn', 'convertColumn', 'archiveTable'].includes(s.op) ||
          (s.op === 'calculation' &&
            !(s.from as FieldDef | undefined)?.calculated),
      )
    )
      return [];
    const subjects = [
      ...preview.definition.modelsRemoved.map((model) =>
        modelLabel(model, preview),
      ),
      ...Object.entries(preview.definition.models).flatMap(([model, diff]) => [
        ...diff.fieldsRemoved
          .filter((field) => !renamed(preview, model, field, 'from'))
          .map((field) => `${fieldSubject(model, field, preview)}`),
        ...diff.fieldsChanged
          .filter(
            (field) =>
              field.from.type !== field.to.type ||
              (!field.from.calculated && field.to.calculated),
          )
          .map((field) =>
            shellTranslate('app_shell.publish.in_c5b318', {
              value1: fieldName(model, field.field, preview),
              value2: modelLabel(model, preview),
            }),
          ),
      ]),
    ];
    const savedHistory = steps.some((s) =>
      ['loadRecords', 'extractModel', 'mergeRecords'].includes(s.op),
    );
    // Loading data saves undo history, which is not a decision to archive anything.
    if (savedHistory && !subjects.length) return [];
    if (savedHistory)
      subjects.push(
        shellTranslate('app_shell.publish.undo_history_saved_ad5a91'),
      );
    return [
      ...(preview.archives.values
        ? [
            shellTranslate('app_shell.publish.archived_values_a7ce61', {
              value1: preview.archives.values,
              value2: subjects.length
                ? ` (${subjects.join('; ')})`
                : shellTranslate(
                    'app_shell.vocabulary._original_values_retained_for_undo_',
                  ),
            }),
          ]
        : []),
      ...(preview.archives.tables
        ? [
            shellTranslate('app_shell.publish.archived_tables_f302cc', {
              value1: preview.archives.tables,
              value2: preview.definition.modelsRemoved.length
                ? ` (${preview.definition.modelsRemoved.map((m) => modelLabel(m, preview)).join(', ')})`
                : shellTranslate(
                    'app_shell.vocabulary._removed_tables_retained_for_undo_',
                  ),
            }),
          ]
        : []),
    ];
  }
  function fieldChange(
    model: string,
    field: string,
    from: FieldDef,
    to: FieldDef,
    preview: PublishPreview,
  ) {
    const fields = preview.fields?.[model] ?? { [field]: to };
    if (to.calculated)
      return shellTranslate('app_shell.publish.change_calculated_as_b7dd88', {
        value1: fieldSubject(model, field, preview),
        value2: formulaWords(to.calculated, fields),
      });
    if (from.calculated)
      return shellTranslate(
        'app_shell.publish.change_remove_calculation_use_values_62fddf',
        { value1: fieldSubject(model, field, preview), value2: to.type },
      );
    return shellTranslate('app_shell.publish.change_to_2a937d', {
      value1: fieldSubject(model, field, preview),
      value2: from.type,
      value3: to.type,
    });
  }
  function addedField(model: string, field: string, preview: PublishPreview) {
    const fields = preview.fields?.[model] ?? {};
    const calculation = fields[field]?.calculated;
    return calculation
      ? shellTranslate('app_shell.publish.add_calculated_field', {
          field: fieldSubject(model, field, preview),
          expression: formulaWords(calculation, fields),
        })
      : shellTranslate('app_shell.publish.add_field_0534b9', {
          value1: fieldSubject(model, field, preview),
          value2: '',
        });
  }
  function dataLine(
    step: NonNullable<PublishPreview['versions'][number]['dataSteps']>[number],
    preview: PublishPreview,
  ) {
    const c = step.counts;
    const model = modelLabel(step.model, preview);
    if (step.op === 'loadRecords')
      return shellTranslate(
        'app_shell.publish.load_records_into_inserted_updated_unchanged_rejected_b4bb42',
        {
          model: model,
          value2: step.mode,
          value3: c.insert,
          value4: c.update,
          value5: c.unchanged,
          value6: c.rejected,
        },
      );
    if (step.op === 'extractModel')
      return shellTranslate(
        'app_shell.publish.extract_from_records_distinct_values_folded_created_matched_cbc4f1',
        {
          model: model,
          value2: c.rows,
          value3: c.distinct,
          value4: c.folded,
          value5: c.create,
          value6: c.matched,
        },
      );
    const references =
      Object.entries((c.references ?? {}) as Record<string, number>)
        .map(([model, count]) =>
          shellTranslate('app_shell.publish.references_in', {
            references: interfaceCount(
              count,
              'reference',
              shellTranslate,
              locale,
            ),
            model: modelLabel(model, preview),
          }),
        )
        .join(', ') || shellTranslate('app_shell.vocabulary.none');
    return shellTranslate('app_shell.publish.merge_records_references', {
      records: interfaceCount(
        Number(c.removed),
        'record',
        shellTranslate,
        locale,
      ),
      model: model,
      references: references,
    });
  }
  function publishDataLines(preview: PublishPreview): string[] {
    return preview.versions.flatMap((v) =>
      (v.dataSteps ?? []).map((step) => dataLine(step, preview)),
    );
  }
  function publishOtherDataLines(preview: PublishPreview): string[] {
    return preview.versions.flatMap((v) =>
      (v.dataSteps ?? [])
        .filter((step) => step.op !== 'loadRecords')
        .map((step) => dataLine(step, preview)),
    );
  }
  const num = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) ? value : 0;
  const plural = (n: number, one: string, _many?: string) =>
    interfaceCount(n, one, shellTranslate, locale);
  function publishDataTables(preview: PublishPreview): PublishDataTable[] {
    const totals = new Map<
      string,
      { insert: number; update: number; unchanged: number; rejected: number }
    >();
    for (const version of preview.versions)
      for (const step of version.dataSteps ?? []) {
        if (step.op !== 'loadRecords') continue;
        const t = totals.get(step.model) ?? {
          insert: 0,
          update: 0,
          unchanged: 0,
          rejected: 0,
        };
        t.insert += num(step.counts.insert);
        t.update += num(step.counts.update);
        t.unchanged += num(step.counts.unchanged);
        t.rejected += num(step.counts.rejected);
        totals.set(step.model, t);
      }
    return [...totals].map(([model, t]) => {
      const parts = [
        ...(t.insert || (!t.update && !t.unchanged && !t.rejected)
          ? [
              shellTranslate('app_shell.publish.added_421e1f', {
                value1: plural(t.insert, 'record', 'records'),
              }),
            ]
          : []),
        ...(t.update
          ? [
              shellTranslate('app_shell.publish.updated_d8d2f0', {
                value1: t.update,
              }),
            ]
          : []),
        ...(t.unchanged
          ? [
              shellTranslate('app_shell.publish.unchanged_bbbd95', {
                value1: t.unchanged,
              }),
            ]
          : []),
        ...(t.rejected
          ? [
              shellTranslate('app_shell.publish.skipped_9dc024', {
                value1: t.rejected,
              }),
            ]
          : []),
      ];
      return {
        model,
        label: modelLabel(model, preview),
        inserted: t.insert,
        sentence: parts.join(', '),
        columns: Object.entries(preview.fields?.[model] ?? {})
          .filter(
            ([key, field]) =>
              !field.hidden && key !== WORKBOOK_ROW && key !== WORKBOOK_LOOKUP,
          )
          .map(([key, field]) => ({
            key,
            label: fieldLabel(key, field),
            field,
          })),
        links: [
          ...new Set(
            Object.values(preview.fields?.[model] ?? {})
              .filter((f) => f.type === 'reference' && f.ref)
              .map((f) => f.ref as string),
          ),
        ].map((ref) => ({ model: ref, fields: preview.fields?.[ref] ?? {} })),
      };
    });
  }
  function isPlumbingSummary(text: string): boolean {
    return /^Hide field: Workbook (row|lookup) in /i.test(text.trim());
  }
  function publishChanges(preview: PublishPreview) {
    return preview.versions
      .map((version) => ({
        version: version.version,
        text: publishVersionSummary(version, preview),
      }))
      .filter((change) => !isPlumbingSummary(change.text));
  }
  function publishSummaryGroups(preview: PublishPreview): PublishGroup[] {
    return publishGroups(preview).filter(
      (group) =>
        group.name !== shellTranslate('app_shell.publish.data_cec3a9') &&
        group.items.length > 0,
    );
  }
  function publishQuietLine(preview: PublishPreview): string | null {
    const shown = new Set(publishSummaryGroups(preview).map((g) => g.name));
    const words: [PublishGroup['name'], string][] = [
      [
        shellTranslate('app_shell.publish.added_6b02e0'),
        shellTranslate('app_shell.vocabulary.added'),
      ],
      [
        shellTranslate('app_shell.publish.removed_4118fb'),
        shellTranslate('app_shell.vocabulary.removed'),
      ],
      [
        shellTranslate('app_shell.publish.changed_2a6141'),
        shellTranslate('app_shell.vocabulary.changed'),
      ],
      [
        shellTranslate('app_shell.publish.archived_bdb865'),
        shellTranslate('app_shell.vocabulary.archived'),
      ],
    ];
    const quiet = words.filter(([name]) => !shown.has(name)).map(([, w]) => w);
    if (!quiet.length) return null;
    if (shown.size === 0)
      return publishDataLines(preview).length
        ? shellTranslate('app_shell.publish.no_other_changes_635a8e')
        : shellTranslate('app_shell.publish.no_changes_to_publish_01985e');
    const last = quiet.pop();
    return shellTranslate('app_shell.publish.nothing_f54497', {
      value1: quiet.length
        ? shellTranslate('app_shell.publish.disjunction', {
            head: quiet.join(', '),
            last,
          })
        : last,
    });
  }
  function publishCalculations(preview: PublishPreview): string[] {
    const lines: string[] = [];
    for (const model of preview.definition.modelsAdded) {
      for (const [name, field] of Object.entries(preview.fields?.[model] ?? {}))
        if (field.calculated) lines.push(addedField(model, name, preview));
    }
    for (const [model, diff] of Object.entries(preview.definition.models)) {
      for (const field of diff.fieldsAdded.filter(
        (field) => !renamed(preview, model, field, 'to'),
      ))
        if (preview.fields?.[model]?.[field]?.calculated)
          lines.push(addedField(model, field, preview));
      for (const field of diff.fieldsChanged)
        if (
          JSON.stringify(
            rewriteRenamedOperands(field.from.calculated, model, preview),
          ) !== JSON.stringify(field.to.calculated)
        )
          lines.push(
            fieldChange(model, field.field, field.from, field.to, preview),
          );
    }
    return lines;
  }
  function publishLines(preview: PublishPreview): string[] {
    const d = preview.definition;
    const added = Object.entries(d.models).reduce(
      (n, [model, diff]) =>
        n +
        diff.fieldsAdded.filter(
          (field) => !renamed(preview, model, field, 'to'),
        ).length,
      0,
    );
    const removed = Object.entries(d.models).reduce(
      (n, [model, diff]) =>
        n +
        diff.fieldsRemoved.filter(
          (field) => !renamed(preview, model, field, 'from'),
        ).length,
      0,
    );
    return [
      shellTranslate('app_shell.publish.models_added_fields_added_e9d2bb', {
        value1: d.modelsAdded.length,
        added: added,
      }),
      shellTranslate('app_shell.publish.models_removed_fields_removed_228649', {
        value1: d.modelsRemoved.length,
        removed: removed,
      }),
      ...publishGroups(preview).flatMap((group) => [
        ...group.items,
        ...(group.note ? [group.note] : []),
      ]),
    ];
  }
  function publishGroups(preview: PublishPreview): PublishGroup[] {
    const d = preview.definition;
    const added = [
      ...d.modelsAdded.map((name) =>
        shellTranslate('app_shell.publish.add_model_54ee56', {
          value1: modelLabel(name, preview),
        }),
      ),
      ...d.recipesAdded.map((name) =>
        shellTranslate('app_shell.publish.add_recipe_847804', {
          value1: humanize(name),
        }),
      ),
    ];
    const removed = [
      ...d.modelsRemoved.map((name) =>
        shellTranslate('app_shell.publish.remove_model_b291a4', {
          value1: modelLabel(name, preview),
        }),
      ),
      ...d.recipesRemoved.map((name) =>
        shellTranslate('app_shell.publish.remove_recipe_518169', {
          value1: humanize(name),
        }),
      ),
    ];
    const changed: string[] = renameLines(preview);
    for (const [name, model] of Object.entries(d.models)) {
      added.push(
        ...model.fieldsAdded
          .filter((field) => !renamed(preview, name, field, 'to'))
          .map((field) => addedField(name, field, preview)),
      );
      removed.push(
        ...model.fieldsRemoved
          .filter((field) => !renamed(preview, name, field, 'from'))
          .map((field) =>
            shellTranslate('app_shell.publish.remove_field_726486', {
              value1: fieldSubject(name, field, preview),
            }),
          ),
      );
      changed.push(
        ...model.fieldsChanged
          .filter((field) =>
            meaningfulChange(name, field.from, field.to, preview),
          )
          .map((field) =>
            fieldChange(name, field.field, field.from, field.to, preview),
          ),
      );
    }
    for (const method of preview.methods) {
      if (method.change === 'added')
        added.push(
          shellTranslate('app_shell.publish.add_method_e1b848', {
            value1: publishMethodLabel(method, preview),
          }),
        );
      if (method.change === 'changed')
        changed.push(
          shellTranslate('app_shell.publish.change_method_d1e67e', {
            value1: publishMethodLabel(method, preview),
          }),
        );
    }
    for (const change of preview.reportChanges ?? []) {
      (change.kind === 'added'
        ? added
        : change.kind === 'removed'
          ? removed
          : changed
      ).push(change.text);
    }
    const conversions = preview.versions
      .flatMap((v) => v.steps)
      .filter((step) => step.op === 'convertColumn').length;
    const data = publishDataLines(preview);
    return [
      {
        name: shellTranslate('app_shell.publish.data_cec3a9'),
        count: data.length,
        items: data,
        note: shellTranslate(
          'app_shell.publish.replayed_against_current_live_records_c642fe',
        ),
      },
      {
        name: shellTranslate('app_shell.publish.added_6b02e0'),
        count: added.length,
        items: added,
      },
      {
        name: shellTranslate('app_shell.publish.removed_4118fb'),
        count: removed.length,
        items: removed,
      },
      {
        name: shellTranslate('app_shell.publish.changed_2a6141'),
        count: changed.length,
        items: changed,
        note: shellTranslate('app_shell.publish.field_type_changes_5f73c3', {
          conversions: conversions,
        }),
      },
      {
        name: shellTranslate('app_shell.publish.archived_bdb865'),
        count: archiveItems(preview).length
          ? preview.archives.values + preview.archives.tables
          : 0,
        items: archiveItems(preview),
      },
    ];
  }
  function groupHistory(versions: VersionInfo[]): HistoryGroup[] {
    const ordered = [...versions].sort((a, b) => a.version - b.version);
    const byVersion = new Map(ordered.map((v) => [v.version, v]));
    const applied = new Set<number>();
    let cursor = ordered.find((v) => v.current);
    while (cursor && !applied.has(cursor.version)) {
      applied.add(cursor.version);
      cursor =
        cursor.parent === null ? undefined : byVersion.get(cursor.parent);
    }
    const groups: HistoryGroup[] = [];
    for (const v of ordered) {
      const id = v.publish?.draftId ?? `version:${v.version}`;
      let group = groups.find((g) => g.id === id);
      if (!group) {
        group = {
          id,
          name: v.publish?.name ?? null,
          versions: [],
          before: v.parent,
          canUndo: false,
        };
        groups.push(group);
      }
      group.versions.push(v);
    }
    for (const g of groups) {
      const before = g.before;
      // undo-to also undoes later changes; never cross a cleaned-up archive
      // or offer a publish on a branch that has already been taken back.
      g.canUndo =
        before !== null &&
        applied.has(before) &&
        g.versions.every((v) => applied.has(v.version)) &&
        !ordered.some(
          (v) => v.version > before && applied.has(v.version) && v.purged,
        );
      g.versions.reverse();
    }
    return groups.reverse();
  }
  function historyEntries(groups: HistoryGroup[]): HistoryEntry[] {
    return groups.flatMap((group) => {
      // Versions run newest first inside a group.
      const newest = group.versions[0];
      if (!newest) return [];
      const changes = [...group.versions]
        .reverse()
        .map(
          (v) =>
            v.humanSummary ||
            shellTranslate('app_shell.publish.change_to_your_app_7e6cfa'),
        )
        .filter((text) => !isPlumbingSummary(text));
      const current = group.versions.some((v) => v.current);
      if (!changes.length && !current) return [];
      return [
        {
          group,
          title:
            group.name ||
            changes[0] ||
            shellTranslate('app_shell.publish.change_to_your_app_7e6cfa'),
          changes,
          newest,
          current,
          purged: group.versions.some((v) => v.purged),
        },
      ];
    });
  }
  return {
    publishModelLabel,
    publishMethodLabel,
    publishVersionSummary,
    publishDataLines,
    publishOtherDataLines,
    publishDataTables,
    isPlumbingSummary,
    publishChanges,
    publishSummaryGroups,
    publishQuietLine,
    publishCalculations,
    publishLines,
    publishGroups,
    groupHistory,
    historyEntries,
  };
}
export const {
  publishModelLabel,
  publishMethodLabel,
  publishVersionSummary,
  publishDataLines,
  publishOtherDataLines,
  publishDataTables,
  isPlumbingSummary,
  publishChanges,
  publishSummaryGroups,
  publishQuietLine,
  publishCalculations,
  publishLines,
  publishGroups,
  groupHistory,
  historyEntries,
} = createLocalizedPublish();
