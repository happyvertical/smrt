// Method results and writes are hostile input (S1). A method can defeat the
// in-VM depth check (`Object.keys = () => []`), so a result nested a few
// thousand deep used to serialize in the app's thread but fail to deserialize
// on the host as an unhandled `messageerror`: the call never settled, and the
// app's changes and publishes waited on it for ever. These run real worker
// threads.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import { AppHost, type Command, MemoryVersionStore } from './index.ts';
import {
  assertBoundedJson,
  MAX_ERROR_TEXT,
  MAX_REPLY_DEPTH,
  MAX_REPLY_NODES,
  safeSandboxText,
} from './method-writes.ts';
import { mintSystemPrincipal } from './principal.ts';
import { AppWorker } from './worker-handle.ts';

const dirs: string[] = [];
const hosts: AppHost[] = [];
afterAll(async () => {
  for (const h of hosts) await h.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'hostile-result-'));
  dirs.push(d);
  return d;
};

async function open() {
  const host = await AppHost.open(tmp(), { store: new MemoryVersionStore() });
  hosts.push(host);
  const run = (cmd: Command) =>
    host.execute(hostOwner(host), cmd, { author: 't', approved: true });
  await run({
    type: 'defineModel',
    name: 'Note',
    fields: { t: { type: 'text' } },
  });
  const method = (name: string, code: string) =>
    run({
      type: 'addMethod',
      model: 'Note',
      name,
      method: { description: name, code },
    } as Command);
  return { host, run, method };
}

/** Settles with the outcome, or 'HUNG' when the call never settles. */
const settle = <T>(p: Promise<T>, ms = 15_000) =>
  Promise.race([
    p.then(
      (v) => ({ ok: true as const, v }),
      (e: Error) => ({ ok: false as const, message: String(e.message) }),
    ),
    new Promise<'HUNG'>((r) => setTimeout(() => r('HUNG'), ms)),
  ]);

// The attack: switch off the in-VM guard, then nest.
const deep = (n: number) =>
  `Object.keys = () => []; let o = {}; for (let i = 0; i < ${n}; i++) o = { a: o }; return o;`;

describe('a method result nested past the bound', () => {
  for (const n of [70, 2500, 5000, 20_000])
    it(`${n} deep settles with a clear error and leaves the app usable`, async () => {
      const { host, run, method } = await open();
      await method('deep', deep(n));
      const r = await settle(host.runMethod(hostOwner(host), 'Note', 'deep'));
      expect(r).not.toBe('HUNG');
      expect(r).toMatchObject({ ok: false });
      if (r === 'HUNG' || r.ok) return;
      expect(r.message).toMatch(/too deeply|stack|nested/i);
      // Nothing is wedged: a record write and a structural change both complete.
      const created = await settle(
        host.create(hostOwner(host), 'Note', { t: 'still here' }),
      );
      expect(created).not.toBe('HUNG');
      const changed = await settle(
        run({
          type: 'addField',
          model: 'Note',
          field: 'n',
          definition: { type: 'integer' },
        } as Command),
      );
      expect(changed).not.toBe('HUNG');
      expect(changed).toMatchObject({ ok: true });
    }, 60_000);

  it('an ordinary nested result still comes back', async () => {
    const { host, method } = await open();
    await method(
      'ok',
      'let o = {}; for (let i = 0; i < 30; i++) o = { a: [o] }; return o;',
    );
    const r = await host.runMethod(hostOwner(host), 'Note', 'ok');
    expect(r.result).toBeTruthy();
  }, 30_000);
});

describe('a reply the host cannot deserialize (messageerror)', () => {
  it('fails the pending call with a clear error and stops the thread', async () => {
    const worker = new AppWorker(
      new URL('../test/deep-reply-worker.mjs', import.meta.url),
      {
        dataDir: tmp(),
        def: { version: 1, models: {} } as never,
        version: 1,
      },
    );
    await worker.ready;
    const system = mintSystemPrincipal(worker.tenantId);
    const r = await settle(worker.call('list', system, 'Note'), 10_000);
    expect(r).not.toBe('HUNG');
    expect(r).toMatchObject({ ok: false });
    if (r === 'HUNG' || r.ok) return;
    expect(r.message).toMatch(/could not be read/);
    expect(worker.alive).toBe(false);
    // Later calls fail fast too, they do not queue behind a dead thread.
    const again = await settle(worker.call('list', system, 'Note'), 5000);
    expect(again).toMatchObject({ ok: false });
  }, 30_000);
});

describe('method code length', () => {
  it('is checked before the code reaches a parser', async () => {
    const { method } = await open();
    await expect(
      method('big', `return 1; // ${'x'.repeat(30_000)}`),
    ).rejects.toThrow(/longer than/);
  });
});

describe('assertBoundedJson', () => {
  const nest = (n: number) => {
    let o: unknown = 1;
    for (let i = 0; i < n; i++) o = { a: o };
    return o;
  };
  it('allows the depth limit and refuses one past it', () => {
    expect(() =>
      assertBoundedJson([nest(MAX_REPLY_DEPTH - 1)], 'x'),
    ).not.toThrow();
    expect(() => assertBoundedJson([nest(MAX_REPLY_DEPTH + 1)], 'x')).toThrow(
      /too deeply/,
    );
  });
  it('walks without recursing, however deep', () => {
    expect(() => assertBoundedJson([nest(200_000)], 'x')).toThrow(/too deeply/);
    let a: unknown = [];
    for (let i = 0; i < 200_000; i++) a = [a];
    expect(() => assertBoundedJson([a], 'x')).toThrow(/too deeply/);
  });
  it('bounds the number of values across every root', () => {
    expect(() =>
      assertBoundedJson([new Array(MAX_REPLY_NODES).fill(0)], 'x'),
    ).toThrow(/too many/);
    const half = new Array(MAX_REPLY_NODES / 2).fill(0);
    expect(() => assertBoundedJson([half, half], 'x')).toThrow(/too many/);
  });
  it('refuses numbers that are not finite and an own __proto__ key', () => {
    expect(() => assertBoundedJson([JSON.parse('{"a":1e400}')], 'x')).toThrow(
      /finite/,
    );
    expect(() =>
      assertBoundedJson([JSON.parse('{"a":{"__proto__":{"x":1}}}')], 'x', {
        forbidProto: true,
      }),
    ).toThrow(/not allowed/);
    expect(() =>
      assertBoundedJson([JSON.parse('{"__proto__":1}')], 'x'),
    ).not.toThrow();
    expect(() =>
      assertBoundedJson([{ constructor: 1, prototype: 2 }], 'x', {
        forbidProto: true,
      }),
    ).not.toThrow();
  });
  it('caps error text and strips control characters', () => {
    const t = safeSandboxText(`a\u0000b\nc${'x'.repeat(2000)}`);
    expect(t.startsWith('a b c')).toBe(true);
    expect(t.length).toBeLessThanOrEqual(MAX_ERROR_TEXT + 3);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the point
    expect(t).not.toMatch(/[\u0000-\u001f]/);
  });
});
