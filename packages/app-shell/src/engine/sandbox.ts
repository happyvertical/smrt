// Code methods run in QuickJS (WebAssembly): no filesystem, network, timers or
// Node APIs. A method is a pure function over a copy of the data. It returns
// { result, writes } and the engine decides whether to apply the writes.
//
// Everything crossing the boundary is JSON text: the input goes in as one
// string parsed inside the VM, the output comes out as one string parsed
// here. No host object, function or handle is ever visible to method code.
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSContext,
  type QuickJSWASMModule,
  RELEASE_SYNC,
  shouldInterruptAfterDeadline,
} from 'quickjs-emscripten';
import {
  type MethodInput,
  type MethodOutput,
  parseMethodReply,
  SANDBOX_LIMITS,
  SandboxError,
  type SandboxLimits,
  safeSandboxText,
} from './method-bounds.ts';

// The pure half (types, limits, reply parsing) is in method-bounds.ts, which
// depends on nothing but the engine's errors; re-exported so this module's
// entry stays what it was. Write validation (which needs the app definition)
// is in method-writes.ts.
export {
  type MethodInput,
  type MethodOutput,
  SANDBOX_LIMITS,
  SandboxError,
  type SandboxLimits,
};

/**
 * The WebAssembly heap every method runs in, capped at 128 MB (64 KiB pages).
 *
 * `setMemoryLimit` does not bound large single allocations here: a loop of
 * `'x'.repeat(1e6)` ran to the 2 GB WebAssembly maximum (2,141 allocations,
 * 3.3 s locally, 17 s or more on a CI runner) whatever limit was set, and the
 * interrupt handler is polled only every ~10,000 operations, so the deadline
 * did not fire in that loop either. A hard cap on the heap itself stops every
 * allocation pattern in a fraction of a second; the runtime limit still
 * covers many small allocations.
 */
export const SANDBOX_HEAP_PAGES = { initial: 256, maximum: 2048 } as const;

let qjs: Promise<QuickJSWASMModule> | undefined;
const quickjs = () => {
  qjs ??= newQuickJSWASMModuleFromVariant(
    newVariant(RELEASE_SYNC, {
      wasmMemory: new WebAssembly.Memory({ ...SANDBOX_HEAP_PAGES }),
    }),
  );
  return qjs;
};
/**
 * The host (not the method) threw while the VM was running, e.g. V8 ran out of
 * stack inside WebAssembly. That module instance is no longer trustworthy:
 * drop it so the next method gets a fresh one.
 */
const poison = () => {
  qjs = undefined;
};

/** Disposing after a host-level failure can abort; that is the same poison. */
function disposeAll(vm: { dispose(): void }, runtime: { dispose(): void }) {
  try {
    vm.dispose();
    runtime.dispose();
  } catch {
    poison();
  }
}

const describeThrown = (e: unknown): string =>
  safeSandboxText(
    typeof e === 'object' && e
      ? `${String((e as { name?: string }).name ?? 'Error')}: ${String((e as { message?: string }).message ?? '')}`
      : String(e),
  );

/**
 * How the body is compiled at run time (QuickJS builds
 * `(function anonymous(record,params,data,app\n) {\n<body>\n})` and EVALUATES
 * it, so a body that closes the wrapper runs code at compile time).
 */
const COMPILE = `new Function('record', 'params', 'data', 'app', "'use strict';\\n" + globalThis.__code)`;

const PARAMS = 'record,params,data,app';
/**
 * Three different nestings around one function. The body is only a function
 * body when it compiles inside every one: closing the function early needs the
 * next token to be `)` in the first, `]` in the second and `}` in the third,
 * and one body cannot supply all three.
 */
const NESTINGS: ((body: string) => string)[] = [
  (b) => `(function anonymous(${PARAMS}\n) {\n'use strict';\n${b}\n})`,
  (b) => `[function anonymous(${PARAMS}\n) {\n'use strict';\n${b}\n}]`,
  (b) => `({k: function anonymous(${PARAMS}\n) {\n'use strict';\n${b}\n}})`,
];

/**
 * Compile-only (never evaluated): does `code` compile as a function body and
 * nothing more, in this VM? Returns the problem, or null. This is the check
 * that keeps a body from closing its wrapper, and it needs no parser outside
 * the sandbox.
 */
export function bodyShapeProblem(
  vm: QuickJSContext,
  code: string,
): string | null {
  for (let i = 0; i < NESTINGS.length; i++) {
    const r = vm.evalCode(NESTINGS[i](code), 'check.js', { compileOnly: true });
    if (r.error) {
      const e = vm.dump(r.error);
      r.error.dispose();
      return i === 0
        ? describeThrown(e)
        : 'SyntaxError: the code does not stay inside its function';
    }
    r.value.dispose();
  }
  return null;
}

const newVm = (lim: SandboxLimits, deadline: number) => {
  return quickjs().then((m) => {
    const runtime = m.newRuntime();
    runtime.setMemoryLimit(lim.memoryBytes);
    runtime.setMaxStackSize(lim.stackBytes);
    runtime.setInterruptHandler(shouldInterruptAfterDeadline(deadline));
    return { runtime, vm: runtime.newContext() };
  });
};

