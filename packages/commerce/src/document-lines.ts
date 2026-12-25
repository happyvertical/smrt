/**
 * Set the lines of a draft invoice, estimate or wholesale order in one go
 * (#6497). Totals are worked out from the lines by the document itself.
 *
 * Sales and purchase orders are refused: their lines move stock and belong to
 * the stock operations. The tenant comes from the caller's session.
 */

import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { ContractCollection } from './collections/ContractCollection.js';
import { ContractLineItemCollection } from './collections/ContractLineItemCollection.js';
import { InvoiceCollection } from './collections/InvoiceCollection.js';
import { InvoiceLineItemCollection } from './collections/InvoiceLineItemCollection.js';
import { isFrozen } from './document-money.js';
import { DOCUMENT_MONEY_WRITE } from './document-money-internal.js';
import {
  assertInvoiceLineSource,
  assertInvoiceSourceDelete,
} from './invoice-source-binding.js';
import type { Invoice } from './models/Invoice.js';
import type { InvoiceLineItem } from './models/InvoiceLineItem.js';
import { FROZEN_DOCUMENT_MESSAGE, MoneyValidationError } from './money.js';
import { deterministicSeedId } from './tax/identity.js';
import { withTenantMoneyRuntime } from './tenant-money-barrier.js';
import { ContractStatus, ContractType, InvoiceStatus } from './types/index.js';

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
   * stored lines or the currency have changed since, the save is refused: one
   * person never removes a line another has just added, and a price typed in
   * one currency is never stored in another. Omit it to replace them anyway.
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
  readonly owedMinor?: number;
  /** Names these exact lines and currency; send it back with a changed list. */
  readonly revision: string;
  readonly lines: readonly (DocumentLineInput & {
    readonly id: string;
    readonly amountMinor: number;
  })[];
}

/** The same for the same stored lines, in any read order. */
function revisionOf(
  currency: string,
  lines: readonly (Omit<DocumentLineInput, 'id'> & {
    readonly id?: string | null;
  })[],
): Promise<string> {
  return deterministicSeedId(
    'commerce-document-lines',
    currency,
    ...lines
      .map((line) =>
        JSON.stringify([
          String(line.id),
          line.description,
          line.quantity,
          line.unitPrice,
        ]),
      )
      .sort(),
  );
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
  return withTenant({ tenantId }, async () => {
    const found = await loadDocument(db, tenantId, target);
    const isInvoice = target.document === 'invoice';
    // A credit note is read here too, but owes nothing and is never changed.
    const isCredit = 'kind' in found && found.kind !== 'invoice';
    const items = isInvoice
      ? await InvoiceLineItemCollection.create({ db })
      : await ContractLineItemCollection.create({ db });
    const rows = await items.list({
      where: {
        [isInvoice ? 'invoiceId' : 'contractId']: target.documentId,
      } as never,
      orderBy: ['sortOrder ASC', 'created_at ASC', 'id ASC'],
    });
    return {
      editable:
        found.status ===
          (isInvoice ? InvoiceStatus.DRAFT : ContractStatus.DRAFT) &&
        !isCredit &&
        !(isInvoice && isFrozen(found as Invoice)),
      status: found.status,
      currency: found.currency,
      totalMinor: found.totalAmount,
      ...('amountPaid' in found && !isCredit
        ? { paidMinor: found.amountPaid, owedMinor: found.getBalance() }
        : {}),
      revision: await revisionOf(found.currency, rows),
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
  return withTenant({ tenantId }, async () => {
    // One locked transaction, so a document sent meanwhile keeps its lines.
    await withTenantMoneyRuntime(db, tenantId, async ({ db: tx }) => {
      const document = await loadDocument(tx, tenantId, input);
      // A credit note's lines come from the invoice it corrects.
      if ('kind' in document && document.kind !== 'invoice')
        throw refuse('The lines of a credit note cannot be changed here.');
      if (
        document.status !==
          (isInvoice ? InvoiceStatus.DRAFT : ContractStatus.DRAFT) ||
        // A draft can keep fixed money, after a payment on it is taken back.
        (isInvoice && isFrozen(document as Invoice))
      )
        throw new MoneyValidationError(
          'FROZEN_DOCUMENT',
          FROZEN_DOCUMENT_MESSAGE,
        );
      const owner = isInvoice ? 'invoiceId' : 'contractId';
      const items = isInvoice
        ? await InvoiceLineItemCollection.create({ db: tx })
        : await ContractLineItemCollection.create({ db: tx });
      const current = await items.list({
        where: { [owner]: input.documentId } as never,
      });
      if (
        input.revision !== undefined &&
        input.revision !== (await revisionOf(document.currency, current))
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
