import { ObjectRegistry } from '../registry.js';
import type { RegisteredClass, SmartObjectConfig } from './types.js';

/** The non-STI form contributes inherited members without owning a resource. */
export function declaresInheritanceOnly(config: SmartObjectConfig): boolean {
  return config.abstract === true && config.visibility === 'internal';
}

export function isInheritanceOnlyRegistration(model: RegisteredClass): boolean {
  return (
    declaresInheritanceOnly(model.config) &&
    ObjectRegistry.getTableStrategy(
      model.qualifiedName ?? model.name,
      model,
    ) !== 'sti'
  );
}

export function closeInheritanceOnlySurfaces(
  config: SmartObjectConfig,
): SmartObjectConfig {
  return { ...config, api: false, mcp: false, cli: false };
}
