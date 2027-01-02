import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import type {
  OperationContext,
  RecipeSurfaceDefinition,
} from '@happyvertical/smrt-core/operation-surface';
import type { CommerceStockLocationValidator } from '../../order-stock-binding.js';
import {
  type CommerceStockRecipeId,
  commerceStockRecipeSurfaces,
} from '../../order-stock-surface.js';

/**
 * A Commerce stock recipe mounted the way a host mounts it: the host hands
 * the approved stock settings and the stock provider's answer about a
 * location through core's one factory host. Left out, `validateLocation`
 * means a host that cannot ask the provider.
 */
export function commerceStockRecipeSurface(
  recipeId: CommerceStockRecipeId,
  loadApprovedBinding: (
    context: OperationContext,
    database: DatabaseInterface,
  ) => unknown,
  validateLocation?: CommerceStockLocationValidator,
): RecipeSurfaceDefinition {
  return commerceStockRecipeSurfaces[recipeId]({
    resolveActorProfileId: () => null,
    bindingSettings: ({ context, database }) =>
      loadApprovedBinding(context, database as DatabaseInterface),
    ...(validateLocation && {
      check: async ({ name, subject, context, database }) => {
        if (name !== '@happyvertical/smrt-inventory:stock-location')
          return { answered: false };
        const active = await validateLocation({
          database: database as DatabaseInterface,
          tenantId: context.tenantId,
          locationId: String(subject.locationId),
        });
        return active
          ? { answered: true }
          : { answered: true, reason: 'That stock location is not available.' };
      },
    }),
  });
}
