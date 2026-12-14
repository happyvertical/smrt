import type { AppHost } from '../../engine/index.ts';
import { documentDrafts } from '../ui/document-drafts.ts';
import type { TransactionDocument } from '../ui/transaction-document.ts';
import { shellTemplates } from './templates.ts';

export function readInvoiceDraftOptions(
  description: ReturnType<AppHost['describe']>,
  sale: TransactionDocument,
) {
  const money = sale.lines[0]?.unitPrice;
  const app = { ...description, mode: 'live' as const };
  const invoices = documentDrafts(app)
    .filter(
      (draft) =>
        draft.kind === 'invoice' &&
        draft.money?.currency === money?.currency &&
        draft.money?.scale === money?.scale,
    )
    .map(({ model }) => ({ model, label: description.models[model].label }));

  const templateId =
    money?.scale === 2 && money.currency === 'CAD'
      ? 'customers-invoices-cad'
      : money?.scale === 2 && money.currency === 'USD'
        ? 'customers-invoices'
        : null;
  const entry = templateId ? shellTemplates().get(templateId) : undefined;
  const definition = entry?.template.definition;
  const installable =
    definition &&
    !Object.keys(definition.models).some((model) =>
      Object.hasOwn(description.models, model),
    ) &&
    definition.transactions?.some(({ kind, lines }) => {
      const units =
        definition.models[lines.model]?.fields[lines.unitPrice]?.money;
      return (
        kind === 'invoice' &&
        units?.currency === money?.currency &&
        units?.scale === money?.scale
      );
    });
  return { invoices, templateName: installable ? (entry?.name ?? null) : null };
}
