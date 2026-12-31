// Which record actions a package keeps to its own operations (#6693).
import {
  type AppDefinition,
  packageWriteProblem,
} from '../../engine/definition.ts';

const RECORD_ACTIONS = ['create', 'update', 'delete'] as const;

/**
 * The record actions each package list keeps to its package's own operations
 * (#6693), asked of the engine's own rule so the pages hide exactly the
 * controls the engine would refuse. A list with nothing kept is left out.
 */
export function keptByPackage(def: AppDefinition) {
  const kept: Record<string, (typeof RECORD_ACTIONS)[number][]> = {};
  for (const model of Object.keys(def.models)) {
    // A field the app added to the list is the app's to change: with one,
    // Edit stays (the form sends only what changed, and the engine takes an
    // update that names app fields alone).
    const own = Object.keys(def.models[model].fields);
    const actions = RECORD_ACTIONS.filter(
      (action) =>
        packageWriteProblem(
          def,
          model,
          action,
          action === 'update' ? own : undefined,
        ) !== null,
    );
    if (actions.length) kept[model] = actions;
  }
  return kept;
}
