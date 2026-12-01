// Hostile-input bounds for what a method hands back, and the types of a run.
// No dependency but the engine's errors: the sandbox and a runner use it. The method's code is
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

/**
 * A reply that is not a well-formed answer at all (not JSON, wrong shape, too
 * big). From an executor outside the process this is the executor's fault, not
 * the method's: it maps to `method_runner_unavailable`. Everything the METHOD
 * can cause stays a plain `SandboxError`, an app error: its own `{ok:false}`,
 * and a result or write that breaks the value bounds (too deep, too many
 * values, `__proto__`, non-finite), which an honest runner passes through
 * unchanged. A forged reply fails closed either way.
 */
export class MalformedReplyError extends SandboxError {
  constructor(message: string) {
    super(message);
    this.name = 'MalformedReplyError';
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

export interface MethodInput {
  record: Record<string, unknown> | null;
  params: Record<string, unknown>;
  data: Record<string, Record<string, unknown>[]>;
}
export interface Write {
  op: 'create' | 'update' | 'delete';
  model: string;
  id?: string;
  data?: Record<string, unknown>;
}
export interface MethodOutput {
  result: unknown;
  writes: Write[];
}

export interface SandboxLimits {
  timeoutMs: number;
  memoryBytes: number;
  stackBytes: number;
  maxWrites: number;
  /** Largest JSON the method may return, result and writes together. */
  maxOutputBytes: number;
  /** Largest JSON of data a method may be handed. */
  maxInputBytes: number;
}

export const SANDBOX_LIMITS: SandboxLimits = {
  timeoutMs: 500,
  memoryBytes: 64 * 1024 * 1024,
  // Small on purpose: past what the host's own stack can hold, V8 throws
  // out of WebAssembly and QuickJS cannot recover (see AGENTS.md).
  stackBytes: 128 * 1024,
  maxWrites: 1000,
  maxOutputBytes: 1024 * 1024,
  maxInputBytes: 8 * 1024 * 1024,
};

export const isPlain = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** Longest reply text an executor may hand back (2 MiB), whatever its caps. */
export const MAX_REPLY_TEXT = 2 * 1024 * 1024;

/**
 * Read an executor's reply to a run: JSON text, UNTRUSTED whoever produced it
 * (the in-process sandbox, or a runner that may be compromised). Exactly
 * `{"ok":true,"result":...,"writes":[...]}` or `{"ok":false,"error":"..."}`,
 * no other keys; the result and writes are bounded by
 * {@link assertBoundedJson}. A failed run, or a reply that breaks any rule, is
 * a `SandboxError` (error text capped and cleaned). The writes still go
 * through {@link validateWrites}; this only makes the text safe to hold and clone.
 */
export function parseMethodReply(
  text: string,
  opts: { forbidProto?: boolean; maxText?: number } = {},
): MethodOutput {
  if (
    typeof text !== 'string' ||
    text.length > Math.max(MAX_REPLY_TEXT, opts.maxText ?? 0)
  )
    throw new MalformedReplyError('method returned too much');
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new MalformedReplyError('method returned something that is not JSON');
  }
  if (!isPlain(v))
    throw new MalformedReplyError('method returned an unexpected shape');
  const keys = Object.keys(v).sort().join(',');
  if (v.ok === false && keys === 'error,ok')
    throw new SandboxError(
      safeSandboxText(typeof v.error === 'string' ? v.error : 'method failed'),
    );
  if (v.ok !== true || keys !== 'ok,result,writes' || !Array.isArray(v.writes))
    throw new MalformedReplyError('method returned an unexpected shape');
  assertBoundedJson([v.result ?? null], 'the result', opts);
  assertBoundedJson(v.writes, 'a write', opts);
  return { result: v.result ?? null, writes: v.writes as Write[] };
}
