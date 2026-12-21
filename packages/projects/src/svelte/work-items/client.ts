import { createOperationRestClient } from '@happyvertical/smrt-core/operation-surface';
import {
  WORK_ITEM_OPERATIONS,
  type WorkItemOperationInputs,
  type WorkItemOperationName,
  type WorkItemOperationResults,
  type WorkItemSurfaceClient,
} from '../../work-item-surface/operations.js';

export { OperationError as WorkItemRestError } from '@happyvertical/smrt-core/operation-surface';

export interface WorkItemRestClientOptions {
  basePath: string;
  fetch?: typeof fetch;
  headers?: () => Record<string, string>;
}

/** Browser-safe client. The host's session remains the sole authority for claims. */
export function createWorkItemRestClient(
  options: WorkItemRestClientOptions,
): WorkItemSurfaceClient {
  const request = createOperationRestClient(
    Object.values(WORK_ITEM_OPERATIONS),
    options,
  );
  async function call<Name extends WorkItemOperationName>(
    name: Name,
    input: WorkItemOperationInputs[Name],
  ): Promise<WorkItemOperationResults[Name]> {
    return (await request(
      name,
      input,
    )) as unknown as WorkItemOperationResults[Name];
  }
  return {
    list: (input) => call('list', input),
    get: (input) => call('get', input),
    claim: (input) => call('claim', input),
    current: (input) => call('current', input),
    heartbeat: (input) => call('heartbeat', input),
    release: (input) => call('release', input),
    lanes: (input) => call('lanes', input),
    move: (input) => call('move', input),
  };
}
