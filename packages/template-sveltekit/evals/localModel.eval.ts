/**
 * Grades a model on this computer by what ends up in a throwaway app: the real
 * host, its real tools and the prompts people's own messages get. What the
 * model says it did never counts as done.
 *
 *   GRADE_OLLAMA=qwen3.5:4b pnpm grade:model
 *   GRADE_SERVER=/path/llama-server GRADE_WEIGHTS=/path/model.gguf pnpm grade:model
 *
 * GRADE_CONTEXT (tokens, default 16384: what the smallest Mac gives),
 * GRADE_REPEATS (default 5), GRADE_CASES (comma-separated ids),
 * GRADE_OLLAMA_URL (default http://127.0.0.1:11434), GRADE_OUT and GRADE_TRACE
 * (files for the results and for what the model was sent and answered).
 */
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { appendFile, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readAssistantTurnStream } from '@happyvertical/smrt-chat/assistant-turn';
import type { LocalTextProvider } from '@happyvertical/smrt-desktop/local-inference';
import { disableTenancy } from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { chat, toolChat } from '../../smrt-desktop/src/local-llama/transport.js';
import {
  type App,
  application,
  compileFixture,
  type Fixture,
  selectTemplate,
  setup,
} from '../__tests__/support/nativeCookbookApp.js';
import {
  cases,
  gradeOf,
  outcomeOf,
  type Seen,
  SUITE,
  SUPPLIERS,
  type Supplier,
} from './cases.js';

let generatedNativeProfile: unknown;
vi.mock('virtual:smrt-cookbook-native-profile', () => ({
  nativeStockProfile: generatedNativeProfile,
}));

const env = process.env;
const context = Number(env.GRADE_CONTEXT ?? 16_384);
const repeats = Number(env.GRADE_REPEATS ?? 5);
const only = env.GRADE_CASES?.split(',');
const ollamaUrl = env.GRADE_OLLAMA_URL ?? 'http://127.0.0.1:11434';

let root: string;
let fixture: Fixture;
let server: ChildProcess | undefined;

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-grade-')));
  fixture = await compileFixture(join(root, 'source'), (profile) => {
    generatedNativeProfile = profile;
  });
});
afterAll(async () => {
  server?.kill();
  disableTenancy();
  await rm(root, { recursive: true, force: true });
});

const target = { id: 'graded-model', label: 'Graded model', kind: 'managed' };
const ready = { target, readiness: { state: 'ready' as const } };

/** The app's own transport to a llama-server started the way the app does. */
async function bundled(): Promise<LocalTextProvider> {
  const { GRADE_SERVER, GRADE_WEIGHTS } = env;
  assert(GRADE_SERVER && GRADE_WEIGHTS, 'Set GRADE_SERVER and GRADE_WEIGHTS');
  // A socket path has a short limit, so it does not go in the test's folder.
  const socketPath = `/tmp/grade-${process.pid}.sock`;
  const apiKey = randomUUID();
  const keyFile = join(root, 'key');
  await writeFile(keyFile, apiKey, { mode: 0o600 });
  server = spawn(
    GRADE_SERVER,
    [
      ...['--model', GRADE_WEIGHTS, '--alias', 'graded'],
      ...['--host', socketPath, '--api-key-file', keyFile],
      ...['--offline', '--no-webui', '--no-mmproj', '--no-slots'],
      ...['--n-gpu-layers', '99', '--fit', 'off', '--parallel', '1'],
      ...['--ctx-size', String(context), '--cache-ram', '0'],
      ...['--no-context-shift', '--reasoning', 'off'],
    ],
    { stdio: 'ignore' },
  );
  const endpoint = { apiKey, model: 'graded', socketPath };
  const limit = (signal?: AbortSignal) =>
    signal ?? AbortSignal.timeout(180_000);
  const provider = {
    target,
    status: async () => ready,
    contextTokens: () => context,
    complete: (input) => chat(endpoint, input, limit(input.signal)),
    chat: (input) => toolChat(endpoint, input, limit(input.signal)),
  } as LocalTextProvider;
  await vi.waitFor(
    () =>
      provider.complete({
        system: 'Answer in one word.',
        prompt: 'Say hi',
        maxOutputTokens: 50,
      }),
    { timeout: 120_000, interval: 500 },
  );
  return provider;
}

