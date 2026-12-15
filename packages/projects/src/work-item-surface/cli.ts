import { parseOperationCommand } from '@happyvertical/smrt-core/operation-surface';
import { validateWorkItemInput, WORK_ITEM_OPERATIONS } from './operations.js';

/** Turn arguments after `work-items` into an authenticated host tool call. */
export async function runWorkItemCommand(
  argv: readonly string[],
  call: (tool: string, input: Record<string, unknown>) => Promise<unknown>,
): Promise<unknown> {
  const { operation, input } = await parseOperationCommand(
    Object.values(WORK_ITEM_OPERATIONS),
    argv,
  );
  const invalid = validateWorkItemInput(
    WORK_ITEM_OPERATIONS[operation.name],
    input,
  );
  if (invalid) throw new TypeError(invalid);
  return call(operation.tool, input);
}
