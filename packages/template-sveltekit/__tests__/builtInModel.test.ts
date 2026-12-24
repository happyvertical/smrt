import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LocalTextProvider } from '@happyvertical/smrt-desktop/local-inference';
import { createAppleFoundationModelsProvider } from '@happyvertical/smrt-inference/local-apple';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../chat/src/i18n/catalog.js';
import { BUILT_IN_MODEL, BUILT_IN_NO_CHANGES, builtInFailure, builtInTooLong, createBuiltInModel } from '../host/built-in-model.js';

const { id, revision } = BUILT_IN_MODEL;
const provider = (status: LocalTextProvider['status']): LocalTextProvider => ({
  target: { id, label: 'Fixture', kind: 'system' },
  status,
  complete: vi.fn(),
});
const readiness = async (model: ReturnType<typeof createBuiltInModel>) =>
  (await model.control.status()).readiness;

describe('the readiness of the AI built into this Mac', () => {
  it('stops waiting for a hung helper, runs one check at a time and recovers', async () => {
    let answer: (value: never) => void = () => {};
    const status = vi.fn(
      () =>
        new Promise<never>((resolve) => {
          answer = resolve;
        }),
    );
    const model = createBuiltInModel(provider(status), 20);
    // A page load is answered at once, before the helper is.
    expect(model.glance(id, revision)).not.toBeNull();
    expect(await readiness(model)).toMatchObject({ state: 'unavailable' });
    expect(await model.selected(id, revision)).toBeNull();
    expect(model.glance(id, revision)).toBeNull();
    expect(status).toHaveBeenCalledOnce();
    answer({ readiness: { state: 'ready' } } as never);
    await vi.waitFor(() =>
      expect(model.glance(id, revision)).not.toBeNull(),
    );
  });

  it('answers only for its own id and revision, and installs nothing', async () => {
    const model = createBuiltInModel(
      provider(async () => ({
        target: { id, label: 'Fixture', kind: 'system' },
        readiness: { state: 'ready' },
      })),
    );
    expect(await model.selected(id, revision)).not.toBeNull();
    expect(await model.selected(id, 'older')).toBeNull();
    expect(await model.selected('other', revision)).toBeNull();
    expect(model.glance(id, 'older')).toBeNull();
    await expect(model.control.install(id, revision, 'macOS')).rejects.toThrow();
  });
});

describe('the desktop helper behind it', () => {
  let directory: string | undefined;
  afterEach(async () => {
    vi.unstubAllEnvs();
    if (directory) await rm(directory, { recursive: true });
    directory = undefined;
  });

  it('is not available without the desktop app’s helper', async () => {
    vi.stubEnv('SMRT_DESKTOP_APPLE_BRIDGE', undefined);
    const model = createBuiltInModel(createAppleFoundationModelsProvider());
    expect(await readiness(model)).toMatchObject({ state: 'unavailable' });
  });

  // The provider starts its helper only on an Apple silicon Mac with macOS 26.
  it.skipIf(process.platform !== 'darwin' || process.arch !== 'arm64').each([
    ['missing', undefined, 'runtime-unavailable'],
    ['crashing', 'exit 9', 'runtime-unavailable'],
    ['hung', 'exec /bin/sleep 60', 'runtime-unavailable'],
    [
      'turned off',
      `printf '{"code":"apple-intelligence-disabled"}'`,
      'apple-intelligence-disabled',
    ],
  ])('reads a %s helper', async (_, body, reason) => {
    directory = await mkdtemp(join(tmpdir(), 'built-in-model-'));
    const helper = join(directory, 'helper');
    if (body)
      await writeFile(helper, `#!/bin/sh\n${body}\n`, { mode: 0o700 });
    vi.stubEnv('SMRT_DESKTOP_APPLE_BRIDGE', helper);
    const model = createBuiltInModel(
      createAppleFoundationModelsProvider(),
      1_000,
    );
    expect(await readiness(model)).toEqual({ state: 'unavailable', reason });
  });
});

it('says only sentences chat can translate', async () => {
  const state = async (reason: 'apple-intelligence-disabled' | 'model-not-ready' | 'runtime-unavailable') =>
    createBuiltInModel(
      provider(async () => ({
        target: { id, label: 'Fixture', kind: 'system' },
        readiness: { state: 'unavailable', reason },
      })),
    ).unavailable();
  const said = [
    await state('apple-intelligence-disabled'),
    await state('model-not-ready'),
    await state('runtime-unavailable'),
    builtInTooLong('message'),
    builtInTooLong('conversation'),
    builtInFailure({ code: 'os-refusal' }),
    builtInFailure({ code: 'timeout' }),
  ].map((error) => error?.message);
  said.push(BUILT_IN_NO_CHANGES);
  const known = messageCatalog.messages
    .filter(({ key, locale }) => locale === 'en' && key.startsWith('chat.route_feedback.built_in_ai_'))
    .map(({ template }) => template);
  expect(said.sort()).toEqual(known.sort());
});

/**
 * App-shell's rule for a downloaded model (`invariants.test.ts`: no MCP tool,
 * `/mcp` route or assistant tool reaches it), for this host's two on-device
 * routes. Files are found by scanning, so a new importer cannot slip by.
 */
it('no MCP, plugin or assistant tool file reaches the on-device model controls', async () => {
  const root = new URL('../', import.meta.url);
  const code = (text: string) =>
    text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const names =
    /\bbuiltInModel\b|\bmanagedLocalModel\b|built-in-model|managed-local-model|local-apple/;
  const found: string[] = [];
  for (const directory of ['host', 'cookbook-template/src']) {
    const base = new URL(`${directory}/`, root);
    for (const file of await readdir(base, { recursive: true }))
      if (
        /\.(?:ts|svelte)$/.test(file) &&
        names.test(code(await readFile(new URL(file, base), 'utf8')))
      )
        found.push(`${directory}/${file}`);
  }
  expect(found.sort()).toEqual([
    'cookbook-template/src/routes/api/connect-ai/built-in-model/+server.ts',
    'cookbook-template/src/routes/api/connect-ai/managed-local-model/+server.ts',
    'cookbook-template/src/routes/onboarding/+page.svelte',
    'cookbook-template/src/routes/settings/+page.svelte',
    'host/built-in-model.ts',
    'host/server.ts',
  ]);
  // In the host, only the owner-bound mount writes an on-device choice.
  const server = code(await readFile(new URL('host/server.ts', root), 'utf8'));
  expect(
    server.match(/state\.select\([^)]*\{\s*id,\s*revision\s*\}/g),
  ).toHaveLength(1);
  const mount = server.slice(
    server.indexOf('const onDeviceModelRoutes'),
    server.indexOf('const builtInModel = mountManagedLocalModelRoutes'),
  );
  expect(mount).toMatch(/state\.select\([^)]*\{\s*id,\s*revision\s*\}/);
  expect(server).not.toMatch(/builtInModel\.POST|managedLocalModel\.POST/);
});
