import {
  SmrtCollection,
  SmrtObject,
  type SmrtObjectOptions,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';

/** @internal Only the order commands can append a receipt. */
export const COMMERCE_ORDER_ACTION_WRITE = Symbol(
  'commerce order action write',
);

type ActionKind =
  | 'market-order-draft'
  | 'market-order-change'
  | 'market-order-cancel'
  | 'purchase-order-draft'
  | 'sale-post'
  | 'sale-reverse'
  | 'purchase-issue'
  | 'purchase-receive'
  | 'fulfillment-ship';

/** Append-only evidence of a draft or order lifecycle operation. */
@TenantScoped({ mode: 'required' })
@smrt({
  api: false,
  cli: false,
  mcp: false,
  indexes: [
    {
      name: 'commerce_order_action_contract_line',
      columns: ['tenantId', 'contractId', 'kind', 'lineId', 'receiptSequence'],
    },
  ],
})
export class CommerceOrderAction extends SmrtObject {
  static readonly commandWriteContract = {
    owner: 'Commerce order action commands',
    refusal: 'Commerce order action history requires its owning commands',
  } as const;

  @tenantId() tenantId = '';
  contractId = '';
  lineId = '';
  kind: ActionKind = 'sale-post';
  receiptSequence = 0;
  remainingUnits = '';
  requestJson = '';
  receiptJson = '';

  constructor(options: SmrtObjectOptions & Partial<CommerceOrderAction> = {}) {
    super(options);
    for (const key of [
      'tenantId',
      'contractId',
      'lineId',
      'kind',
      'receiptSequence',
      'remainingUnits',
      'requestJson',
      'receiptJson',
    ] as const)
      if (options[key] !== undefined)
        Object.assign(this, { [key]: options[key] });
  }

  override async save(_options?: SmrtSaveOptions): Promise<this> {
    throw new Error(CommerceOrderAction.commandWriteContract.refusal);
  }

  /** @internal Save new order action evidence exactly once. */
  async append(capability: typeof COMMERCE_ORDER_ACTION_WRITE): Promise<this> {
    if (capability !== COMMERCE_ORDER_ACTION_WRITE || (await this.isSaved()))
      throw new Error('Commerce order action history can only be appended');
    this.requireInsertOnSave();
    return super.save({ trackSync: false });
  }

  override async delete(): Promise<void> {
    throw new Error('Commerce order action history cannot be deleted');
  }
}

/** @internal Storage for order commands. */
export class CommerceOrderActionCollection extends SmrtCollection<CommerceOrderAction> {
  static readonly _itemClass = CommerceOrderAction;
}