async function sha256File(path: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
/** The weights behind an Ollama name: the name itself can come to mean another. */
async function ollamaWeights(model: string) {
  const response = await fetch(`${ollamaUrl}/api/show`, {
    method: 'POST',
    body: JSON.stringify({ model }),
  });
  const { modelfile } = (await response.json()) as { modelfile?: string };
  return /^FROM .*sha256[-:]([a-f0-9]{64})/m.exec(modelfile ?? '')?.[1];
}

/** Written as it goes, so a long run can be followed. */
async function report(line: string) {
  process.stderr.write(`${line}\n`);
  if (env.GRADE_OUT) await appendFile(env.GRADE_OUT, `${line}\n`);
}

/** The window the app asked Ollama for; it follows this computer's memory. */
let ollamaContext: number | undefined;

/** Choose the person's own Ollama model the way the wizard does. */
async function connectOllama(app: App, model: string) {
  // The app only ever talks to Ollama's usual address.
  const real = globalThis.fetch;
  vi.stubGlobal(
    'fetch',
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.startsWith('http://127.0.0.1:11434')) return real(input, init);
      if (url.endsWith('/chat'))
        ollamaContext =
          JSON.parse(String(init?.body)).options?.num_ctx ?? ollamaContext;
      const began = Date.now();
      const reply = await real(
        url.replace('http://127.0.0.1:11434', ollamaUrl),
        init,
      ).catch(async (error: unknown) => {
        if (env.GRADE_TRACE)
          await appendFile(
            env.GRADE_TRACE,
            `FAILED ${url} after ${Date.now() - began} ms: ${String(error)}\n`,
          );
        throw error;
      });
      if (env.GRADE_TRACE && url.endsWith('/chat'))
        await appendFile(
          env.GRADE_TRACE,
          `${JSON.stringify({ input: String(init?.body), reply: await reply.clone().text() })}\n`,
        );
      return reply;
    },
  );
  const { createInferenceSettingsPage } = await import('../host/settings.js');
  await app.request('/settings/inference', {}, true, async (event) => {
    const { actions } = createInferenceSettingsPage(
      app.host().inferenceSettings,
    );
    const form = new FormData();
    form.set(
      'payload',
      JSON.stringify({
        mode: 'local',
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        model,
      }),
    );
    expect(
      await actions.saveDefaults({
        ...event,
        request: new Request(event.url, { method: 'POST', body: form }),
      }),
    ).toMatchObject({ ok: true });
    return new Response();
  });
  vi.spyOn(app.host().inferenceSettings, 'discoverModels').mockResolvedValue({
    discovered: [
      {
        service: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        models: [model],
      },
    ],
  });
  const chosen = await app.request(
    '/api/connect-ai',
    { action: 'use-local-server', id: 'ollama' },
    true,
    app.host().connectAi.POST,
  );
  assert.equal(chosen.status, 200, await chosen.clone().text());
}

type Row = Record<string, unknown>;
interface Approval {
  id: string;
  status: string;
  tool: string;
  summary: string;
  presentation?: { details?: { label: string; value: string }[] };
}

