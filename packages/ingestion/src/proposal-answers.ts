import type { GenerativeProposalInput } from './proposal-contracts.js';

type Schema = Record<string, unknown>;

/** Sent after the shared instructions, which otherwise ask for absent optional arguments to be left out. */
export const answerEveryArgumentInstructions =
  ' Every args key is required here: answer null for any argument the evidence does not state, but leave out one whose own schema already allows null. Answer null for a candidate reference unless an offered candidate is the very party or record the document names. Write the JSON compactly, with no line breaks or indentation.';

const isSchema = (value: unknown): value is Schema =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** The target of a reference within the handler's own schema; undefined for any other. */
function localTarget(reference: unknown, root: unknown): unknown {
  if (typeof reference !== 'string' || !/^#(?:\/|$)/.test(reference))
    return undefined;
  let target = root;
  for (const segment of reference.split('/').slice(1)) {
    let name: string;
    try {
      name = decodeURIComponent(segment);
    } catch {
      return undefined;
    }
    name = name.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!target || typeof target !== 'object' || !Object.hasOwn(target, name))
      return undefined;
    target = (target as Schema)[name];
  }
  return target;
}

/** Whether a schema embeds another resource, whose references have their own root. */
const embedsResource = (value: unknown): boolean =>
  !!value &&
  typeof value === 'object' &&
  Object.values(value).some(
    (entry) =>
      (isSchema(entry) && typeof entry.$id === 'string') ||
      embedsResource(entry),
  );

/** Where references resolve: nowhere, so undecided, when that is ambiguous. */
const referenceRoot = (schema: unknown) =>
  embedsResource(schema) ? undefined : schema;

/** Follow references that stand alone, so the described shape is seen. */
function resolved(schema: unknown, root: unknown): unknown {
  let current = schema;
  for (let hops = 0; hops < 16; hops++) {
    if (!isSchema(current) || !('$ref' in current)) return current;
    if (current.properties !== undefined || current.items !== undefined)
      return current;
    current = localTarget(current.$ref, root);
  }
  return undefined;
}

/**
 * Whether a handler's schema refuses null for certain. A schema this cannot
 * decide counts as "may take null", so a null the handler could mean is never
 * added or removed here.
 */
function refusesNull(schema: unknown, root: unknown, depth = 0): boolean {
  if (schema === false) return true;
  if (!isSchema(schema) || depth > 16) return false;
  const refuses = (entry: unknown) => refusesNull(entry, root, depth + 1);
  const { type } = schema;
  // Each keyword is a conjunct: one that refuses null is enough.
  return (
    (typeof type === 'string' && type !== 'null') ||
    (Array.isArray(type) && !type.includes('null')) ||
    (Array.isArray(schema.enum) && !schema.enum.includes(null)) ||
    ('const' in schema && schema.const !== null) ||
    (Array.isArray(schema.allOf) && schema.allOf.some(refuses)) ||
    [schema.anyOf, schema.oneOf].some(
      (branches) => Array.isArray(branches) && branches.every(refuses),
    ) ||
    ('$ref' in schema && refuses(localTarget(schema.$ref, root)))
  );
}

/**
 * Keywords that can fix which properties a value has, or relate them:
 * requiring every property beside one could leave no valid value.
 */
const SHAPE_KEYWORDS = ['allOf', 'anyOf', 'oneOf', 'const', 'enum'];
const fixesShape = (schema: unknown) =>
  isSchema(schema) && SHAPE_KEYWORDS.some((keyword) => keyword in schema);

/**
 * Require every property of `copy`, the provider's copy of `own`; one the
 * handler left optional may be answered null. Decisions read `own`, since the
 * copy has lost references and other constraints.
 */
function requireAnswers(copy: unknown, own: unknown, root: unknown): unknown {
  if (!isSchema(copy) || !isSchema(own) || fixesShape(own) || fixesShape(copy))
    return copy;
  if (copy.type === 'array' && isSchema(copy.items))
    return { ...copy, items: requireAnswers(copy.items, own.items, root) };
  if (
    copy.type !== 'object' ||
    !isSchema(copy.properties) ||
    !isSchema(own.properties)
  )
    return copy;
  const declared = own.properties;
  const required = new Set(
    Array.isArray(copy.required) ? (copy.required as string[]) : [],
  );
  const properties = Object.entries(copy.properties).map(([name, property]) => {
    const answer = requireAnswers(property, declared[name], root);
    if (required.has(name)) return [name, answer];
    if (!refusesNull(declared[name], root)) return [name, property];
    required.add(name);
    return [name, { anyOf: [answer, { type: 'null' }] }];
  });
  return {
    ...copy,
    properties: Object.fromEntries(properties),
    required: [...required],
  };
}

/** The handler's candidate references: validation takes an offered id or nothing, never null. */
const candidateFields = (
  handler: GenerativeProposalInput['offered'][number]['handler'],
) =>
  Object.entries(handler.references).flatMap(([field, reference]) =>
    reference.kind === 'candidate' ? [{ field, model: reference.model }] : [],
  );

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
    const own = handler.argsSchema as Schema;
    const copy = variant.args as Schema;
    const args = requireAnswers(copy, own, referenceRoot(own)) as Schema;
    // Unchanged: its shape is fixed or it declares no arguments.
    if (args === copy) continue;
    variant.args = args;
    const properties = args.properties as Schema;
    const required = new Set(args.required as string[]);
    for (const { field, model } of candidateFields(handler)) {
      if (!Object.hasOwn(properties, field)) continue;
      delete properties[field];
      required.add(field);
      properties[field] = candidates.some(
        (candidate) => candidate.model === model,
      )
        ? {
            anyOf: [{ type: 'null' }, (copy.properties as Schema)[field]],
          }
        : { type: 'null' };
    }
    args.required = [...required];
  }
  return schema as T;
}

function withoutNulls(value: unknown, schema: unknown, root: unknown): unknown {
  const shape = resolved(schema, root);
  if (!isSchema(shape)) return value;
  if (Array.isArray(value))
    return value.map((entry) => withoutNulls(entry, shape.items, root));
  if (!isSchema(value) || !isSchema(shape.properties)) return value;
  const properties = shape.properties;
  return Object.fromEntries(
    Object.entries(value).flatMap(([name, entry]) => {
      if (!Object.hasOwn(properties, name)) return [[name, entry]];
      if (entry === null && refusesNull(properties[name], root)) return [];
      return [[name, withoutNulls(entry, properties[name], root)]];
    }),
  );
}

/**
 * Remove each null given for a candidate reference, or for an argument whose
 * handler schema refuses null, so validation, `missingFields` and the stored
 * output see it as absent. A null the handler's schema may take is kept, and
 * everything else is unchanged.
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
      const handler = input.offered.find(
        (entry) =>
          entry.handler.id === suggestion.handlerId &&
          entry.handler.version === suggestion.handlerVersion,
      )?.handler;
      if (!handler) return suggestion;
      const args = withoutNulls(
        suggestion.args,
        handler.argsSchema,
        referenceRoot(handler.argsSchema),
      );
      if (isSchema(args))
        for (const { field } of candidateFields(handler))
          if (args[field] === null) delete args[field];
      return { ...suggestion, args };
    }),
  };
}
