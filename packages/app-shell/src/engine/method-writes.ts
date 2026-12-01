// What a method may change: the writes it proposes, checked against the app's
// definition before anything is applied. The bounds, limits, reply parsing and
// types it builds on are in method-bounds.ts (re-exported here).
import { coerceValue, type FieldDef } from './definition.ts';
import {
  isPlain,
  SANDBOX_LIMITS,
  SandboxError,
  type Write,
} from './method-bounds.ts';

export * from './method-bounds.ts';

/** Longest record id a write may name. */
const MAX_RECORD_ID_LENGTH = 200;

export interface WritableModel {
  /** Fields a write may set: visible fields, built-in ones included. */
  fields: Record<string, FieldDef>;
}

/**
 * Check the writes a method proposed before anything is applied: bounded in
 * number, known operations, known models, known fields, values of the right
 * type. Returns clean copies; throws on the first problem.
 */
export function validateWrites(
  writes: unknown,
  models: Record<string, WritableModel>,
  maxWrites = SANDBOX_LIMITS.maxWrites,
): Write[] {
  if (!Array.isArray(writes)) throw new SandboxError('writes must be a list');
  if (writes.length > maxWrites)
    throw new SandboxError(`too many writes (limit ${maxWrites})`);
  const out: Write[] = [];
  writes.forEach((w, i) => {
    const at = `write ${i + 1}`;
    if (!isPlain(w)) throw new SandboxError(`${at}: not an object`);
    for (const k of Object.keys(w))
      if (!['op', 'model', 'id', 'data'].includes(k))
        throw new SandboxError(`${at}: unknown key '${k}'`);
    if (w.op !== 'create' && w.op !== 'update' && w.op !== 'delete')
      throw new SandboxError(`${at}: unknown operation '${String(w.op)}'`);
    if (typeof w.model !== 'string' || !Object.hasOwn(models, w.model))
      throw new SandboxError(`${at}: no model '${String(w.model)}'`);
    const clean: Write = { op: w.op, model: w.model };
    if (w.op !== 'create') {
      if (typeof w.id !== 'string' || !w.id)
        throw new SandboxError(`${at}: ${w.op} needs a record id`);
      if (w.id.length > MAX_RECORD_ID_LENGTH)
        throw new SandboxError(`${at}: the record id is too long`);
      clean.id = w.id;
    }
    if (w.op === 'delete') {
      if (w.data !== undefined)
        throw new SandboxError(`${at}: delete takes no data`);
    } else {
      if (!isPlain(w.data)) throw new SandboxError(`${at}: ${w.op} needs data`);
      const fields = models[w.model].fields;
      const data: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(w.data)) {
        if (!Object.hasOwn(fields, k))
          throw new SandboxError(`${at}: ${w.model} has no field '${k}'`);
        const c = coerceValue(fields[k], v);
        if (!c.ok)
          throw new SandboxError(
            `${at}: ${w.model}.${k} ${c.error}${w.id ? ` (record ${String(w.id)})` : ''}`,
          );
        data[k] = v;
      }
      clean.data = data;
    }
    out.push(clean);
  });
  return out;
}
