// Hostile-input bounds for what a method hands back. The method's code is
// untrusted and runs in a sandbox; what it returns is parsed here, in the
// credential-holding process, and later cloned across a worker thread
// boundary. A structure nested a few thousand deep serializes in the thread
// but cannot be deserialized on the other side (a `messageerror`), so every
// reply is walked iteratively and refused before any clone, whatever
// produced it. The checks here never recurse.
import { EngineError } from './errors.ts';

/** A method failed or broke a limit. */
export class SandboxError extends EngineError {
  constructor(message: string) {
    super(message, 'refused');
    this.name = 'SandboxError';
  }
}

/** Deepest nesting a method's result, or one write, may have. */
export const MAX_REPLY_DEPTH = 64;
/** Most values (objects, arrays, scalars) one reply may hold in total. */
export const MAX_REPLY_NODES = 200_000;
/** Longest error text taken from a sandbox, in characters. */
export const MAX_ERROR_TEXT = 500;

/**
 * Walk `roots` without recursion: depth at most `MAX_REPLY_DEPTH` below each
 * root, at most `MAX_REPLY_NODES` values over all roots, every number finite
 * (`1e400` parses to `Infinity`), with `forbidProto`, no own key `__proto__` at any level
 * (refused, never stripped; the in-process sandbox keeps it as inert data, as
 * its tests pin, while a reply from outside the process must not carry it). Throws a `SandboxError` naming the problem.
 */
export function assertBoundedJson(
  roots: readonly unknown[],
  what: string,
  opts: { forbidProto?: boolean } = {},
) {
  let nodes = 0;
  for (const root of roots) {
    const todo: [unknown, number][] = [[root, 0]];
    while (todo.length) {
      const [v, depth] = todo.pop() as [unknown, number];
      if (++nodes > MAX_REPLY_NODES)
        throw new SandboxError(`${what} holds too many values`);
      if (typeof v === 'number') {
        if (!Number.isFinite(v))
          throw new SandboxError(`${what} holds a number that is not finite`);
        continue;
      }
      if (v === null || typeof v !== 'object') continue;
      if (depth >= MAX_REPLY_DEPTH)
        throw new SandboxError(`${what} is nested too deeply`);
      if (Array.isArray(v)) {
        for (const item of v) todo.push([item, depth + 1]);
        continue;
      }
      for (const k of Object.keys(v)) {
        if (opts.forbidProto && k === '__proto__')
          throw new SandboxError(`${what} holds a key that is not allowed`);
        todo.push([(v as Record<string, unknown>)[k], depth + 1]);
      }
    }
  }
}

/**
 * Text that came from the sandbox, made safe to show: control characters
 * become spaces and it is cut to `MAX_ERROR_TEXT` characters.
 */
export function safeSandboxText(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
  const clean = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ');
  return clean.length > MAX_ERROR_TEXT
    ? `${clean.slice(0, MAX_ERROR_TEXT)}...`
    : clean;
}
