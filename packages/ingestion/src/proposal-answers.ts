import type { GenerativeProposalInput } from './proposal-contracts.js';

type Schema = Record<string, unknown>;

/** Sent after the shared instructions, which otherwise ask for absent optional arguments to be left out. */
export const answerEveryArgumentInstructions =
  ' Every args key is required here: answer null for any argument the evidence does not state, and null for a candidate reference unless an offered candidate is the very party or record the document names. Write the JSON compactly, with no line breaks or indentation.';

const isSchema = (value: unknown): value is Schema =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Whether a schema refuses null for certain. Anything not decided by its own
 * `type`, `enum`, `const`, `anyOf` or `oneOf` counts as "may take null", so
 * a null the handler could mean is never added or removed here.
 */
function refusesNull(schema: unknown): boolean {
  if (schema === false) return true;
  if (!isSchema(schema)) return false;
  if (typeof schema.type === 'string') return schema.type !== 'null';
  if (Array.isArray(schema.type)) return !schema.type.includes('null');
  if (Array.isArray(schema.enum)) return !schema.enum.includes(null);
  if ('const' in schema) return schema.const !== null;
  for (const branches of [schema.anyOf, schema.oneOf])
    if (Array.isArray(branches)) return branches.every(refusesNull);
  return false;
}

/** An object whose branches relate its properties: requiring them all could contradict it. */
const relatesProperties = (schema: Schema) =>
  ['allOf', 'anyOf', 'oneOf'].some((keyword) => keyword in schema);

/** Require every property; one the schema left optional may be answered null. */
function requireAnswers(schema: unknown): unknown {
  if (!isSchema(schema)) return schema;
  if (schema.type === 'array' && isSchema(schema.items))
    return { ...schema, items: requireAnswers(schema.items) };
  if (
    schema.type !== 'object' ||
    !isSchema(schema.properties) ||
    relatesProperties(schema)
  )
    return schema;
  const required = new Set(
    Array.isArray(schema.required) ? (schema.required as string[]) : [],
  );
  const properties = Object.entries(schema.properties).map(
    ([name, property]) => {
      if (required.has(name)) return [name, requireAnswers(property)];
      if (!refusesNull(property)) return [name, property];
      required.add(name);
      return [name, { anyOf: [requireAnswers(property), { type: 'null' }] }];
    },
  );
  return {
    ...schema,
    properties: Object.fromEntries(properties),
    required: [...required],
  };
}

/**
 * The response schema with an answer required for every handler argument (#6660).
 *
 * A grammar that lets an argument be absent also lets a model drop one the
 * document states. Here each is answered, null meaning "not in the evidence";
 * {@link dropNullAnswers} removes those nulls before validation.
 *
 * Candidate references come last and may always be null. Asked for first, a
 * model picked an offered candidate even when the document named another party;
 * asked for after the other arguments, it left the reference blank.
 */
export function answerEveryArgument<T>(
  responseSchema: T,
  input: GenerativeProposalInput,
): T {
  const schema = structuredClone(responseSchema) as {
    properties: {
      suggestions: {
        items?: { anyOf: Array<{ properties: { args: unknown } }> };
      };
    };
  };
  const variants = schema.properties.suggestions.items?.anyOf ?? [];
  // One variant per offered handler, in the offered order.
  for (const [index, { handler, candidates }] of input.offered.entries()) {
    const variant = variants[index].properties;
    const args = requireAnswers(variant.args) as Schema;
    variant.args = args;
    if (!isSchema(args.properties) || relatesProperties(args)) continue;
    const own = (handler.argsSchema as Schema).properties;
    for (const [field, reference] of Object.entries(handler.references)) {
      const property = isSchema(own) ? own[field] : undefined;
      if (reference.kind !== 'candidate' || !refusesNull(property)) continue;
      // Not wrapped above, so its provider copy may take null: leave it.
      if (!(args.required as string[]).includes(field)) continue;
      const answer = args.properties[field] as { anyOf: unknown[] };
      const offered = candidates.some(
        (candidate) => candidate.model === reference.model,
      );
      delete args.properties[field];
      args.properties[field] = offered
        ? { anyOf: [{ type: 'null' }, answer.anyOf[0]] }
        : { type: 'null' };
    }
  }
  return schema as T;
}

function withoutNulls(value: unknown, schema: unknown): unknown {
  if (!isSchema(schema)) return value;
  if (Array.isArray(value))
    return value.map((entry) => withoutNulls(entry, schema.items));
  if (!isSchema(value) || !isSchema(schema.properties)) return value;
  const properties = schema.properties;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([name, entry]) =>
          entry !== null ||
          !Object.hasOwn(properties, name) ||
          !refusesNull(properties[name]),
      )
      .map(([name, entry]) => [
        name,
        Object.hasOwn(properties, name)
          ? withoutNulls(entry, properties[name])
          : entry,
      ]),
  );
}

/**
 * Remove each null given for an argument whose handler schema refuses null, so
 * validation, `missingFields` and the stored output see it as absent. A null
 * the handler's schema may take is kept, and everything else is unchanged.
 */
export function dropNullAnswers(
  output: unknown,
  input: GenerativeProposalInput,
): unknown {
  if (!isSchema(output) || !Array.isArray(output.suggestions)) return output;
  return {
    ...output,
    suggestions: output.suggestions.map((suggestion: unknown) => {
      if (!isSchema(suggestion)) return suggestion;
      const entry = input.offered.find(
        ({ handler }) =>
          handler.id === suggestion.handlerId &&
          handler.version === suggestion.handlerVersion,
      );
      return entry
        ? {
            ...suggestion,
            args: withoutNulls(suggestion.args, entry.handler.argsSchema),
          }
        : suggestion;
    }),
  };
}
