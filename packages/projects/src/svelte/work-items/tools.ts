import {
  createOperationWebMcpTools,
  OperationError,
} from '@happyvertical/smrt-core/operation-surface';
import {
  validateWorkItemInput,
  WORK_ITEM_OPERATIONS,
  type WorkItemOperationName,
  type WorkItemSurfaceClient,
} from '../../work-item-surface/operations.js';

export type ConfirmWorkItemToolWrite = (
  request: { operation: WorkItemOperationName; input: Record<string, unknown> },
  signal?: AbortSignal,
) => boolean | Promise<boolean>;

/** Use the same mounted client as the UI and confirm writes before dispatch. */
export function createWorkItemWebMcpTools(options: {
  client: () => WorkItemSurfaceClient;
  confirmWrite?: ConfirmWorkItemToolWrite;
  onChange?: () => void;
}) {
  return createOperationWebMcpTools(Object.values(WORK_ITEM_OPERATIONS), {
    call: (name, input) => options.client()[name](input as never),
    confirm(request, signal) {
      const reason = validateWorkItemInput(
        WORK_ITEM_OPERATIONS[request.operation],
        request.input,
      );
      if (reason) throw new OperationError('invalid', reason);
      return options.confirmWrite?.(request, signal) ?? false;
    },
    changed: options.onChange,
  });
}
