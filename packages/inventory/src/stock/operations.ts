import type {
  HostOperationDefinition,
  OperationSchema,
} from '@happyvertical/smrt-core/operation-surface';

export type InventoryStockOperationName =
  | 'setupLocation'
  | 'postReceipt'
  | 'postCorrection'
  | 'postIssue'
  | 'postReservation'
  | 'postFulfillment';

const id = { type: 'string', minLength: 1, maxLength: 256 };
const attribution = {
  operationId: id,
  skuId: id,
  locationId: id,
  reasonCode: id,
  sourceType: id,
  sourceId: id,
  lotId: id,
  effectiveAt: { type: 'string', minLength: 1, maxLength: 64 },
  note: { type: 'string', maxLength: 2000 },
};
const qty = { type: 'number' };
const source = ['sourceType', 'sourceId'];

function operation(
  name: InventoryStockOperationName,
  action: string,
  description: string,
  properties: Record<string, OperationSchema>,
  required: string[],
): HostOperationDefinition<InventoryStockOperationName> {
  return {
    name,
    tool: `inventory_stock_${action}`,
    description,
    permission: `inventory.stock.${action}`,
    effect: 'write',
    idempotent: true,
    openWorld: false,
    http: { method: 'POST', path: `/inventory/stock/${action}` },
    cli: { command: ['inventory-stock', action] },
    inputSchema: {
      type: 'object',
      properties: { ...attribution, ...properties },
      required: ['operationId', 'skuId', 'locationId', ...required],
      additionalProperties: false,
    },
  };
}

export const INVENTORY_STOCK_OPERATIONS = [
  {
    name: 'setupLocation',
    tool: 'inventory_stock_setup_location',
    description:
      'Set up the first stock location or resolve an explicitly reviewed location name.',
    permission: 'inventory.stock.setup-location',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    http: { method: 'POST', path: '/inventory/stock/setup-location' },
    cli: { command: ['inventory-stock', 'setup-location'] },
    inputSchema: {
      type: 'object',
      properties: {
        operationId: id,
        name: { type: 'string', minLength: 1, maxLength: 80 },
        mode: { type: 'string', enum: ['named'] },
      },
      required: ['operationId', 'name'],
      additionalProperties: false,
    },
  },
  operation('postReceipt', 'receive', 'Receive available stock.', { qty }, [
    'qty',
  ]),
  operation(
    'postCorrection',
    'correct',
    'Correct a stock level and record the reason.',
    {
      delta: qty,
      state: {
        type: 'string',
        enum: ['available', 'wip', 'qc_hold', 'damaged'],
      },
    },
    ['delta', 'reasonCode'],
  ),
  operation(
    'postIssue',
    'issue',
    'Issue available stock immediately.',
    { qty },
    ['qty'],
  ),
  operation(
    'postReservation',
    'reserve',
    'Reserve available stock for the named source.',
    { qty },
    ['qty', ...source],
  ),
  operation(
    'postFulfillment',
    'fulfill',
    'Fulfill exactly one matching stock reservation.',
    {
      qty,
      reservationOperationId: id,
    },
    ['qty', ...source, 'reservationOperationId'],
  ),
] as const satisfies readonly HostOperationDefinition<InventoryStockOperationName>[];