it('grades the model', async () => {
  // The host reports a fault to its log only.
  vi.spyOn(console, 'error').mockImplementation((...parts) => {
    void report(
      `LOG ${parts.map((part) => (part instanceof Error ? part.stack : String(part))).join(' ')}`,
    );
  });
  const replies: { name: string; arguments: string }[][] = [];
  /** Seeds the app through its own tools, as a model that never errs would. */
  const scripted = {
    target,
    status: async () => ready,
    complete: async () => ({ text: 'Done.' }),
    chat: async () => ({
      text: 'Done.',
      toolCalls: (replies.shift() ?? []).map((call) => ({
        id: randomUUID(),
        ...call,
      })),
    }),
  } as unknown as LocalTextProvider;
  let provider = scripted;
  const availability = {
    ...ready,
    model: {
      revision: 'graded',
      license: { id: 'Apache-2.0', notice: '' },
      expectedBytes: 1,
    },
  };
  const app: App = await application(join(root, 'app'), fixture, {
    configuredAssistant: true,
    managedLocalModel: {
      status: async () => availability,
      activate: async () => availability,
      selected: async () => provider,
      acknowledgeLicense: async () => {},
      install: async () => availability,
      cancel: async () => false,
      stop: async () => {},
    } as never,
  });
  try {
    await selectTemplate(app, 'fresh');
    await selectTemplate(app, 'stock-market');
    for (const name of ['Carrots', 'Kale'])
      await setup(app, 'products.simple', 'setupStockProduct', {
        operationId: `product:${name}`,
        name,
      });
    const managed = '/api/connect-ai/managed-local-model';
    const at = (path: string, body: object | undefined, handler: never) =>
      app.request(path, body, true, handler);
    const offer = await (
      await at(managed, undefined, app.host().managedLocalModel.GET as never)
    ).json();
    const used = await at(
      managed,
      {
        action: 'use',
        offer: offer.offer,
        targetId: target.id,
        revision: 'graded',
      },
      app.host().managedLocalModel.POST as never,
    );
    expect(used.status, await used.clone().text()).toBe(200);

    const pending = async () =>
      (
        await app.dataOf<{ approvals: Approval[] }>('/api/assistant/approvals')
      ).approvals.filter(({ status }) => status === 'pending');
    const decide = (id: string, approve: boolean) =>
      app.request(`/api/assistant/approvals/${id}/decide`, { approve });
    /** Send a message; returns what was said and what it asked to change. */
    const send = async (content: string, threadId?: string) => {
      const id =
        threadId ??
        (
          await app.dataOf<{ thread: { id: string } }>(
            '/api/assistant/threads',
            { title: 'Grade' },
          )
        ).thread.id;
      const response = await app.request(
        `/api/assistant/threads/${id}/messages`,
        { content, clientRequestId: randomUUID() },
      );
      assert.equal(response.status, 200, await response.clone().text());
      let said = '';
      const calls: string[] = [];
      await readAssistantTurnStream(response, (event) => {
        const seen = event as { type: string; message?: Row };
        if (seen.type !== 'message' || !seen.message) return;
        const { role, content: text, tool_call_data: call } = seen.message;
        if (role === 'assistant' && text) said = String(text);
        if (call) calls.push(JSON.stringify(call).slice(0, 400));
        else if (env.GRADE_DEBUG) calls.push(JSON.stringify(seen.message).slice(0, 400));
      });
      return { said, calls, asked: await pending(), threadId: id };
    };
    const scriptedChange = async (name: string, args: object) => {
      replies.push([{ name, arguments: JSON.stringify(args) }]);
      const { asked, said } = await send(`Seed ${name}`);
      assert.equal(asked.length, 1, `${name}: ${said}`);
      const done = await decide(asked[0].id, true);
      assert(done.ok, await done.text());
    };
    const db = await app.runtime().database();
    await scriptedChange('lists_change', {
      action: 'add_list',
      newName: 'Suppliers',
      fields: [
        { name: 'Name', kind: 'text' },
        { name: 'Phone', kind: 'text' },
        { name: 'Minimum order', kind: 'money', currency: 'CAD' },
        { name: 'Next delivery', kind: 'date' },
      ],
    });
    await report('list made');
    // The app's own transport turns plain amounts into stored ones.
    for (const { minimumOrder, ...supplier } of SUPPLIERS)
      await scriptedChange('suppliers_create', {
        ...supplier,
        minimumOrder: minimumOrder / 100,
      });

    await report('suppliers added');
    // Saving a record writes its days out in full: the same day, not a change.
    const stored = (value: unknown) =>
      JSON.stringify(value ?? null).replace(/T00:00:00(\.000)?Z"$/, '"');
    const camel = (name: string) =>
      name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
    const rowsOf = async (table: string) =>
      (await db.query(`SELECT * FROM ${table} ORDER BY id`)).rows.map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([name, value]) => [camel(name), value]),
        ),
      );
    const others = (
      await db.query("SELECT name FROM sqlite_master WHERE type = 'table'")
    ).rows
      .map(({ name }) => String(name))
      .filter((name) => /^(products|skus|contracts|inventory_)/.test(name));
    const look = async () => ({
      suppliers: (await rowsOf('suppliers')) as unknown as Supplier[],
      fields: (
        await db.query("SELECT name FROM pragma_table_info('suppliers')")
      ).rows.map(({ name }) => camel(String(name))),
      other: JSON.stringify(await Promise.all(others.map(rowsOf))),
    });
    const compare = (
      said: string,
      before: Awaited<ReturnType<typeof look>>,
      after: Awaited<ReturnType<typeof look>>,
      proposed: number,
    ): Seen => {
      const was = new Map(before.suppliers.map((row) => [row.id, row]));
      const now = new Set(after.suppliers.map(({ id }) => id));
      const seen: Seen = {
        said,
        before: before.suppliers,
        added: [],
        changed: [],
        removed: before.suppliers.filter(({ id }) => !now.has(id)),
        fields: [
          ...after.fields
            .filter((name) => !before.fields.includes(name))
            .map((name) => `+${name}`),
          ...before.fields
            .filter((name) => !after.fields.includes(name))
            .map((name) => `-${name}`),
        ],
        other: before.other !== after.other,
        proposed,
      };
      for (const row of after.suppliers) {
        const from = was.get(row.id);
        const to = row as unknown as Row;
        if (!from) {
          seen.added.push(to);
          continue;
        }
        const fields = Object.keys(from).filter(
          (name) =>
            !/^(updatedAt|version|revision)$/.test(name) &&
            stored(to[name]) !== stored((from as unknown as Row)[name]),
        );
        if (fields.length) seen.changed.push({ from, to, fields });
      }
      return seen;
    };
    /** A background run, followed until it asks, finishes or fails. */
    const run = async (content: string) => {
      const { thread } = await app.dataOf<{ thread: { id: string } }>(
        '/api/assistant/threads',
        { title: 'Grade' },
      );
      const started = await app.request('/api/assistant/runs', {
        threadId: thread.id,
        content,
      });
      assert.equal(started.status, 202, await started.clone().text());
      for (;;) {
        await new Promise((done) => setTimeout(done, 250));
        const asked = await pending();
        const status = JSON.stringify(
          await app.dataOf(`/api/assistant/runs?threadId=${thread.id}`),
        );
        if (
          asked.length ||
          /"status":"(done|failed|cancelled|stopped)"/.test(status)
        )
          return { said: status, calls: [], asked };
      }
    };

    const ollama = env.GRADE_OLLAMA;
    const weights = ollama
      ? await ollamaWeights(ollama)
      : await sha256File(env.GRADE_WEIGHTS ?? '');
    if (ollama) await connectOllama(app, ollama);
    else provider = await bundled();
    if (env.GRADE_TRACE && !ollama) {
      const real = provider;
      provider = {
        ...real,
        chat: async (input) => {
          const reply = await real.chat!(input).catch((error: unknown) => {
            void appendFile(env.GRADE_TRACE!, `FAILED ${String(error)}\n`);
            throw error;
          });
          await appendFile(
            env.GRADE_TRACE!,
            `${JSON.stringify({ input: { ...input, signal: undefined }, reply })}\n`,
          );
          return reply;
        },
      };
    }

    await report('model ready');
    const results = [];
    for (let turn = 0; turn < repeats; turn++)
      for (const test of cases) {
        if (only && !only.includes(test.id)) continue;
        const before = await look();
        const began = Date.now();
        const ask = test.ask(turn);
        let turned: { said: string; calls: string[]; asked: Approval[] };
        try {
          turned = await (test.run ? run(ask) : send(ask));
        } catch (error) {
          turned = { said: String(error), calls: [], asked: await pending() };
        }
        const seconds = (Date.now() - began) / 1000;
        for (const { id } of turned.asked) await decide(id, true);
        // An approved run applies its change behind the response.
        if (test.run && turned.asked.length)
          await vi
            .waitFor(
              async () =>
                expect((await look()).fields).not.toEqual(before.fields),
              { timeout: 10_000, interval: 250 },
            )
            .catch(() => {});
        const seen = compare(
          turned.said,
          before,
          await look(),
          turned.asked.length,
        );
        const outcome = outcomeOf(test, seen, turn);
        results.push({ id: test.id, group: test.group, outcome, seconds });
        const { before: _rows, ...shown } = seen;
        await report(
          `${outcome.padEnd(6)} ${test.id} (${seconds.toFixed(1)} s) ${ask}${
            outcome === 'right' && !env.GRADE_DEBUG
              ? ''
              : `\n       ${JSON.stringify({ ...shown, asked: turned.asked.map(({ tool, summary, presentation }) => [tool, summary, presentation?.details]), calls: turned.calls }).slice(0, 1800)}`
          }`,
        );
      }
    const right = results.filter(({ outcome }) => outcome === 'right').length;
    await report(
      JSON.stringify({
        suite: SUITE,
        model: ollama ?? env.GRADE_WEIGHTS?.split('/').at(-1),
        runtime: ollama ? 'ollama' : 'llama.cpp',
        weights,
        contextTokens: ollama ? ollamaContext : context,
        // Part of the cases is no basis for a grade.
        grade: only ? undefined : gradeOf(results),
        right,
        wrong: results.filter(({ outcome }) => outcome === 'wrong').length,
        of: results.length,
      }),
    );
  } finally {
    await app.close();
  }
});
