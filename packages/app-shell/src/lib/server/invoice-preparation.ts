import { randomUUID } from 'node:crypto';
import { EngineError } from '../../engine/errors.ts';
import type { AppHost } from '../../engine/index.ts';
import type { InvoiceDraftDescription } from '../../engine/transaction-drafts.ts';
import { documentDrafts } from '../ui/document-drafts.ts';
import type { TransactionDocument } from '../ui/transaction-document.ts';
import { authorCaller, type Principal } from './owner.ts';
import { shellTemplates } from './templates.ts';

type InvoiceDraftReader = Pick<
  AppHost,
  'def' | 'describe' | 'describeInvoiceDraft'
>;
type InvoiceDraftOption = { model: string; label: string } & Omit<
  InvoiceDraftDescription,
  'review'
>;

function matchesSaleReview(
  sale: TransactionDocument,
  review: InvoiceDraftDescription['review'],
) {
  if (sale.lines.length !== review.items.length) return false;
  const byId = new Map(sale.lines.map((line) => [line.id, line]));
  const { currency, scale } = review.currency;
  return review.items.every(
    ({ id, subject, unit, quantity, unitPrice, amount }) => {
      const line = byId.get(id);
      return (
        line?.subject === subject &&
        line.unit === unit &&
        line.quantity === quantity &&
        line.unitPrice?.currency === currency &&
        line.unitPrice.scale === scale &&
        line.unitPrice.amountMinor === String(unitPrice) &&
        line.amount?.amountMinor === String(amount)
      );
    },
  );
}

export async function readInvoiceDraftOptions(
  host: InvoiceDraftReader,
  owner: Principal,
  sale: TransactionDocument,
) {
  const description = host.describe();
  const principal = authorCaller(owner, host);
  const money = sale.lines[0]?.unitPrice;
  const app = { ...description, mode: 'live' as const };
  const candidates = documentDrafts(app)
    .filter(
      (draft) =>
        draft.kind === 'invoice' &&
        draft.money?.currency === money?.currency &&
        draft.money?.scale === money?.scale,
    )
    .map(({ model }) => ({ model, label: description.models[model].label }));
  const invoices: InvoiceDraftOption[] = [];
  for (const candidate of candidates) {
    try {
      const { review, ...details } = await host.describeInvoiceDraft(
        principal,
        {
          source: { model: sale.model, id: sale.id },
          targetModel: candidate.model,
        },
      );
      if (
        matchesSaleReview(sale, review) &&
        sale.header.counterparty === details.buyerLabel
      )
        invoices.push({ ...candidate, ...details });
    } catch (cause) {
      if (!(cause instanceof EngineError) || cause.code !== 'not_found')
        throw cause;
    }
  }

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
  return {
    invoices,
    attemptId: invoices.length ? randomUUID() : null,
    templateName: installable ? (entry?.name ?? null) : null,
  };
}
