import type { OperationFormSpec } from '@happyvertical/smrt-svelte/operations/forms';

/** Where this app's owner sets up or corrects something through an operation's form. */
export function operationSetupLink({
  recipeId,
  operation,
  title,
}: OperationFormSpec) {
  return {
    title,
    href: `/operations/setup/${encodeURIComponent(recipeId)}/${encodeURIComponent(operation)}`,
  };
}
