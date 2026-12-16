import {
  laneView,
  type WorkItemLane,
  WorkItemWorkflowError,
} from './locking.js';
import type { Lane, Workflow } from './models.js';

export interface WorkflowLaneDefinition {
  id: string;
  name: string;
  claimable: boolean;
  terminal: boolean;
  wipLimit?: number | null;
  allowedTransitionLaneIds: readonly string[];
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  defaultLaneId: string;
  ongoingLaneId: string;
  lanes: readonly WorkflowLaneDefinition[];
}

export interface WorkflowView {
  id: string;
  name: string;
  defaultLaneId: string;
  ongoingLaneId: string;
  lanes: readonly WorkItemLane[];
}

export function workflowUuid(value: string): string {
  if (
    typeof value !== 'string' ||
    !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)
  )
    throw new WorkItemWorkflowError('invalid', 'A valid UUID is required.');
  return value.toLowerCase();
}

export function workflowText(value: string): string {
  if (typeof value !== 'string' || !value.trim())
    throw new WorkItemWorkflowError(
      'invalid',
      'A nonempty string is required.',
    );
  return value.trim();
}

export function validateDefinition(input: WorkflowDefinition) {
  const id = workflowUuid(input.id);
  const name = workflowText(input.name);
  const defaultLaneId = workflowUuid(input.defaultLaneId);
  const ongoingLaneId = workflowUuid(input.ongoingLaneId);
  if (!Array.isArray(input.lanes))
    throw new WorkItemWorkflowError('invalid', 'Workflow lanes are required.');
  const lanes = new Map<string, WorkItemLane>();
  for (const raw of input.lanes as readonly WorkflowLaneDefinition[]) {
    const laneId = workflowUuid(raw.id);
    const wipLimit = raw.wipLimit ?? null;
    if (
      lanes.has(laneId) ||
      typeof raw.claimable !== 'boolean' ||
      typeof raw.terminal !== 'boolean' ||
      (wipLimit !== null &&
        (!Number.isSafeInteger(wipLimit) || wipLimit <= 0)) ||
      !Array.isArray(raw.allowedTransitionLaneIds) ||
      (raw.terminal && raw.claimable)
    )
      throw new WorkItemWorkflowError('invalid', 'Invalid lane configuration.');
    const targets = raw.allowedTransitionLaneIds.map(workflowUuid);
    if (new Set(targets).size !== targets.length || targets.includes(laneId))
      throw new WorkItemWorkflowError('invalid', 'Invalid lane transitions.');
    lanes.set(laneId, {
      id: laneId,
      workflowId: id,
      name: workflowText(raw.name),
      claimable: raw.claimable,
      terminal: raw.terminal,
      wipLimit,
      allowedTransitionLaneIds: targets,
    });
  }
  if (
    !lanes.has(defaultLaneId) ||
    lanes.get(defaultLaneId)?.terminal ||
    !lanes.has(ongoingLaneId) ||
    lanes.get(ongoingLaneId)?.terminal
  )
    throw new WorkItemWorkflowError(
      'invalid',
      'Default and ongoing lanes must be nonterminal lanes in the workflow.',
    );
  for (const lane of lanes.values()) {
    if (lane.allowedTransitionLaneIds.some((target) => !lanes.has(target)))
      throw new WorkItemWorkflowError(
        'invalid',
        'A transition must reference a lane in its workflow.',
      );
  }
  return { id, name, defaultLaneId, ongoingLaneId, lanes };
}

export function workflowView(workflow: Workflow, lanes: Lane[]): WorkflowView {
  const defaults = lanes.filter((lane) => lane.isDefault && !lane.terminal);
  const ongoing = lanes.filter((lane) => lane.isOngoing && !lane.terminal);
  if (defaults.length !== 1 || ongoing.length !== 1)
    throw new WorkItemWorkflowError(
      'invalid',
      'Workflow needs one default and one ongoing lane.',
    );
  return {
    id: String(workflow.id),
    name: workflow.name,
    defaultLaneId: String(defaults[0].id),
    ongoingLaneId: String(ongoing[0].id),
    lanes: lanes.map(laneView),
  };
}
