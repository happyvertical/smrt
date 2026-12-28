/**
 * Set the lines of a draft invoice, estimate or wholesale order in one go
 * (#6497). Totals are worked out from the lines by the document itself.
 *
 * Sales and purchase orders are refused: their lines move stock and belong to
 * the stock operations. The tenant comes from the caller's session.
 */

import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { ContractCollection } from './collections/ContractCollection.js';
import { ContractLineItemCollection } from './collections/ContractLineItemCollection.js';
import { InvoiceCollection } from './collections/InvoiceCollection.js';
import { InvoiceLineItemCollection } from './collections/InvoiceLineItemCollection.js';
import { isFrozen as isContractFrozen } from './contract-money.js';
import { isFrozen as isInvoiceFrozen } from './document-money.js';
import { DOCUMENT_MONEY_WRITE } from './document-money-internal.js';
import {
  assertInvoiceLineSource,
  assertInvoiceSourceDelete,
} from './invoice-source-binding.js';
import type { Contract } from './models/Contract.js';
import type { ContractLineItem } from './models/ContractLineItem.js';
import { Invoice } from './models/Invoice.js';
import type { InvoiceLineItem } from './models/InvoiceLineItem.js';
import { FROZEN_DOCUMENT_MESSAGE, MoneyValidationError } from './money.js';
import { deterministicSeedId } from './tax/identity.js';
import {
  withDocumentTenant,
  withTenantMoneyRuntime,
} from './tenant-money-barrier.js';
import { ContractType } from './types/index.js';

export interface DocumentLineInput {
  /** An existing line to change; omit it for a new one. */
  readonly id?: string;
  readonly description: string;
  readonly quantity: number;
  /** Minor units of the document's currency. */
  readonly unitPrice: number;
}

export interface SetDocumentLinesInput {
  readonly document: 'invoice' | 'contract';
  readonly documentId: string;
  /** The whole list: a stored line that is not in it is removed. */
  readonly lines: readonly DocumentLineInput[];
  /**
   * The {@link DocumentLines.revision} this list was made from. When the
   * stored lines, their order, discounts or tax, or the document's currency or
   * tax basis have changed since, the save is refused: one person never removes
   * a line another has just added, and a price typed in one currency or without
   * tax is never stored as another. Omit it to replace them anyway.
   */
  readonly revision?: string;
}

const MAX_LINES = 200;
const LINE_CONTRACTS: ReadonlySet<ContractType> = new Set([
  ContractType.ESTIMATE,
  ContractType.WHOLESALE_ORDER,
]);
const refuse = (message: string) =>
  new MoneyValidationError('INVALID_MONEY_INPUT', message);

function assertLines(lines: readonly DocumentLineInput[]): void {
  if (!Array.isArray(lines)) throw refuse('Send the lines as a list.');
  if (lines.length > MAX_LINES) throw refuse(`Use at most ${MAX_LINES} lines.`);
  if (lines.some((line) => !line || typeof line !== 'object'))
    throw refuse('Describe every line.');
  const ids = lines.flatMap(({ id }) => (id ? [id] : []));
  if (new Set(ids).size !== ids.length)
    throw refuse('The same line is listed twice.');
  for (const line of lines) {
    if (typeof line.description !== 'string' || !line.description.trim())
      throw refuse('Describe every line.');
    if (!Number.isFinite(line.quantity) || line.quantity <= 0)
      throw refuse('Enter a quantity more than zero on every line.');
    if (!Number.isSafeInteger(line.unitPrice) || line.unitPrice < 0)
      throw refuse('Enter a price of zero or more on every line.');
  }
}

/** A document's lines, and for an invoice what is still owed. */
export interface DocumentLines {
  /** Only a draft's lines can change. */
  readonly editable: boolean;
  readonly status: string;
  readonly currency: string;
  readonly totalMinor: number;
  readonly paidMinor?: number;
  /** What a payment can still cover now, so without {@link heldMinor}. */
  readonly owedMinor?: number;
  /** Kept back by agreement and not yet released, when there is any. */
  readonly heldMinor?: number;
  /** Names this exact list; send it back with a changed one. */
  readonly revision: string;
  readonly lines: readonly (DocumentLineInput & {
    readonly id: string;
    readonly amountMinor: number;
  })[];
}

/** Everything that gives the stored list its meaning, in the order it has. */
function revisionOf(
  document: Invoice | Contract,
  lines: readonly (InvoiceLineItem | ContractLineItem)[],
): Promise<string> {
  return deterministicSeedId(
    'commerce-document-lines',
    String(document.id),
    document.currency,
    document.lineAmountType,
    document.taxRoundingScope,
    ...lines.map((line) =>
      JSON.stringify([
        String(line.id),
        line.description,
        line.quantity,
        line.unitPrice,
        line.discountType,
        line.discountRate,
        line.discount,
        line.taxMode,
        line.taxCodeId,
      ]),
    ),
  );
}

/** Only a draft whose money is not fixed yet can change. */
const isFrozen = (document: Invoice | Contract) =>
  document instanceof Invoice
    ? isInvoiceFrozen(document)
    : isContractFrozen(document);

