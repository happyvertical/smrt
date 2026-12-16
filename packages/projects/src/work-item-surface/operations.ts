import {
  type OperationSchema,
  validateOperationInput,
} from '@happyvertical/smrt-core/operation-surface';

interface Schema extends OperationSchema {
  pattern?: string;
  minimum?: number;
  maximum?: number;
}

export interface WorkItemQueueEntry {
  id: string;
  key: string | null;
  title: string;
  version: number;
  neededBy: string | null;
  href: string;
}

export interface WorkItemClaimReceipt {
  workItemId: string;
  kind: 'human' | 'agent';
  state: 'active' | 'released' | 'expired';
  generation: number;
  version: number;
  expiresAtMs: number | null;
}

export interface WorkItemOperationInputs {
  list: {
    projectId?: string;
    minimumPriority?: number;
    dueBy?: string;
    limit?: number;
  };
  get: { key: string };
  claim: { workItemId: string; expectedVersion: number; leaseMs?: number };
  heartbeat: {
    workItemId: string;
    generation: number;
    version: number;
    leaseMs: number;
  };
  release: { workItemId: string; generation: number; version: number };
}

export interface WorkItemOperationResults {
  list: { items: WorkItemQueueEntry[] };
  get: { item: WorkItemQueueEntry };
  claim: { claim: WorkItemClaimReceipt };
  heartbeat: { claim: WorkItemClaimReceipt };
  release: { claim: WorkItemClaimReceipt };
}

export type WorkItemOperationName = keyof WorkItemOperationInputs;

export type WorkItemSurfaceClient = {
  [Name in WorkItemOperationName]: (
    input: WorkItemOperationInputs[Name],
  ) => Promise<WorkItemOperationResults[Name]>;
};

const uuid: Schema = {
  type: 'string',
  pattern:
    '^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$',
};
const integer: Schema = {
  type: 'number',
  minimum: 1,
  maximum: Number.MAX_SAFE_INTEGER,
};
const leaseMs = { ...integer, maximum: 86_400_000 };
const fence = { workItemId: uuid, generation: integer, version: integer };

function operation<Name extends WorkItemOperationName>(
  name: Name,
  description: string,
  effect: 'read' | 'write',
  properties: Record<string, Schema>,
  required: string[],
) {
  return {
    name,
    description,
    effect,
    tool: `work_items_${name}`,
    http: { path: `/work-items/${name}`, method: 'POST' as const },
    cli: { command: ['work-items', name] as const },
    openWorld: false,
    permission: `projects.work-items.${name}`,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties,
      required,
    },
    idempotent: effect === 'read',
  };
}

/** Shared transport contract. Claim mutations carry the item's observed version or the caller's claim fence. */
export const WORK_ITEM_OPERATIONS = {
  list: operation(
    'list',
    'List claimable work items.',
    'read',
    {
      projectId: uuid,
      minimumPriority: { ...integer, minimum: 0 },
      dueBy: { type: 'string', minLength: 24, maxLength: 24 },
      limit: { ...integer, maximum: 200 },
    },
    [],
  ),
  get: operation(
    'get',
    'Find a work item by its key, such as WORK-12.',
    'read',
    {
      key: {
        type: 'string',
        pattern: '^[A-Z][A-Z0-9]{1,15}-[1-9][0-9]{0,15}$',
        minLength: 3,
        maxLength: 33,
      },
    },
    ['key'],
  ),
  claim: operation(
    'claim',
    'Claim a work item.',
    'write',
    {
      workItemId: uuid,
      expectedVersion: { ...integer, minimum: 0 },
      leaseMs,
    },
    ['workItemId', 'expectedVersion'],
  ),
  heartbeat: operation(
    'heartbeat',
    'Renew a work item lease.',
    'write',
    {
      ...fence,
      leaseMs,
    },
    [...Object.keys(fence), 'leaseMs'],
  ),
  release: operation(
    'release',
    'Release a work item claim.',
    'write',
    fence,
    Object.keys(fence),
  ),
};

export type WorkItemOperation =
  (typeof WORK_ITEM_OPERATIONS)[WorkItemOperationName];

export function validateWorkItemInput(
  operation: WorkItemOperation,
  input: unknown,
) {
  const issue = validateOperationInput(operation.inputSchema, input);
  if (issue) return issue;
  for (const [key, rule] of Object.entries(operation.inputSchema.properties)) {
    const value = (input as Record<string, unknown>)[key];
    if (
      typeof value === 'string' &&
      rule.pattern &&
      !new RegExp(rule.pattern, 'u').test(value)
    )
      return `input.${key} has an invalid format.`;
    if (
      typeof value === 'number' &&
      (!Number.isSafeInteger(value) ||
        value < (rule.minimum ?? 0) ||
        value > (rule.maximum ?? Number.MAX_SAFE_INTEGER))
    )
      return `input.${key} is outside the supported integer range.`;
  }
  if (operation.name !== 'list') return null;
  const { dueBy } = input as WorkItemOperationInputs['list'];
  if (dueBy !== undefined) {
    const date = new Date(dueBy);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== dueBy)
      return 'dueBy must be a UTC ISO timestamp.';
  }
  return null;
}
