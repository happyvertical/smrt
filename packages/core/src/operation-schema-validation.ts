type JsonSchema = Record<string, unknown>;

const typeOf = (value: unknown): string =>
  value === null
    ? 'null'
    : Array.isArray(value)
      ? 'array'
      : Number.isInteger(value)
        ? 'integer'
        : typeof value;

function typeMatches(wanted: string, value: unknown): boolean {
  const actual = typeOf(value);
  return actual === wanted || (wanted === 'number' && actual === 'integer');
}

/**
 * Check a value against a command schema (the subset the commands use). One
 * validator for runtime and exported schemas, so they cannot drift. Returns
 * the first problem as `{ path, message }`, or null.
 */
export function checkSchema(
  schema: JsonSchema,
  value: unknown,
  path = 'input',
): { path: string; message: string } | null {
  const bad = (message: string) => ({ path, message: `${path} ${message}` });
  const type = schema.type as string | string[] | undefined;
  if (type) {
    const wanted = Array.isArray(type) ? type : [type];
    if (!wanted.some((t) => typeMatches(t, value))) {
      return bad(`must be ${wanted.join(' or ')}`);
    }
  }
  const choices = schema.enum as unknown[] | undefined;
  if (choices && !choices.includes(value)) {
    return bad(
      choices.length > 12
        ? 'is not a known value'
        : `must be one of ${choices.map((c) => JSON.stringify(c)).join(', ')}`,
    );
  }
  if (typeof value === 'string') {
    const { minLength, maxLength, pattern } = schema as {
      minLength?: number;
      maxLength?: number;
      pattern?: string;
    };
    if (minLength !== undefined && value.length < minLength) {
      return bad('must not be empty');
    }
    if (maxLength !== undefined && value.length > maxLength) {
      return bad(`must be at most ${maxLength} characters`);
    }
    if (pattern && !new RegExp(pattern).test(value)) {
      return bad('has the wrong format');
    }
  }
  if (typeof value === 'number') {
    const { minimum, maximum } = schema as {
      minimum?: number;
      maximum?: number;
    };
    if (!Number.isFinite(value)) return bad('must be a finite number');
    if (minimum !== undefined && value < minimum) {
      return bad(`must be at least ${minimum}`);
    }
    if (maximum !== undefined && value > maximum) {
      return bad(`must be at most ${maximum}`);
    }
  }
  if (Array.isArray(value)) {
    const { minItems, maxItems, items } = schema as {
      minItems?: number;
      maxItems?: number;
      items?: JsonSchema;
    };
    if (minItems !== undefined && value.length < minItems) {
      return bad(`needs at least ${minItems} item${minItems === 1 ? '' : 's'}`);
    }
    if (maxItems !== undefined && value.length > maxItems) {
      return bad(`takes at most ${maxItems} items`);
    }
    if (items) {
      for (const [index, item] of value.entries()) {
        const problem = checkSchema(items, item, `${path}[${index}]`);
        if (problem) return problem;
      }
    }
  }
  if (typeOf(value) === 'object') {
    const object = value as Record<string, unknown>;
    const { properties, required, additionalProperties } = schema as {
      properties?: Record<string, JsonSchema>;
      required?: string[];
      additionalProperties?: boolean;
    };
    for (const key of required ?? []) {
      if (object[key] === undefined) {
        return {
          path: `${path}.${key}`,
          message: `${path}.${key} is required`,
        };
      }
    }
    for (const [key, entry] of Object.entries(object)) {
      const child = properties?.[key];
      if (!child) {
        if (additionalProperties === false) {
          return {
            path: `${path}.${key}`,
            message: `${path}.${key} is not an option of this command`,
          };
        }
        continue;
      }
      if (entry === undefined) continue;
      const problem = checkSchema(child, entry, `${path}.${key}`);
      if (problem) return problem;
    }
  }
  return null;
}
