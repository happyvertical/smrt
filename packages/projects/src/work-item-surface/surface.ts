import {
  createOperationSurface,
  type OperationContext,
  OperationError,
} from '@happyvertical/smrt-core/operation-surface';
import {
  claimAttribution,
  type WorkItemClaimActor,
  WorkItemClaimError,
  type WorkItemClaimsService,
} from '../claims/service.js';
import type { WorkItemClaimableService } from '../work-items/queue.js';
import { inWorkItemTenant } from '../work-items/requests.js';
import type { WorkItemLane } from '../workflows/locking.js';
import { WorkItemWorkflowError } from '../workflows/locking.js';
import type { WorkItemWorkflowService } from '../workflows/service.js';
import {
  validateWorkItemInput,
  WORK_ITEM_OPERATIONS,
  type WorkItemClaimReceipt,
  type WorkItemLaneSummary,
  type WorkItemOperation,
  type WorkItemOperationInputs,
  type WorkItemOperationName,
  type WorkItemOperationResults,
} from './operations.js';

export interface WorkItemSurfaceOptions {
  claims: WorkItemClaimsService;
  claimable: WorkItemClaimableService;
  /**
   * Lane reads and moves. Compose it with `assertWorkItemClaimAllowsMove` as
   * its move guard. Without it `lanes` and `move` answer `not_found`.
   */
  workflows?: WorkItemWorkflowService;
  /** Resolve the exact application route for a row the service already authorized. */
  itemHref: (workItemId: string) => string;
  /** Host capability check. The service also checks access to each item. */
  permit: (
    actor: WorkItemClaimActor,
    operation: WorkItemOperation,
  ) => boolean | Promise<boolean>;
}

function identity(actor: WorkItemClaimActor | null): OperationContext | null {
  return (
    actor && {
      tenantId: actor.tenantId,
      actor: { type: 'user', id: actor.userId },
    }
  );
}

function claimActor(context: OperationContext): WorkItemClaimActor {
  return { tenantId: context.tenantId, userId: context.actor.id };
}

function receipt(
  claim: Omit<WorkItemClaimReceipt, 'attribution'> &
    Parameters<typeof claimAttribution>[0],
): WorkItemClaimReceipt {
  const { workItemId, generation, kind, state, version, expiresAtMs } = claim;
  const attribution = claimAttribution(claim);
  return {
    workItemId,
    generation,
    kind,
    state,
    version,
    expiresAtMs,
    ...(Object.keys(attribution).length > 0 && { attribution }),
  };
}

const ATTRIBUTION_FIELDS = [
  'runtime',
  'session',
  'branch',
  'worktree',
  'reason',
  'handoff',
] as const;

/** Move the flat attribution fields of a surface input into the service's `attribution` object. */
function withAttribution<T extends Record<string, unknown>>(input: T) {
  const attribution: Record<string, unknown> = {};
  const rest: Record<string, unknown> = { ...input };
  for (const field of ATTRIBUTION_FIELDS) {
    if (field in rest) attribution[field] = rest[field];
    delete rest[field];
  }
  return { ...rest, attribution } as Omit<
    T,
    (typeof ATTRIBUTION_FIELDS)[number]
  > & {
    attribution: Record<string, string>;
  };
}

const laneSummary = ({
  id,
  name,
  claimable,
  terminal,
}: WorkItemLane): WorkItemLaneSummary => ({ id, name, claimable, terminal });

const WORKFLOW_CODES = {
  denied: 'forbidden',
  missing: 'not_found',
  invalid: 'invalid',
  stale: 'conflict',
  'in-use': 'conflict',
  capacity: 'conflict',
} as const;

type Run = {
  [Name in WorkItemOperationName]: (
    actor: WorkItemClaimActor,
    input: WorkItemOperationInputs[Name],
  ) => Promise<WorkItemOperationResults[Name]>;
};

type Principal = { tenantId?: string | null };

