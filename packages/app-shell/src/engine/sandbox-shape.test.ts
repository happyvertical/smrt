// The QuickJS-only guard that keeps a method body from closing its wrapper
// (so no V8 parse of user text is needed): the body must compile, compile-only,
// inside three different nestings. QuickJS builds `(function anonymous(...) {
// <body> })` and EVALUATES it, so a body such as `}); evil(); (function(){`
// would otherwise run `evil()` when the function is made.
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSContext,
  type QuickJSRuntime,
  RELEASE_SYNC,
} from 'quickjs-emscripten';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bodyShapeProblem, checkSyntax, runMethod } from './sandbox.ts';

let runtime: QuickJSRuntime;
let vm: QuickJSContext;
beforeAll(async () => {
  const m = await newQuickJSWASMModuleFromVariant(newVariant(RELEASE_SYNC, {}));
  runtime = m.newRuntime();
  runtime.setMemoryLimit(64 * 1024 * 1024);
  vm = runtime.newContext();
});
afterAll(() => {
  vm.dispose();
  runtime.dispose();
});

/** Make the function the way a run does, then say whether the body's own code ran. */
function ranAtCompile(code: string): boolean {
  vm.setProp(vm.global, 'PWN', vm.undefined);
  const h = vm.newString(code);
  vm.setProp(vm.global, '__code', h);
  h.dispose();
  const r = vm.evalCode(
    `new Function('record','params','data','app',"'use strict';\\n" + globalThis.__code)`,
  );
  if (r.error) r.error.dispose();
  else r.value.dispose();
  const p = vm.getProp(vm.global, 'PWN');
  const set = vm.typeof(p) !== 'undefined';
  p.dispose();
  return set;
}

describe('the body shape check', () => {
  const INJECTIONS = [
    '}); globalThis.PWN = 1; (function(){',
    '}), (globalThis.PWN = 1), (function(){',
    '}]; globalThis.PWN = 1; [function(){',
    '}}); globalThis.PWN = 1; ({k: function(){',
    '}); globalThis.PWN = 1; (function(){ /*',
    '}); globalThis.PWN = 1; /* */ (function(){',
    '}) // \n; globalThis.PWN = 1; (function(){',
    '}); globalThis.PWN = 1; `${function(){',
    '})\n;globalThis.PWN=1;\n(function(){',
    'return 1; }); globalThis.PWN = 1; (function(){ return 2;',
    '} } } ) globalThis.PWN = 1;',
    '}); globalThis.PWN = 1; (() => {',
    '}); globalThis.PWN = 1; (async function(){',
    '}); globalThis.PWN = 1; (class { m(){',
    '}); globalThis.PWN = 1; (function*(){',
  ];

  it('control: without the check, QuickJS runs a body that closes the wrapper', () => {
    expect(ranAtCompile(INJECTIONS[0])).toBe(true);
  });

  it('refuses every wrapper-closing body', async () => {
    for (const code of INJECTIONS) {
      expect(bodyShapeProblem(vm, code), code).not.toBeNull();
      expect(await checkSyntax(code), code).not.toBeNull();
      await expect(
        runMethod(code, { record: null, params: {}, data: {} }),
      ).rejects.toThrow(/does not parse/);
    }
  });

  it('the sandbox hands no user text to the Function constructor (no V8 parse)', async () => {
    const RealFunction = globalThis.Function;
    let hits = 0;
    globalThis.Function = new Proxy(RealFunction, {
      construct(target, args, nt) {
        if (String(args[args.length - 1] ?? '').includes('USER_MARKER')) hits++;
        return Reflect.construct(target, args, nt);
      },
    }) as FunctionConstructor;
    try {
      const code = "return 'USER_MARKER';";
      expect(await checkSyntax(code)).toBeNull();
      const out = await runMethod(code, { record: null, params: {}, data: {} });
      expect(out.result).toBe('USER_MARKER');
      expect(
        await checkSyntax('}); evil(); (function(){ USER_MARKER'),
      ).not.toBeNull();
    } finally {
      globalThis.Function = RealFunction;
    }
    expect(hits).toBe(0);
  });

  it('accepts ordinary bodies', async () => {
    for (const code of [
      'return 1;',
      'const a = [1, 2].map((x) => x * 2); return { a };',
      'for (const k of Object.keys(data)) { app.create(k, {}); } return null;',
      'return `${record ? 1 : 2} {} ()`;',
      'return /[}\\])]/.test("}");',
      "return '}); (function(){';",
      'return (function(){ return 1; })();',
      'try { return 1; } catch (e) { return 2; } // }) end',
      '/* }) */ return 3;',
    ])
      expect(bodyShapeProblem(vm, code), code).toBeNull();
  });

  it('a fuzzed body that passes the check never runs code when the function is made', () => {
    // Deterministic generator (mulberry32): bracket-heavy noise around the sentinel.
    let a = 0x5eed1234;
    const rnd = () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const TOKENS = [
      '}',
      ')',
      ']',
      '{',
      '(',
      '[',
      '});',
      '})',
      '}]',
      '}}',
      ') ;',
      '\n',
      ';',
      '/*',
      '*/',
      '//',
      '`',
      '${',
      "'",
      '"',
      '=>',
      'function(){',
      '(function(){',
      '[function(){',
      '({k:function(){',
      'return',
      'async',
      'class',
      ',',
      '.',
      '\\',
      'x',
      '0',
      ' ',
    ];
    const SENTINEL = 'globalThis.PWN = 1;';
    let accepted = 0;
    for (let i = 0; i < 40_000; i++) {
      const n = 3 + Math.floor(rnd() * 12);
      const parts: string[] = [];
      for (let j = 0; j < n; j++)
        parts.push(TOKENS[Math.floor(rnd() * TOKENS.length)]);
      parts.splice(Math.floor(rnd() * (parts.length + 1)), 0, SENTINEL);
      const code = parts.join(rnd() < 0.5 ? ' ' : '');
      if (bodyShapeProblem(vm, code) !== null) continue;
      accepted++;
      expect(ranAtCompile(code), code).toBe(false);
    }
    // The fuzz is not vacuous: some bodies pass (the sentinel inside a string, a comment, ...).
    expect(accepted).toBeGreaterThan(0);
  }, 120_000);
});
