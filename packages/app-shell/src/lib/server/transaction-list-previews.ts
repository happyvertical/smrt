import {
  builtInFields,
  type TransactionBinding,
} from '../../engine/definition.ts';
import type { AppHost } from '../../engine/host.ts';
import { slugFor } from '../../engine/permissions.ts';
import { type EnginePrincipal, holds } from '../../engine/principal.ts';
import {
  displayRecordLabel,
  RECORD_SEARCH_PAGE_SIZE,
} from '../../engine/record-search-contract.ts';
import {
  transactionBindingFor,
  transactionSegment,
} from '../../engine/transaction-projection.ts';
import type { TransactionItemPreview } from '../ui/transaction-list.ts';
import type { RecordRow } from '../ui/types.ts';

type PreviewHost = Pick<AppHost, 'def' | 'listRelatedExact' | 'listByIds'>;

const text = (value: unknown) =>
  typeof value === 'string' ? value.trim() : '';

/** Only the current page and its authorized line model may supply previews. */
export async function transactionListPreviews(
  host: PreviewHost,
  principal: EnginePrincipal,
  binding: TransactionBinding | undefined,
  rows: readonly RecordRow[],
  issuedIds: readonly string[],
): Promise<Record<string, TransactionItemPreview>> {
  if (!binding || !rows.length) return {};
  const def = host.def;
  const active = transactionBindingFor(def, binding.model);
  if (!active) return {};
  const { model, parentField, subject, quantity, unit } = active.lines;
  if (
    !holds(principal, slugFor(def, binding.model, 'get')) ||
    !holds(principal, slugFor(def, model, 'list')) ||
    !holds(principal, slugFor(def, model, 'get'))
  )
    return {};

  const field = def.models[model].fields[subject];
  const target = field.type === 'reference' ? field.ref : undefined;
  const targetModel = target ? def.models[target] : undefined;
  if (
    field.type === 'reference' &&
    (!target ||
      !targetModel ||
      !holds(principal, slugFor(def, target, 'list')) ||
      !holds(principal, slugFor(def, target, 'get')))
  )
    return {};

  // Issued documents render from immutable snapshots in detail. A list preview
  // must never substitute current line or product values for those snapshots.
  const issued = new Set(issuedIds);
  const reads = await Promise.all(
    rows
      .slice(0, RECORD_SEARCH_PAGE_SIZE)
      .map(({ id }) => id)
      .filter((id) => transactionSegment(id) && !issued.has(id))
      .map(async (id) => {
        const related = await host
          .listRelatedExact(principal, model, parentField, id, 2)
          .catch(() => null);
        const row = related?.rows[0];
        return related && row?.[parentField] === id
          ? {
              id,
              row,
              additional: related.overflow ? null : related.rows.length - 1,
            }
          : null;
      }),
  );
  const lines = reads.filter((line) => line !== null);
  const references = new Map<string, string>();
  if (target && targetModel && lines.length) {
    const ids = [
      ...new Set(
        lines.map(({ row }) => row[subject]).filter(transactionSegment),
      ),
    ];
    const fields = {
      ...builtInFields(target, targetModel),
      ...targetModel.fields,
    };
    // A missing title is private or unknown. Keep the preview empty rather
    // than using displayRecordLabel's synthetic identifier fallback.
    const linked = ids.length
      ? await host.listByIds(principal, target, ids).catch(() => [])
      : [];
    for (const row of linked)
      if (transactionSegment(row.id) && ids.includes(row.id)) {
        const label = displayRecordLabel(
          fields,
          { ...row, id: '' },
          targetModel.titleField,
        );
        if (label) references.set(row.id, label);
      }
  }
  if (host.def !== def) return {};
  return Object.fromEntries(
    lines.flatMap(({ id, row, additional }) => {
      const name = target
        ? references.get(text(row[subject]))
        : text(row[subject]);
      const count = row[quantity];
      if (!name) return [];
      return [
        [
          id,
          {
            subject: name,
            quantity:
              typeof count === 'number' && Number.isFinite(count)
                ? count
                : null,
            unit: unit ? text(row[unit]) : '',
            additional,
          },
        ],
      ];
    }),
  );
}