/** Explicit host mount for the queue and claim lifecycle. Cookie hosts own origin/CSRF checks. */
export function createWorkItemSurface(options: WorkItemSurfaceOptions) {
  const workflows = () => {
    if (!options.workflows)
      throw new OperationError('not_found', 'Lane moves are not available.');
    return options.workflows;
  };
  const workflowActor = (actor: WorkItemClaimActor) => ({
    tenantId: actor.tenantId,
    actorId: actor.userId,
  });
  const actions: Run = {
    list: async (actor, input) => {
      const { items } = await options.claimable.list(actor, input);
      return {
        items: items.map(({ id, key, title, version, neededBy }) => ({
          id,
          key,
          title,
          version,
          neededBy,
          href: options.itemHref(id),
        })),
      };
    },
    get: async (actor, { key }) => {
      const item = await options.claimable.getByKey(actor, key);
      if (!item) throw new OperationError('not_found', 'Work item not found.');
      return {
        item: {
          id: item.id,
          key: item.key,
          title: item.title,
          version: item.version,
          neededBy: item.neededBy,
          href: options.itemHref(item.id),
        },
      };
    },
    claim: async (actor, input) => ({
      claim: receipt(
        await options.claims.acquire(actor, withAttribution(input)),
      ),
    }),
    current: async (actor, { workItemId }) => {
      const claim = await options.claims.current(actor, workItemId);
      return { claim: claim && receipt(claim) };
    },
    heartbeat: async (actor, input) => ({
      claim: receipt(
        await options.claims.heartbeat(actor, withAttribution(input)),
      ),
    }),
    release: async (actor, input) => ({
      claim: receipt(
        await options.claims.release(actor, withAttribution(input)),
      ),
    }),
    lanes: async (actor, { workItemId }) => {
      const service = workflows();
      const item = await options.claimable.getById(actor, workItemId);
      if (!item) throw new OperationError('not_found', 'Work item not found.');
      const locked = await inWorkItemTenant(
        { tenantId: actor.tenantId, callerId: actor.userId },
        async () => {
          const placement = await service.getPlacement(
            workflowActor(actor),
            workItemId,
          );
          if (!placement?.lane) return { lane: null, moves: [] };
          const { lane } = placement;
          let moves: WorkItemLaneSummary[] = [];
          try {
            const graph = (
              await service.listWorkflows(workflowActor(actor))
            ).find(({ id }) => id === lane.workflowId);
            // Keep the order the workflow declares its transitions in.
            const byId = new Map(
              (graph?.lanes ?? []).map((candidate) => [
                candidate.id,
                candidate,
              ]),
            );
            moves = lane.allowedTransitionLaneIds
              .filter((id) => id !== lane.id)
              .flatMap((id) => byId.get(id) ?? [])
              .map(laneSummary);
          } catch (error) {
            // An actor who may move an item but not read every workflow
            // still gets its placement, with no move to offer.
            if (
              !(
                error instanceof WorkItemWorkflowError &&
                error.code === 'denied'
              )
            )
              throw error;
          }
          return { lane: laneSummary(lane), moves };
        },
      );
      return { version: item.version, ...locked };
    },
    move: async (actor, input) => {
      const service = workflows();
      const { lane } = await inWorkItemTenant(
        { tenantId: actor.tenantId, callerId: actor.userId },
        () => service.move(workflowActor(actor), input),
      );
      if (!lane) throw new OperationError('internal', 'The move failed.');
      // A successful move bumps the item version; read the new one back.
      const item = await options.claimable.getById(actor, input.workItemId);
      return {
        item: {
          id: input.workItemId,
          version: item?.version ?? input.expectedVersion + 1,
          lane: laneSummary(lane),
        },
      };
    },
  };
  const surface = createOperationSurface<WorkItemOperationName>({
    operations: Object.values(WORK_ITEM_OPERATIONS),
    permit: ({ operation, context }) =>
      options.permit(claimActor(context), WORK_ITEM_OPERATIONS[operation.name]),
    validate: (name, input) =>
      validateWorkItemInput(WORK_ITEM_OPERATIONS[name], input),
    async run(name, context, input) {
      try {
        return await actions[name](claimActor(context), input as never);
      } catch (error) {
        if (error instanceof WorkItemWorkflowError)
          throw new OperationError(WORKFLOW_CODES[error.code], error.message);
        if (!(error instanceof WorkItemClaimError)) throw error;
        const code =
          error.code === 'invalid_input'
            ? 'invalid'
            : error.code === 'unavailable'
              ? 'not_found'
              : error.code;
        throw new OperationError(code, error.message);
      }
    },
  });

  return {
    rest(
      request: Request,
      mount: { path: string; actor: WorkItemClaimActor | null },
    ) {
      return surface.rest(request, {
        path: mount.path,
        context: identity(mount.actor),
      });
    },
    mcpTools<P extends Principal>(
      context: (principal: P) => WorkItemClaimActor | null,
    ) {
      return surface.mcpTools({
        context(principal) {
          const actor = context(principal as P);
          return principal.tenantId === actor?.tenantId
            ? identity(actor)
            : null;
        },
      });
    },
    toolScopes: surface.toolScopes,
  };
}
