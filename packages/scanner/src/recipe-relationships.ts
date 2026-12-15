/**
 * Validate authored literal metadata before it reaches a package manifest.
 */
import type { RecipeRelationships } from '@happyvertical/smrt-types';

const IDENTIFIER = /^[a-zA-Z][a-zA-Z0-9_-]*(?:\.[a-zA-Z0-9_-]+)*$/;
const PACKAGE = '(?:@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*';
const QUALIFIED = new RegExp(`^${PACKAGE}:${IDENTIFIER.source.slice(1)}`);

type RecordValue = Record<string, unknown>;

function record(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fields(
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): value is RecordValue {
  return (
    record(value) &&
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every(
      (key) => required.includes(key) || optional.includes(key),
    )
  );
}

function identifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 128 &&
    IDENTIFIER.test(value) &&
    !Object.hasOwn(Object.prototype, value) &&
    value !== 'prototype'
  );
}

function qualified(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length <= 256 && QUALIFIED.test(value)
  );
}

function version(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function unique(values: readonly unknown[]): boolean {
  return new Set(values).size === values.length;
}

/** Returns a diagnostic suitable for scan errors. */
function phase(value: unknown): boolean {
  return value === 'transaction' || value === 'after-commit';
}

function recipeRelationshipsIssue(
  value: unknown,
  packageName: string,
): string | undefined {
  if (!fields(value, [], ['offers', 'bindings', 'emits', 'triggers'])) {
    return 'relationships must declare offers, bindings, emits or triggers';
  }
  const { offers = [], bindings = [], emits = [], triggers = [] } = value;
  if (
    !Array.isArray(offers) ||
    !Array.isArray(bindings) ||
    !Array.isArray(emits) ||
    !Array.isArray(triggers) ||
    offers.length + bindings.length + emits.length + triggers.length === 0
  ) {
    return 'relationships must contain at least one offer, binding, source event or trigger';
  }

  const offerIds = new Set<string>();
  for (const offer of offers) {
    if (
      !fields(offer, ['id', 'interface', 'version', 'operations']) ||
      !identifier(offer.id) ||
      !qualified(offer.interface) ||
      !version(offer.version) ||
      !record(offer.operations) ||
      Object.keys(offer.operations).length === 0 ||
      !Object.entries(offer.operations).every(
        ([name, operation]) => identifier(name) && identifier(operation),
      ) ||
      offerIds.has(offer.id)
    ) {
      return 'relationships.offers entries need a unique id, qualified interface, positive version and operation map';
    }
    offerIds.add(offer.id);
  }

  const operationsByBinding = new Map<string, readonly string[]>();
  for (const binding of bindings) {
    if (
      !fields(binding, [
        'id',
        'interface',
        'versions',
        'required',
        'operations',
      ]) ||
      !identifier(binding.id) ||
      !qualified(binding.interface) ||
      !Array.isArray(binding.versions) ||
      binding.versions.length === 0 ||
      !Array.from(binding.versions).every(version) ||
      !unique(binding.versions) ||
      typeof binding.required !== 'boolean' ||
      !Array.isArray(binding.operations) ||
      binding.operations.length === 0 ||
      !Array.from(binding.operations).every(identifier) ||
      !unique(binding.operations) ||
      operationsByBinding.has(binding.id)
    ) {
      return 'relationships.bindings entries need a unique id, qualified interface, accepted versions, required flag and operation list';
    }
    operationsByBinding.set(binding.id, binding.operations);
  }

  const events = new Set<string>();
  for (const source of emits) {
    if (
      !fields(source, ['event', 'phase']) ||
      !qualified(source.event) ||
      !source.event.startsWith(`${packageName}:`) ||
      !phase(source.phase)
    ) {
      return 'relationships.emits entries need an event qualified by the declaring package and a supported phase';
    }
    if (events.has(source.event))
      return 'relationships.emits repeats a source event';
    events.add(source.event);
  }

  const effects = new Set<string>();
  const implementations = new Set<string>();
  for (const trigger of triggers) {
    if (
      !fields(trigger, [
        'event',
        'effect',
        'phase',
        'binding',
        'operation',
        'implementation',
      ]) ||
      !qualified(trigger.event) ||
      !qualified(trigger.effect) ||
      !phase(trigger.phase) ||
      !identifier(trigger.binding) ||
      !identifier(trigger.operation) ||
      !operationsByBinding.get(trigger.binding)?.includes(trigger.operation) ||
      !identifier(trigger.implementation)
    ) {
      return 'relationships.triggers entries need a qualified event and effect, supported phase, declared binding operation and implementation id';
    }
    const key = `${trigger.event}/${trigger.effect}`;
    if (effects.has(key))
      return 'relationships.triggers repeats an event and effect';
    if (implementations.has(trigger.implementation))
      return 'relationships.triggers repeats an implementation id';
    effects.add(key);
    implementations.add(trigger.implementation);
  }
  return undefined;
}

/** Return validated literal data, without interpreting any operation references. */
export function readRecipeRelationships(
  value: unknown,
  packageName: string,
): RecipeRelationships {
  const issue = recipeRelationshipsIssue(value, packageName);
  if (issue) throw new Error(issue);
  return value as RecipeRelationships;
}
