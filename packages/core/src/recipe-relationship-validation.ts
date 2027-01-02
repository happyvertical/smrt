import type { RecipeRelationships } from '@happyvertical/smrt-types';
import { checkSchema } from './operation-schema-validation.js';

type JsonSchema = Record<string, unknown>;

const identifier: JsonSchema = {
  type: 'string',
  maxLength: 128,
  pattern:
    '^(?!(?:constructor|prototype|__proto__)$)[a-zA-Z][a-zA-Z0-9_-]*(?:\\.[a-zA-Z0-9_-]+)*$',
};
const qualified: JsonSchema = {
  type: 'string',
  maxLength: 256,
  pattern:
    '^(?:@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*:[a-zA-Z][a-zA-Z0-9_-]*(?:\\.[a-zA-Z0-9_-]+)*$',
};
const version: JsonSchema = {
  type: 'integer',
  minimum: 1,
  maximum: Number.MAX_SAFE_INTEGER,
};
const list = (items: JsonSchema, minItems = 0): JsonSchema => ({
  type: 'array',
  items,
  minItems,
});
const shape = (
  properties: Record<string, JsonSchema>,
  required = Object.keys(properties),
): JsonSchema => ({
  type: 'object',
  properties: Object.assign(Object.create(null), properties),
  required,
  additionalProperties: false,
});

const phase = { type: 'string', enum: ['transaction', 'after-commit'] };

const relationships = shape(
  {
    offers: list(
      shape({
        id: identifier,
        interface: qualified,
        version,
        operations: { type: 'object' },
      }),
    ),
    bindings: list(
      shape({
        id: identifier,
        interface: qualified,
        versions: list(version, 1),
        required: { type: 'boolean' },
        operations: list(identifier, 1),
      }),
    ),
    emits: list(shape({ event: qualified, phase })),
    triggers: list(
      shape({
        event: qualified,
        effect: qualified,
        phase,
        binding: identifier,
        operation: identifier,
        implementation: identifier,
      }),
    ),
  },
  [],
);

const unique = (values: readonly unknown[]) =>
  values.length === new Set(values).size;

/** Validate catalog JSON independently of the scanner and its Node dependencies. */
export function recipeRelationshipsIssue(
  value: unknown,
  packageName?: string,
): string | undefined {
  const problem = checkSchema(relationships, value, 'relationships');
  if (problem) return problem.message;

  const {
    offers = [],
    bindings = [],
    emits = [],
    triggers = [],
  } = value as RecipeRelationships;
  if (offers.length + bindings.length + emits.length + triggers.length === 0) {
    return 'relationships must declare an offer, binding, source event or trigger';
  }
  if (
    !unique(offers.map(({ id }) => id)) ||
    !unique(bindings.map(({ id }) => id)) ||
    !unique(triggers.map(({ implementation }) => implementation))
  )
    return 'relationships repeats an offer, binding or trigger id';

  if (!unique(emits.map(({ event }) => event))) {
    return 'relationships.emits repeats a source event';
  }
  if (emits.some(({ event }) => !event.startsWith(`${packageName}:`))) {
    return 'relationships.emits needs events qualified by the declaring package';
  }

  for (const { operations } of offers) {
    const entries = Object.entries(operations);
    if (
      !entries.length ||
      entries.some(
        ([name, target]) =>
          checkSchema(identifier, name) || checkSchema(identifier, target),
      )
    )
      return 'relationships.offers needs a valid operation map';
  }
  for (const binding of bindings) {
    if (!unique(binding.versions) || !unique(binding.operations)) {
      return 'relationships.bindings repeats a version or operation';
    }
  }
  const claimed = new Set<string>();
  for (const trigger of triggers) {
    if (
      !bindings
        .find(({ id }) => id === trigger.binding)
        ?.operations.includes(trigger.operation)
    ) {
      return 'relationships.triggers references an undeclared binding operation';
    }
    const key = JSON.stringify([trigger.event, trigger.effect]);
    if (claimed.has(key))
      return 'relationships.triggers repeats an event and effect';
    claimed.add(key);
  }
  return undefined;
}
