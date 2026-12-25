import { getTestDatabase, prepareWriteInput } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ContractCollection } from '../collections/ContractCollection.js';
import { ContractLineItemCollection } from '../collections/ContractLineItemCollection.js';
import { CustomerCollection } from '../collections/CustomerCollection.js';
import type { MoneyValidationError } from '../money.js';
import { ContractStatus, ContractType } from '../types/index.js';

/** What a person meets when they save an order or estimate form (#6497). */
describe('orders and estimates saved from a form', () => {
  let db: DatabaseInterface;
  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    enableTenancy();
  });
  afterEach(async () => {
    disableTenancy();
    await db.close?.();
  });
  const inTenant = <T>(run: () => Promise<T>) =>
    withTenant({ tenantId: 'form-saves' }, run);

  async function newContract(_meta_type: string) {
    const customers = await CustomerCollection.create({ db });
    const customer = await customers.create({ name: 'Corner Cafe' });
    const contracts = await ContractCollection.create({ db });
    // An older form sent a blank for every field it left empty.
    return contracts.create({
      _meta_type,
      customerId: customer.id,
      currency: 'AUD',
      status: '',
    } as never);
  }
  /** The status and text a generated route answers with. */
  const caught = (run: Promise<unknown>) =>
    run.then(
      () => undefined,
      (error: MoneyValidationError) => ({
        status: error.status,
        message: error.publicMessage,
      }),
    );

  it.each([
    ['WholesaleOrder', ContractType.WHOLESALE_ORDER],
    ['Estimate', ContractType.ESTIMATE],
  ])('a new %s is a draft that takes lines', (model, contractType) =>
    inTenant(async () => {
      const contract = await newContract(model);
      expect(contract).toMatchObject({
        contractType,
        status: ContractStatus.DRAFT,
        moneySnapshotId: '',
      });
      const lines = await ContractLineItemCollection.create({ db });
      await lines.create({
        contractId: contract.id,
        description: 'Loaves',
        quantity: 5,
        unitPrice: 1775,
      });
      const contracts = await ContractCollection.create({ db });
      const saved = await contracts.get({ id: contract.id }, { cache: false });
      expect(saved?.totalAmount).toBe(8875);
    }));

  it.each([
    'amount',
    'taxAmount',
    'moneySnapshotId',
    'taxComponentsJson',
  ])('refuses a typed line %s, which is worked out, instead of dropping it', (name) => {
    const model = '@happyvertical/smrt-commerce:ContractLineItem';
    expect(() => prepareWriteInput(model, { unitPrice: 1 })).not.toThrow();
    expect(() => prepareWriteInput(model, { [name]: '1' })).toThrow(name);
  });

  it('stays a draft until it has a line, and says so', () =>
    inTenant(async () => {
      const contract = await newContract('WholesaleOrder');
      contract.status = ContractStatus.SENT;
      expect(await caught(contract.save())).toMatchObject({
        status: 400,
        message: 'Add at least one line before you change the status.',
      });
    }));

  it('says in plain words why a sent order cannot be changed', () =>
    inTenant(async () => {
      const contract = await newContract('WholesaleOrder');
      const lines = await ContractLineItemCollection.create({ db });
      const line = { contractId: contract.id, description: 'Loaves' };
      await lines.create({ ...line, quantity: 5, unitPrice: 1775 });
      const contracts = await ContractCollection.create({ db });
      const load = async () => {
        const found = await contracts.get(
          { id: contract.id },
          { cache: false },
        );
        if (!found) throw new Error('missing');
        return found;
      };
      const sent = await load();
      sent.status = ContractStatus.SENT;
      await sent.save();

      const frozen = {
        status: 409,
        message:
          'This is no longer a draft, so its amounts and details cannot be changed. Make a new one instead.',
      };
      const changed = await load();
      changed.currency = 'USD';
      expect(await caught(changed.save())).toMatchObject(frozen);
      expect(
        await caught(lines.create({ ...line, quantity: 1, unitPrice: 1 })),
      ).toMatchObject(frozen);
      const back = await load();
      back.status = ContractStatus.DRAFT;
      expect(await caught(back.save())).toMatchObject({
        status: 409,
        message: 'This is already sent, so it cannot be changed to draft.',
      });
    }));

  it('lets an order the old form locked with a blank status be cancelled', () =>
    inTenant(async () => {
      const { id } = await newContract('WholesaleOrder');
      await db.query(
        "UPDATE contracts SET status = '', money_snapshot_id = 'old-snapshot' WHERE id = ?",
        id,
      );
      const contracts = await ContractCollection.create({ db });
      const load = () => contracts.get({ id }, { cache: false });
      const old = await load();
      expect(old?.status).toBe('');
      if (old) old.currency = 'USD';
      expect(await caught(old?.save() as Promise<unknown>)).toMatchObject({
        status: 409,
      });
      const cancelled = await load();
      if (cancelled) cancelled.status = ContractStatus.CANCELLED;
      await cancelled?.save();
      expect((await load())?.status).toBe(ContractStatus.CANCELLED);
    }));
});
