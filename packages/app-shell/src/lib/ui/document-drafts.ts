import { can } from './access.ts';
import type { Description } from './types.ts';

const DRAFT_LABEL = {
  invoice: 'app_shell.document_draft.invoice',
  'purchase-order': 'app_shell.document_draft.purchase_order',
} as const;

export function documentDrafts(
  description: Pick<
    Description,
    'mode' | 'models' | 'transactions' | 'staff' | 'access'
  >,
) {
  if (description.mode !== 'live') return [];
  return (description.transactions ?? []).flatMap((binding) => {
    const { model, kind, header, lines } = binding;
    if (
      (kind !== 'invoice' && kind !== 'purchase-order') ||
      !Object.hasOwn(description.models, model) ||
      !can(description, model, 'create')
    )
      return [];
    const status = header.status;
    const field = status && description.models[model].fields[status];
    const draft =
      field && !field.hidden && !field.calculated && field.type === 'choice'
        ? field.choices?.find((value) => value.trim().toLowerCase() === 'draft')
        : undefined;
    if (!status || !draft) return [];
    const money =
      description.models[lines.model]?.fields[lines.unitPrice]?.money;
    return [
      {
        model,
        kind,
        label: DRAFT_LABEL[kind],
        prefill: { [status]: draft },
        money,
      },
    ];
  });
}
