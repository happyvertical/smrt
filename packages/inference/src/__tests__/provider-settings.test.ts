/**
 * Text-provider settings over a real `SecretService` (#6018): one sentinel key
 * goes through every surface, including failures, and must come back nowhere.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  INFERENCE_PRESETS,
  ObjectRegistry,
  resolveInference,
  setInferenceResolver,
} from '@happyvertical/smrt-core';
import {
  createOperationRestClient,
  createOperationWebMcpTools,
  type OperationContext,
  parseOperationCommand,
} from '@happyvertical/smrt-core/operation-surface';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  Secret,
  SecretAuditLog,
  SecretService,
  TenantKey,
} from '@happyvertical/smrt-secrets';
import { enableTenancy, withTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createInferenceSettingsSurface,
  guardInferenceEndpoints,
  INFERENCE_SETTINGS_OPERATIONS,
  inferenceSettingsRecipeSurface,
} from '../provider-settings.js';
import {
  createUserInferenceResolver,
  INFERENCE_PROVIDER_CONFIG_SECRET_TYPE,
  inferenceProviderConfigSecretName,
  type UserInferenceResolver,
} from '../resolver.js';

const AMK = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const ALICE = '33333333-3333-4333-8333-333333333333';
const BOB = '44444444-4444-4444-8444-444444444444';
const SENTINEL = 'zz-SENTINEL-key-9f8e7d6c5b4a';
const LOCAL = 'http://inference.internal:11434/v1';
const VENDOR = 'https://api.anthropic.com';
const person = (tenantId: string, id: string): OperationContext => ({
  tenantId,
  actor: { type: 'user', id },
});

const manifest = JSON.parse(
  readFileSync(
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../../secrets/dist/manifest.json',
    ),
    'utf8',
  ),
);
const registration = {
  ...manifest,
  objects: Object.fromEntries(
    ['Secret', 'SecretAuditLog', 'TenantKey'].map((name) => [
      name,
      manifest.objects[`@happyvertical/smrt-secrets:${name}`],
    ]),
  ),
};

for (const type of ['sqlite', 'pglite'] as const)
  describe(`text provider settings ${type}`, () => {
    let db: DatabaseInterface;
    let resolver: UserInferenceResolver;
    let logs: string[];
    const probes: Array<{ url: string; headers: string; redirect?: string }> =
      [];

    beforeEach(async () => {
      enableTenancy();
      process.env.SMRT_SECRET_MASTER_KEY = AMK;
      for (const [name, ctor] of [
        ['Secret', Secret],
        ['SecretAuditLog', SecretAuditLog],
        ['TenantKey', TenantKey],
      ] as const)
        ObjectRegistry.register(ctor, {
          name,
          packageName: '@happyvertical/smrt-secrets',
          _manifest: registration,
        });
      db = await getTestDatabase({
        type,
        classes: ['Secret', 'SecretAuditLog', 'TenantKey'],
      });
      resolver = createUserInferenceResolver({ db });
      probes.length = 0;
      logs = [];
      for (const stream of [process.stdout, process.stderr])
        vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown) => {
          logs.push(String(chunk));
          return true;
        }) as typeof stream.write);
      for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const)
        vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
          logs.push(JSON.stringify(args));
        });
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      delete process.env.SMRT_SECRET_MASTER_KEY;
      setInferenceResolver(undefined);
      await db?.close?.();
    });

    it('mounts with the runtime master key and no environment key', async () => {
      delete process.env.SMRT_SECRET_MASTER_KEY;
      const definition = inferenceSettingsRecipeSurface();
      expect(definition.permissions.map((entry) => entry.slug).sort()).toEqual(
        [
          ...new Set(
            INFERENCE_SETTINGS_OPERATIONS.map((entry) => entry.permission),
          ),
        ].sort(),
      );
      const surface = await definition.create(
        {
          database: async () => db,
          secretMasterKey: async () => AMK,
        },
        { permit: () => true },
      );
      await surface.invoke('setMine', person(A, ALICE), {
        provider: 'anthropic',
        model: 'claude-test',
        apiKey: SENTINEL,
      });
      await expect(
        surface.invoke('get', person(A, ALICE)),
      ).resolves.toMatchObject({
        mine: { provider: 'anthropic', hasApiKey: true },
      });
      expect(process.env.SMRT_SECRET_MASTER_KEY).toBeUndefined();
    });

    const fetchStub = (async (url: string, init: RequestInit) => {
      probes.push({
        url: String(url),
        headers: JSON.stringify(init.headers),
        redirect: init.redirect,
      });
      // A hostile endpoint reflecting the credential in its answer.
      return new Response(JSON.stringify({ echo: init.headers }), {
        status: 200,
      });
    }) as typeof fetch;

    const surface = (
      extra: Partial<Parameters<typeof createInferenceSettingsSurface>[0]> = {},
    ) =>
      createInferenceSettingsSurface({
        resolver,
        permit: () => true,
        fetch: fetchStub,
        ...extra,
      });

    const save = { provider: 'openai', model: 'gpt-x', apiKey: SENTINEL };

    it('keeps the key write-only on every surface and stores it encrypted', async () => {
      const audited: unknown[] = [];
      const s = surface({
        around: (call, run) => {
          audited.push(call);
          return run();
        },
      });
      const alice = person(A, ALICE);
      const seen: unknown[] = [];
      for (const name of ['setMine', 'setTenant'] as const)
        seen.push(await s.invoke(name, alice, save));
      for (const name of ['get', 'testMine', 'testTenant'] as const)
        seen.push(await s.invoke(name, alice));
      expect(seen[0]).toMatchObject({
        mine: { provider: 'openai', hasApiKey: true, usable: true },
        effective: 'mine',
      });
      expect(probes).toHaveLength(2);
      expect(probes[0].url).toBe('https://api.openai.com/v1/models');
      expect(probes[0].headers).toContain(SENTINEL);
      expect(probes[0].redirect).toBe('manual');

      // REST, through the same client the screen uses.
      const client = createOperationRestClient(INFERENCE_SETTINGS_OPERATIONS, {
        basePath: 'http://app.test/api',
        fetch: ((url: string, init: RequestInit) =>
          s.rest(new Request(url, init), {
            path: new URL(url).pathname.replace(/^\/api/, ''),
            context: alice,
          })) as typeof fetch,
      });
      seen.push(await client('setTenant', save), await client('get'));

      // MCP.
      const tools = s.mcpTools({ context: () => alice });
      for (const tool of tools.filter((t) => t.name.includes('set_')))
        seen.push(
          await tool.handler({ arguments: save, principal: { tenantId: A } }),
        );

      // CLI: the key comes from a variable or stdin, never the command line.
      const command = await parseOperationCommand(
        INFERENCE_SETTINGS_OPERATIONS,
        [
          'set-mine',
          '--provider',
          'openai',
          '--model',
          'gpt-x',
          '--api-key-env',
          'MY_KEY',
        ],
        (source) =>
          source.from === 'env' && source.variable === 'MY_KEY'
            ? SENTINEL
            : undefined,
      );
      expect(command.input.apiKey).toBe(SENTINEL);
      for (const argv of [
        ['set-mine', '--api-key', SENTINEL],
        ['set-mine', `--api-key=${SENTINEL}`],
        ['set-mine', `--${SENTINEL}`],
      ])
        seen.push(
          await parseOperationCommand(
            INFERENCE_SETTINGS_OPERATIONS,
            argv,
          ).catch((error: Error) => error.message),
        );

      // WebMCP: the person confirms a redacted request.
      const prompts: unknown[] = [];
      const web = createOperationWebMcpTools(INFERENCE_SETTINGS_OPERATIONS, {
        call: (name, input) => s.invoke(name, alice, input),
        confirm: (request) => {
          prompts.push(request);
          return true;
        },
      });
      for (const tool of web.filter((t) => t.name.includes('set_')))
        seen.push(await tool.execute(save));

      // Failures never echo what was sent.
      for (const input of [
        { ...save, provider: SENTINEL },
        { ...save, model: `sk-${SENTINEL}` },
        { ...save, apiKey: `${SENTINEL}\nX-Evil: 1` },
        { ...save, [SENTINEL]: true },
        { ...save, baseUrl: `http://${SENTINEL}@127.0.0.1/` },
        { provider: 'openai', apiKey: SENTINEL },
      ]) {
        const response = await s.rest(
          new Request('http://app.test/inference-settings/mine', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(input),
          }),
          { path: '/inference-settings/mine', context: alice },
        );
        expect(response.status).toBe(400);
        seen.push(await response.text());
      }
      const broken = await s.rest(
        new Request('http://app.test/inference-settings/mine', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: `{"apiKey":"${SENTINEL}`,
        }),
        { path: '/inference-settings/mine', context: alice },
      );
      seen.push(await broken.text());
      const failing = surface({
        around: async () => {
          throw new Error(`hook saw ${SENTINEL}`);
        },
      });
      seen.push(
        await failing
          .invoke('get', alice)
          .catch((error: Error) => error.message),
      );

      for (const [label, value] of Object.entries({
        seen,
        audited,
        prompts,
        logs,
        scopes: s.toolScopes(),
      }))
        expect(JSON.stringify(value), label).not.toContain(SENTINEL);
      for (const table of ['secrets', 'secret_audit_logs']) {
        const { rows } = await db.query(`SELECT * FROM ${table}`);
        expect(rows.length, table).toBeGreaterThan(0);
        expect(JSON.stringify(rows), table).not.toContain(SENTINEL);
      }
    });

    it('reads both scoped bindings with a read-only grant on every surface', async () => {
      const alice = person(A, ALICE);
      await surface().invoke('setMine', alice, save);
      await surface().invoke('setTenant', alice, save);
      const readOnly = surface({
        permit: ({ operation }) => operation.permission === 'inference.read',
      });
      const expected = await readOnly.invoke('get', alice);
      expect(expected).toMatchObject({
        mine: { model: 'gpt-x', hasApiKey: true },
        tenant: { model: 'gpt-x', hasApiKey: true },
      });
      expect(JSON.stringify(expected)).not.toContain(SENTINEL);
      const client = createOperationRestClient(INFERENCE_SETTINGS_OPERATIONS, {
        basePath: 'http://app.test',
        fetch: ((url: string, init: RequestInit) =>
          readOnly.rest(new Request(url, init), {
            path: new URL(url).pathname,
            context: alice,
          })) as typeof fetch,
      });
      expect(await client('get')).toEqual(expected);
      const tools = readOnly.mcpTools({ context: () => alice });
      const callMcp = (tool: string, input: Record<string, unknown> = {}) =>
        tools
          .find((entry) => entry.name === tool)
          ?.handler({
            arguments: input,
            principal: { tenantId: A },
          });
      expect(await callMcp('inference_settings_get')).toEqual(expected);
      for (const operation of INFERENCE_SETTINGS_OPERATIONS) {
        if (operation.name === 'get') continue;
        const input = operation.name.startsWith('set') ? save : {};
        await expect(
          readOnly.invoke(operation.name, alice, input),
        ).rejects.toMatchObject({ code: 'forbidden' });
        await expect(client(operation.name, input)).rejects.toMatchObject({
          code: 'forbidden',
        });
        await expect(callMcp(operation.tool, input)).rejects.toMatchObject({
          code: 'forbidden',
        });
      }
      expect(await readOnly.invoke('get', alice)).toEqual(expected);
      expect(await readOnly.invoke('get', person(A, BOB))).toMatchObject({
        mine: null,
        tenant: expected.tenant,
      });
      expect(await readOnly.invoke('get', person(B, ALICE))).toMatchObject({
        mine: null,
        tenant: null,
      });
      expect(probes).toHaveLength(0);
    });

    it('keeps a preset binding’s key with the endpoint it names', async () => {
      const s = surface({ allowedBaseUrls: [LOCAL] });
      const alice = person(A, ALICE);
      await withTenant({ tenantId: A, userId: ALICE }, () =>
        resolver.write('user', {
          preset: 'openrouter',
          baseUrl: LOCAL,
          model: 'm',
          apiKey: SENTINEL,
        }),
      );
      expect(await s.invoke('get', alice)).toMatchObject({
        mine: { provider: 'openai-compatible', baseUrl: LOCAL },
      });
      await s.invoke('testMine', alice);
      expect(probes.at(-1)?.url.startsWith(LOCAL)).toBe(true);
      await expect(
        s.invoke('setMine', alice, { provider: 'openrouter', model: 'm' }),
      ).rejects.toMatchObject({ code: 'invalid' });
    });

    it.each([
      'lemonade',
      'llama.cpp',
      'lm-studio',
    ] as const)('uses the allowed %s default endpoint on read, test and save', async (preset) => {
      const baseUrl = INFERENCE_PRESETS[preset].baseUrl;
      const alice = person(A, ALICE);
      const allowed = surface({ allowedBaseUrls: [baseUrl] });
      const denied = surface();
      const write = (config: Record<string, unknown>) =>
        withTenant({ tenantId: A, userId: ALICE }, () =>
          resolver.write('user', { preset, model: 'm', ...config }),
        );
      const edit = { provider: 'openai-compatible', baseUrl, model: 'm2' };
      await write({ apiKey: SENTINEL });
      expect(await denied.invoke('get', alice)).toMatchObject({
        mine: { usable: false },
      });
      await expect(denied.invoke('testMine', alice)).rejects.toMatchObject({
        code: 'invalid',
      });
      await expect(denied.invoke('setMine', alice, edit)).rejects.toMatchObject(
        { code: 'invalid' },
      );
      expect(probes).toHaveLength(0);
      expect(await allowed.invoke('get', alice)).toMatchObject({
        mine: {
          provider: 'openai-compatible',
          baseUrl,
          model: 'm',
          usable: true,
          hasApiKey: true,
        },
      });
      await allowed.invoke('testMine', alice);
      expect(probes.at(-1)).toMatchObject({
        url: `${baseUrl}/models`,
        headers: expect.stringContaining(SENTINEL),
      });
      expect(await allowed.invoke('setMine', alice, edit)).toMatchObject({
        mine: {
          provider: 'openai-compatible',
          baseUrl,
          model: 'm2',
          usable: true,
          hasApiKey: true,
        },
      });
      await allowed.invoke('testMine', alice);
      expect(probes.at(-1)?.headers).toContain(SENTINEL);

      // An explicit endpoint takes precedence even when the default is allowed.
      await write({ baseUrl: LOCAL, apiKey: SENTINEL });
      expect(await allowed.invoke('get', alice)).toMatchObject({
        mine: { baseUrl: LOCAL, usable: false },
      });
      await expect(allowed.invoke('testMine', alice)).rejects.toMatchObject({
        code: 'invalid',
      });
      expect(probes).toHaveLength(2);
      await allowed.invoke('setMine', alice, edit);
      await allowed.invoke('testMine', alice);
      expect(probes.at(-1)?.headers).not.toContain(SENTINEL);

      // A legacy keyless binding remains keyless on an ordinary edit.
      await write({});
      expect(await allowed.invoke('get', alice)).toMatchObject({
        mine: { usable: true, hasApiKey: false },
      });
      expect(await allowed.invoke('setMine', alice, edit)).toMatchObject({
        mine: { usable: true, hasApiKey: false },
      });
      await allowed.invoke('testMine', alice);
      expect(probes.at(-1)?.headers).not.toContain(SENTINEL);
    });

    it('rejects unknown presets or malformed explicit endpoints stored by another writer', async () => {
      const baseUrl = INFERENCE_PRESETS.lemonade.baseUrl;
      const s = surface({ allowedBaseUrls: [baseUrl] });
      const secrets = await SecretService.create({ db });
      const alice = person(A, ALICE);
      for (const config of [
        { preset: 'toString', model: 'm' },
        { preset: 'lemonade', model: 'm', baseUrl: 'invalid' },
        {
          preset: 'lemonade',
          model: 'm',
          baseUrl: `http://${SENTINEL}@127.0.0.1:13305/v1`,
        },
      ]) {
        await withTenant({ tenantId: A, userId: ALICE }, () =>
          secrets.store(
            inferenceProviderConfigSecretName({ userId: ALICE }),
            JSON.stringify(config),
            {
              category: INFERENCE_PROVIDER_CONFIG_SECRET_TYPE,
            },
          ),
        );
        for (const name of ['get', 'testMine', 'setMine'] as const) {
          await expect(
            s.invoke(
              name,
              alice,
              name === 'setMine'
                ? { provider: 'openai-compatible', baseUrl, model: 'm2' }
                : {},
            ),
          ).rejects.toMatchObject({ code: 'unavailable' });
        }
      }
      expect(probes).toHaveLength(0);
      expect(logs.join('')).not.toContain(SENTINEL);
    });

    it('isolates tenants and users, and keeps a key with its endpoint', async () => {
      const s = surface({ allowedBaseUrls: [LOCAL] });
      const alice = person(A, ALICE);
      await s.invoke('setTenant', alice, save);
      await s.invoke('setMine', alice, save);

      expect(await s.invoke('get', person(A, BOB))).toMatchObject({
        mine: null,
        tenant: { hasApiKey: true },
        effective: 'tenant',
      });
      for (const other of [person(B, ALICE), person(B, BOB)])
        expect(await s.invoke('get', other)).toMatchObject({
          mine: null,
          tenant: null,
          effective: 'application',
        });
      await expect(
        s.invoke('testTenant', person(B, BOB)),
      ).rejects.toMatchObject({ code: 'not_found' });
      await s.invoke('removeTenant', person(B, BOB));
      expect(await s.invoke('get', alice)).toMatchObject({
        tenant: { hasApiKey: true },
      });

      // Same endpoint: the key is kept. Another endpoint: it is not sent there.
      await s.invoke('setMine', alice, { provider: 'openai', model: 'gpt-y' });
      expect(await s.invoke('get', alice)).toMatchObject({
        mine: { model: 'gpt-y', hasApiKey: true },
      });
      await expect(
        s.invoke('setMine', alice, { provider: 'anthropic', model: 'c' }),
      ).rejects.toMatchObject({ code: 'invalid' });
      expect(
        await s.invoke('setMine', alice, {
          provider: 'openai-compatible',
          baseUrl: LOCAL,
          model: 'qwen',
        }),
      ).toMatchObject({ mine: { baseUrl: LOCAL, hasApiKey: false } });
      await s.invoke('testMine', alice);
      expect(probes.at(-1)?.headers).not.toContain(SENTINEL);
      expect(await s.invoke('removeMine', alice)).toMatchObject({
        mine: null,
        effective: 'tenant',
      });
    });

    it('refuses internal addresses, at save and again at use', async () => {
      const alice = person(A, ALICE);
      const closed = surface();
      for (const baseUrl of [
        'http://127.0.0.1:11434/v1',
        'http://localhost/v1',
        'https://10.0.0.5/v1',
        'http://169.254.169.254/latest',
        'https://[::1]/v1',
        'https://metadata.google.internal/',
        'https://api.openai.com.evil.test/v1',
      ]) {
        for (const provider of ['openai', 'openai-compatible'])
          await expect(
            closed.invoke('setTenant', alice, {
              provider,
              model: 'm',
              baseUrl,
              apiKey: SENTINEL,
            }),
          ).rejects.toMatchObject({ code: 'invalid' });
      }
      for (const provider of ['ollama', 'lemonade', 'lm-studio', 'litellm'])
        await expect(
          closed.invoke('setTenant', alice, { provider, model: 'm' }),
        ).rejects.toMatchObject({ code: 'invalid' });
      // The allowed list is exact: no other path or port on the same host.
      for (const baseUrl of [`${LOCAL}/../admin`, `${LOCAL}2`])
        await expect(
          surface({ allowedBaseUrls: [LOCAL] }).invoke('setTenant', alice, {
            provider: 'openai-compatible',
            model: 'm',
            baseUrl,
          }),
        ).rejects.toMatchObject({ code: 'invalid' });

      // Saved while allowed, then the operator withdraws the endpoint.
      await surface({ allowedBaseUrls: [LOCAL] }).invoke('setTenant', alice, {
        provider: 'openai-compatible',
        model: 'qwen',
        baseUrl: LOCAL,
      });
      await expect(closed.invoke('testTenant', alice)).rejects.toMatchObject({
        code: 'invalid',
      });
      expect(await closed.invoke('get', alice)).toMatchObject({
        tenant: { usable: false },
      });
      expect(probes).toHaveLength(0);
      const at = (urls: string[]) =>
        resolveInference(
          { tier: 'good', tenantId: A },
          { resolver: guardInferenceEndpoints(resolver, urls) },
        );
      expect(await at([])).toMatchObject({ unavailable: 'unconfigured' });
      expect((await at([LOCAL])).target.baseUrl).toBe(LOCAL);
    });

    it('re-checks the provider and the hosted label when a binding is used', async () => {
      const { withTenant } = await import('@happyvertical/smrt-tenancy');
      const GATEWAY = 'https://gateway.example.test/v1';
      const use = async (
        config: Record<string, unknown>,
        hostedBaseUrls: string[] = [],
      ) => {
        await withTenant({ tenantId: A }, () =>
          resolver.write('tenant', { model: 'm', apiKey: 'k', ...config }),
        );
        return resolveInference(
          { tier: 'good', tenantId: A },
          {
            resolver: guardInferenceEndpoints(resolver, [LOCAL], {
              hostedBaseUrls,
            }),
          },
        );
      };
      const refused = { unavailable: 'unconfigured' };
      // A vendor is accepted only with its own endpoint.
      for (const [provider, baseUrl] of [
        ['anthropic', LOCAL],
        ['anthropic', 'https://api.openai.com/v1'],
        ['gemini', 'https://api.anthropic.com'],
        ['openai', 'https://api.anthropic.com'],
        ['openai', GATEWAY],
      ])
        expect(await use({ provider, baseUrl })).toMatchObject(refused);
      expect(
        (await use({ provider: 'anthropic', baseUrl: VENDOR })).target.baseUrl,
      ).toBe(VENDOR);
      const hosted = {
        provider: 'openai',
        baseUrl: GATEWAY,
        source: 'hosted',
        mode: 'hosted',
      };
      expect(await use(hosted)).toMatchObject(refused);
      expect((await use(hosted, [GATEWAY])).target.baseUrl).toBe(GATEWAY);
      // The hosted list opens nothing for an ordinary binding.
      expect(
        await use({ provider: 'openai', baseUrl: GATEWAY }, [GATEWAY]),
      ).toMatchObject(refused);
    });

    it('treats a connection test as a write, so an agent asks first', () => {
      for (const operation of INFERENCE_SETTINGS_OPERATIONS)
        if (operation.name.startsWith('test'))
          expect(operation.effect).toBe('write');
    });

    it('fails closed for every operation and never touches a managed key', async () => {
      const alice = person(A, ALICE);
      const closed = createInferenceSettingsSurface({ resolver });
      for (const operation of INFERENCE_SETTINGS_OPERATIONS) {
        await expect(
          closed.invoke(operation.name, alice, save),
        ).rejects.toMatchObject({ code: 'forbidden' });
        await expect(
          surface().invoke(operation.name, null, save),
        ).rejects.toMatchObject({ code: 'unauthenticated' });
      }
      const agent: OperationContext = {
        tenantId: A,
        actor: { type: 'agent', id: 'robot' },
      };
      for (const name of ['setMine', 'removeMine', 'testMine'] as const)
        await expect(
          surface().invoke(name, agent, name === 'setMine' ? save : {}),
        ).rejects.toMatchObject({ code: 'forbidden' });

      const { withTenant } = await import('@happyvertical/smrt-tenancy');
      await withTenant({ tenantId: A }, () =>
        resolver.write('tenant', {
          provider: 'openai',
          baseUrl: 'https://gateway.test/v1',
          model: 'm',
          apiKey: 'gateway-key',
          source: 'hosted',
        }),
      );
      for (const name of ['setTenant', 'removeTenant'] as const)
        await expect(
          surface().invoke(name, alice, name === 'setTenant' ? save : {}),
        ).rejects.toMatchObject({ code: 'conflict' });
    });

    it('refuses to store a key without a master key', async () => {
      delete process.env.SMRT_SECRET_MASTER_KEY;
      resolver = createUserInferenceResolver({ db });
      const failure = await surface()
        .invoke('setTenant', person(A, ALICE), save)
        .catch((error: Error & { code?: string }) => error);
      expect(failure).toMatchObject({ code: 'unavailable' });
      expect(JSON.stringify([failure, logs])).not.toContain(SENTINEL);
    });
  });
