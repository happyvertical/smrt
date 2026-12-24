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
import { FROZEN_DOCUMENT_MESSAGE, MoneyValidationError } from './money.js';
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
}

const MAX_LINES = 200;
const LINE_CONTRACTS: ReadonlySet<ContractType> = new Set([
  ContractType.ESTIMATE,
  ContractType.WHOLESALE_ORDER,
]);
const refuse = (message: string) =>
  new MoneyValidationError('INVALID_MONEY_INPUT', message);

function assertLines(lines: readonly DocumentLineInput[]): void {
  if (lines.length > MAX_LINES) throw refuse(`Use at most ${MAX_LINES} lines.`);
  const ids = lines.flatMap(({ id }) => (id ? [id] : []));
  if (new Set(ids).size !== ids.length)
    throw refuse('The same line is listed twice.');
  for (const line of lines) {
    if (!line.description.trim()) throw refuse('Describe every line.');
    if (!Number.isFinite(line.quantity) || line.quantity <= 0)
      throw refuse('Enter a quantity more than zero on every line.');
    if (!Number.isSafeInteger(line.unitPrice) || line.unitPrice < 0)
      throw refuse('Enter a price of zero or more on every line.');
  }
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
    const load = async (on: DatabaseInterface) => {
      const where = { id: input.documentId, tenantId };
      const found = !input.documentId
        ? null
        : isInvoice
          ? await (await InvoiceCollection.create({ db: on })).get(where, {
              cache: false,
            })
          : await (await ContractCollection.create({ db: on })).get(where, {
              cache: false,
            });
      if (!found) throw refuse('This record does not exist.');
      if ('contractType' in found && !LINE_CONTRACTS.has(found.contractType))
        throw refuse('The items on this order are changed with its stock.');
      if (
        found.status !==
        (isInvoice ? InvoiceStatus.DRAFT : ContractStatus.DRAFT)
      )
        throw new MoneyValidationError(
          'FROZEN_DOCUMENT',
          FROZEN_DOCUMENT_MESSAGE,
        );
      return found;
    };
    const document = await load(db);
    await document.withTransaction(async () => {
      const tx = document.db;
      const owner = isInvoice ? 'invoiceId' : 'contractId';
      const items = isInvoice
        ? await InvoiceLineItemCollection.create({ db: tx })
        : await ContractLineItemCollection.create({ db: tx });
      const stored = await items.list({
        where: { [owner]: input.documentId } as never,
        limit: MAX_LINES + 1,
      });
      const storedIds = new Set(stored.map((line) => String(line.id)));
      // Each write recalculates the other lines, so read a line just before
      // changing it.
      const current = async (id: string) => {
        const line = storedIds.has(id)
          ? await items.get({ id }, { cache: false })
          : null;
        if (!line) throw refuse('One of these lines is no longer here.');
        return line;
      };
      const kept = new Set(input.lines.map(({ id }) => id));
      for (const id of storedIds)
        if (!kept.has(id)) await (await current(id)).delete();
      for (const [index, { id, ...values }] of input.lines.entries()) {
        const facts = {
          description: values.description.trim(),
          quantity: values.quantity,
          unitPrice: values.unitPrice,
          sortOrder: index,
        };
        if (!id) {
          await items.create({ ...facts, [owner]: input.documentId } as never);
          continue;
        }
        const line = await current(id);
        Object.assign(line, facts);
        await line.save();
      }
    });
    const saved = await load(db);
    return { totalMinor: saved.totalAmount, currency: saved.currency };
  });
}