/** Compile-check only: does the method body parse? Returns the problem, or null. */
export async function checkSyntax(code: string): Promise<string | null> {
  const { runtime, vm } = await newVm(
    SANDBOX_LIMITS,
    Date.now() + SANDBOX_LIMITS.timeoutMs,
  );
  try {
    return bodyShapeProblem(vm, code);
  } finally {
    disposeAll(vm, runtime);
  }
}

/**
 * Run `code` over `inputJson` (the JSON of `{record, params, data}`) and
 * return the VM's output text, `{"result":...,"writes":[...]}`. The text is
 * the sandbox's own claim, bounded by size only: read it with
 * `parseMethodReply` (after wrapping it as an ok reply, see `runMethod`).
 */
export async function runMethodText(
  code: string,
  inputJson: string,
  limits: Partial<SandboxLimits> = {},
): Promise<string> {
  const lim = { ...SANDBOX_LIMITS, ...limits };
  if (inputJson.length > lim.maxInputBytes)
    throw new SandboxError('there is too much data for a method to read');
  const deadline = Date.now() + lim.timeoutMs;
  const { runtime, vm } = await newVm(lim, deadline);
  try {
    // The shape check first, compile-only: a body that closes its wrapper is
    // refused before anything of it can run.
    const shape = bodyShapeProblem(vm, code);
    if (shape) throw new SandboxError(`method does not parse: ${shape}`);
    for (const [k, v] of [
      ['__input', inputJson],
      ['__code', code],
    ]) {
      const h = vm.newString(v);
      vm.setProp(vm.global, k, h);
      h.dispose();
    }
    const src = `'use strict'; (function () {
      const parse = JSON.parse;
      const stringify = JSON.stringify;
      const raw = globalThis.__input;
      const body = globalThis.__code;
      delete globalThis.__input;
      delete globalThis.__code;
      const input = parse(raw);
      const writes = [];
      // Iterative, so a hostile structure cannot overflow the stack here.
      const tooDeep = (root) => {
        const todo = [[root, 0]];
        let seen = 0;
        while (todo.length) {
          const [v, d] = todo.pop();
          if (v === null || typeof v !== 'object') continue;
          if (d > 64 || ++seen > 200000) return true;
          for (const k of Object.keys(v)) todo.push([v[k], d + 1]);
        }
        return false;
      };
      const push = (w) => {
        if (writes.length >= ${lim.maxWrites}) throw new Error('a method may propose at most ${lim.maxWrites} writes');
        if (tooDeep(w)) throw new Error('a write is nested too deeply');
        writes.push(parse(stringify(w)));
      };
      const app = Object.freeze({
        create: (model, data) => { push({ op: 'create', model, data }); },
        update: (model, id, data) => { push({ op: 'update', model, id, data }); },
        delete: (model, id) => { push({ op: 'delete', model, id }); },
      });
      const run = new Function('record', 'params', 'data', 'app', "'use strict';\\n" + body);
      const result = run(input.record, input.params, input.data, app);
      if (result && typeof result.then === 'function')
        throw new Error('a method must return a value, not a promise');
      if (tooDeep(result)) throw new Error('the result is nested too deeply');
      // A result JSON cannot hold (a function, a symbol, a toJSON that returns
      // nothing) is null, as it always was; the key must never go missing.
      const rs = stringify(result === undefined ? null : result);
      const out = '{"result":' + (rs === undefined ? 'null' : rs) + ',"writes":' + stringify(writes) + '}';
      if (typeof out !== 'string' || out.length > ${lim.maxOutputBytes})
        throw new Error('the method returned too much');
      return out;
    })()`;
    const r = vm.evalCode(src, 'method.js');
    if (r.error) {
      const e = vm.dump(r.error);
      r.error.dispose();
      const timedOut = Date.now() >= deadline;
      throw new SandboxError(
        timedOut
          ? `method ran too long (limit ${lim.timeoutMs} ms)`
          : `method failed: ${describeThrown(e)}`,
      );
    }
    const text = vm.getString(r.value);
    r.value.dispose();
    return text;
  } catch (e) {
    if (e instanceof SandboxError) throw e;
    poison();
    throw new SandboxError(
      `method crashed the sandbox: ${safeSandboxText((e as Error).message)}`,
    );
  } finally {
    disposeAll(vm, runtime);
  }
}

/** The text of an ok reply (`parseMethodReply`'s grammar) from the VM's output text. */
export const okReply = (vmText: string): string =>
  vmText.startsWith('{') ? `{"ok":true,${vmText.slice(1)}` : vmText;

export async function runMethod(
  code: string,
  input: MethodInput,
  limits: Partial<SandboxLimits> = {},
): Promise<MethodOutput> {
  const text = await runMethodText(code, JSON.stringify(input), limits);
  // The caller's own output cap rules; the fixed reply ceiling only bounds
  // an executor whose caps are not known here.
  return parseMethodReply(okReply(text), {
    maxText: (limits.maxOutputBytes ?? SANDBOX_LIMITS.maxOutputBytes) + 64,
  });
}