/** The stored lines in the order they were entered. */
async function loadLines(
  db: DatabaseInterface,
  { document, documentId }: Omit<SetDocumentLinesInput, 'lines'>,
) {
  const isInvoice = document === 'invoice';
  const items = isInvoice
    ? await InvoiceLineItemCollection.create({ db })
    : await ContractLineItemCollection.create({ db });
  const lines = await items.list({
    where: { [isInvoice ? 'invoiceId' : 'contractId']: documentId } as never,
    orderBy: ['sortOrder ASC', 'created_at ASC', 'id ASC'],
  });
  return { items, lines };
}

async function loadDocument(
  db: DatabaseInterface,
  tenantId: string,
  { document, documentId }: Omit<SetDocumentLinesInput, 'lines'>,
) {
  const where = { id: documentId, tenantId };
  const found = !documentId
    ? null
    : document === 'invoice'
      ? await (await InvoiceCollection.create({ db })).get(where, {
          cache: false,
        })
      : await (await ContractCollection.create({ db })).get(where, {
          cache: false,
        });
  if (!found) throw refuse('This record does not exist.');
  if ('contractType' in found && !LINE_CONTRACTS.has(found.contractType))
    throw refuse('The items on this order are changed with its stock.');
  return found;
}

/** Read a document's lines in the order they were entered. */
export async function readDocumentLines(
  db: DatabaseInterface,
  tenantId: string,
  target: Omit<SetDocumentLinesInput, 'lines'>,
): Promise<DocumentLines> {
  return withDocumentTenant(tenantId, async () => {
    const found = await loadDocument(db, tenantId, target);
    // A credit note is read here too, but owes nothing and is never changed.
    const isCredit = 'kind' in found && found.kind !== 'invoice';
    const { lines: rows } = await loadLines(db, target);
    const payable =
      'getPayableFacts' in found && !isCredit ? found.getPayableFacts() : null;
    return {
      editable: !isCredit && !isFrozen(found),
      status: found.status,
      currency: found.currency,
      totalMinor: found.totalAmount,
      ...('amountPaid' in found && payable
        ? {
            paidMinor: found.amountPaid,
            owedMinor: payable.currentlyDueMinor,
            ...(payable.retainedRemainingMinor > 0
              ? { heldMinor: payable.retainedRemainingMinor }
              : {}),
          }
        : {}),
      revision: await revisionOf(found, rows),
      lines: rows.map((line) => ({
        id: String(line.id),
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        amountMinor: line.amount,
      })),
    };
  });
}

/** Replace a draft's lines, all or none, and return its new total. */
export async function setDocumentLines(
  db: DatabaseInterface,
  tenantId: string,
  input: SetDocumentLinesInput,
): Promise<{ readonly totalMinor: number; readonly currency: string }> {
  assertLines(input.lines);
  const isInvoice = input.document === 'invoice';
  return withDocumentTenant(tenantId, async () => {
    // One locked transaction, so a document sent meanwhile keeps its lines.
    await withTenantMoneyRuntime(db, tenantId, async ({ db: tx }) => {
      const document = await loadDocument(tx, tenantId, input);
      // A credit note's lines come from the invoice it corrects.
      if ('kind' in document && document.kind !== 'invoice')
        throw refuse('The lines of a credit note cannot be changed here.');
      // A draft can keep fixed money, after a payment on it is taken back.
      if (isFrozen(document))
        throw new MoneyValidationError(
          'FROZEN_DOCUMENT',
          FROZEN_DOCUMENT_MESSAGE,
        );
      const owner = isInvoice ? 'invoiceId' : 'contractId';
      const { items, lines: current } = await loadLines(tx, input);
      if (
        input.revision !== undefined &&
        input.revision !== (await revisionOf(document, current))
      )
        throw new MoneyValidationError(
          'DOCUMENT_CHANGED',
          'These lines have changed since you opened them. Reload the page to see them.',
        );
      const stored = new Map(current.map((line) => [String(line.id), line]));
      if (input.lines.some(({ id }) => id && !stored.has(id)))
        throw refuse('One of these lines is no longer here.');

      // An ordinary line save works the whole document out again. Write every
      // line first and save the document once, or a long list takes minutes.
      const kept = new Set(input.lines.map(({ id }) => id));
      for (const [id, line] of stored) {
        if (kept.has(id)) continue;
        if (isInvoice) assertInvoiceSourceDelete([line as InvoiceLineItem]);
        await line.deleteDerived(DOCUMENT_MONEY_WRITE);
      }
      for (const [index, { id, ...values }] of input.lines.entries()) {
        const facts = {
          description: values.description.trim(),
          quantity: values.quantity,
          unitPrice: values.unitPrice,
          sortOrder: index,
        };
        const before = id ? stored.get(id) : undefined;
        const line =
          before ??
          (await items.prepareLine({
            [owner]: input.documentId,
            tenantId,
          }));
        Object.assign(line, facts);
        // Nothing here can change where a line came from, so it is its own
        // record of that.
        if (isInvoice)
          await assertInvoiceLineSource(
            tx,
            document as Invoice,
            line as InvoiceLineItem,
            before ? (line as InvoiceLineItem) : null,
          );
        await line.saveDerived(DOCUMENT_MONEY_WRITE);
      }
      await document.save();
    });
    const saved = await loadDocument(db, tenantId, input);
    return { totalMinor: saved.totalAmount, currency: saved.currency };
  });
}
