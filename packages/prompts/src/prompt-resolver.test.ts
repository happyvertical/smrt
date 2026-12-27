import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearCache, setConfig } from '@happyvertical/smrt-config';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  resetTenancy,
  setupTestTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearPromptCache, getPromptCacheTtlMs } from './cache.js';
import { PromptOverrideCollection } from './collections/PromptOverrideCollection.js';
import { PromptOverride } from './models/PromptOverride.js';
import { definePrompt, PromptRegistry } from './prompt-registry.js';
import { resolvePrompt } from './prompt-resolver.js';

describe('@happyvertical/smrt-prompts', () => {
  let db: DatabaseInterface;
  let overrides: PromptOverrideCollection;
  let tempDbPaths: string[];

  beforeEach(async () => {
    setupTestTenancy();
    PromptRegistry.clear();
    clearPromptCache();
    clearCache();
    tempDbPaths = [];

    setConfig({
      packages: {
        prompts: {
          profiles: {
            deep: { provider: 'openai', model: 'gpt-4o' },
            fast: { provider: 'anthropic', model: 'claude-3-5-haiku' },
          },
          allowedModels: ['gpt-4o', 'claude-3-5-haiku', 'claude-3-7-sonnet'],
        },
      },
    });

    db = await getTestDatabase({
      classes: ['PromptOverride'],
    });
    overrides = await PromptOverrideCollection.create({ db });
  });

  afterEach(async () => {
    clearPromptCache();
    PromptRegistry.clear();
    clearCache();
    resetTenancy();
    vi.useRealTimers();

    if (typeof (db as any)?.close === 'function') {
      await (db as any).close();
    }

    await Promise.all(
      tempDbPaths.map((path) => rm(path, { force: true }).catch(() => {})),
    );
  });

  it('resolves prompts with code, config, app, tenant, and runtime precedence', async () => {
    definePrompt({
      key: 'test.precedence',
      template: 'Code {name}',
      ai: {
        profile: 'deep',
        temperature: 0.2,
      },
      editable: {
        template: true,
        profile: true,
        model: true,
        params: true,
      },
    });

    setConfig({
      packages: {
        prompts: {
          profiles: {
            deep: { provider: 'openai', model: 'gpt-4o' },
            fast: { provider: 'anthropic', model: 'claude-3-5-haiku' },
          },
          allowedModels: ['gpt-4o', 'claude-3-5-haiku', 'claude-3-7-sonnet'],
          prompts: {
            'test.precedence': {
              template: 'Config {name}',
              ai: {
                profile: 'fast',
                temperature: 0.4,
              },
            },
          },
        },
      },
    });

    const appOverride = new PromptOverride({
      db,
      key: 'test.precedence',
      tenantId: null,
      model: 'claude-3-7-sonnet',
      params: { maxTokens: 500 },
    });
    await appOverride.initialize();
    await appOverride.save();

    const tenantOverride = new PromptOverride({
      db,
      key: 'test.precedence',
      tenantId: 'tenant-a',
      template: 'Tenant {name}',
      params: { temperature: 0.7 },
    });
    await tenantOverride.initialize();
    await tenantOverride.save();

    const resolved = await resolvePrompt('test.precedence', {
      db,
      tenantId: 'tenant-a',
      variables: { name: 'Will' },
      override: {
        template: 'Runtime {name}',
        maxTokens: 900,
      },
    });

    expect(resolved.text).toBe('Runtime Will');
    expect(resolved.ai.profile).toBe('fast');
    expect(resolved.ai.provider).toBe('anthropic');
    expect(resolved.ai.model).toBe('claude-3-7-sonnet');
    expect(resolved.ai.temperature).toBe(0.7);
    expect(resolved.ai.maxTokens).toBe(900);
  });

  it('prevents params from overriding validated AI routing fields', async () => {
    definePrompt({
      key: 'test.routing.params',
      template: 'Route',
      ai: {
        profile: 'deep',
        params: {
          provider: 'evil-provider',
          model: 'evil-model',
          type: 'evil-type',
          defaultModel: 'evil-default',
          temperature: 0.2,
        },
      },
      editable: {
        template: true,
        profile: true,
        model: true,
        params: true,
      },
    });

    const override = new PromptOverride({
      db,
      key: 'test.routing.params',
      tenantId: null,
      params: {
        profile: 'evil-profile',
        provider: 'evil-app-provider',
        model: 'evil-app-model',
        type: 'evil-app-type',
        defaultModel: 'evil-app-default',
        maxTokens: 400,
      },
    });
    await override.initialize();
    await override.save();

    const resolved = await resolvePrompt('test.routing.params', {
      db,
      override: {
        params: {
          provider: 'evil-runtime-provider',
          model: 'evil-runtime-model',
          type: 'evil-runtime-type',
          defaultModel: 'evil-runtime-default',
          temperature: 0.7,
        },
      },
    });

    expect(resolved.ai.profile).toBe('deep');
    expect(resolved.ai.provider).toBe('openai');
    expect(resolved.ai.model).toBe('gpt-4o');
    expect(resolved.ai.temperature).toBe(0.7);
    expect(resolved.ai.maxTokens).toBe(400);
    expect(resolved.ai.params).toEqual({
      temperature: 0.7,
      maxTokens: 400,
    });
  });

  it('supports model-only tenant overrides and invalidates cached app-layer entries for every tenant', async () => {
    definePrompt({
      key: 'test.fanout',
      template: 'Code {name}',
      ai: {
        profile: 'deep',
      },
      editable: {
        template: true,
        profile: true,
        model: true,
        params: true,
      },
    });

    const firstTenant = await resolvePrompt('test.fanout', {
      db,
      tenantId: 'tenant-a',
      variables: { name: 'A' },
    });
    const secondTenant = await resolvePrompt('test.fanout', {
      db,
      tenantId: 'tenant-b',
      variables: { name: 'B' },
    });

    expect(firstTenant.text).toBe('Code A');
    expect(secondTenant.text).toBe('Code B');

    await overrides.create({
      key: 'test.fanout',
      tenantId: null,
      template: 'App {name}',
      profile: 'fast',
    });

    const afterAppWriteTenantA = await resolvePrompt('test.fanout', {
      db,
      tenantId: 'tenant-a',
      variables: { name: 'A' },
    });
    const afterAppWriteTenantB = await resolvePrompt('test.fanout', {
      db,
      tenantId: 'tenant-b',
      variables: { name: 'B' },
    });

    expect(afterAppWriteTenantA.text).toBe('App A');
    expect(afterAppWriteTenantB.text).toBe('App B');
    expect(afterAppWriteTenantA.ai.provider).toBe('anthropic');

    await overrides.create({
      key: 'test.fanout',
      tenantId: 'tenant-a',
      model: 'claude-3-7-sonnet',
    });

    const tenantSpecific = await resolvePrompt('test.fanout', {
      db,
      tenantId: 'tenant-a',
      variables: { name: 'A' },
    });
    expect(tenantSpecific.ai.model).toBe('claude-3-7-sonnet');

    const tenantOverride = await overrides.getTenantOverride(
      'test.fanout',
      'tenant-a',
    );
    await tenantOverride?.delete();

    const afterDelete = await resolvePrompt('test.fanout', {
      db,
      tenantId: 'tenant-a',
      variables: { name: 'A' },
    });
    expect(afterDelete.ai.model).toBe('claude-3-5-haiku');
  });

  it('invalidates the previous cache identity when an override changes key or tenant scope', async () => {
    definePrompt({
      key: 'test.migrate.source',
      template: 'Source {name}',
      editable: {
        template: true,
        profile: true,
        model: true,
        params: true,
      },
    });
    definePrompt({
      key: 'test.migrate.target',
      template: 'Target {name}',
      editable: {
        template: true,
        profile: true,
        model: true,
        params: true,
      },
    });

    const override = await overrides.create({
      key: 'test.migrate.source',
      tenantId: null,
      template: 'App Source {name}',
    });

    const cached = await resolvePrompt('test.migrate.source', {
      db,
      tenantId: 'tenant-a',
      variables: { name: 'Will' },
    });
    expect(cached.text).toBe('App Source Will');

    override.key = 'test.migrate.target';
    override.tenantId = 'tenant-a';
    override.template = 'Tenant Target {name}';
    await override.save();

    const sourceAfterMove = await resolvePrompt('test.migrate.source', {
      db,
      tenantId: 'tenant-a',
      variables: { name: 'Will' },
    });
    const targetAfterMove = await resolvePrompt('test.migrate.target', {
      db,
      tenantId: 'tenant-a',
      variables: { name: 'Will' },
    });

    expect(sourceAfterMove.text).toBe('Source Will');
    expect(targetAfterMove.text).toBe('Tenant Target Will');
  });

  it('preserves the previous row when an identity-change save fails', async () => {
    definePrompt({
      key: 'test.safe-move.source',
      template: 'Source {name}',
      editable: {
        template: true,
        profile: true,
        model: true,
        params: true,
      },
    });
    definePrompt({
      key: 'test.safe-move.target',
      template: 'Target {name}',
      editable: {
        template: true,
        profile: true,
        model: true,
        params: true,
      },
    });

    const override = await overrides.create({
      key: 'test.safe-move.source',
      tenantId: null,
      template: 'App Source {name}',
    });
    const previousId = override.id as string;
    const originalBeginTransaction = (db as any).beginTransaction;
    const upsertSpy = vi.spyOn(db, 'upsert').mockImplementation(async () => {
      throw new Error('synthetic upsert failure');
    });

    try {
      (db as any).beginTransaction = undefined;
      override.key = 'test.safe-move.target';
      override.tenantId = 'tenant-a';

      await expect(override.save()).rejects.toThrow();
    } finally {
      upsertSpy.mockRestore();
      (db as any).beginTransaction = originalBeginTransaction;
    }

    const sourceOverride = await overrides.getAppOverride(
      'test.safe-move.source',
    );
    const targetOverride = await overrides.getTenantOverride(
      'test.safe-move.target',
      'tenant-a',
    );

    expect(sourceOverride?.id).toBe(previousId);
    expect(sourceOverride?.template).toBe('App Source {name}');
    expect(targetOverride).toBeNull();
    expect(override.id).toBe(previousId);
  });

  it('invalidates cache entries when callers resolve through a database config object', async () => {
    definePrompt({
      key: 'test.config.cache',
      template: 'Code {name}',
      editable: {
        template: true,
        profile: true,
        model: true,
        params: true,
      },
    });

    const dbPath = join(
      tmpdir(),
      `smrt-prompts-cache-${Date.now()}-${crypto.randomUUID()}.db`,
    );
    tempDbPaths.push(dbPath);
    const dbConfig = { type: 'sqlite' as const, url: dbPath };
    const schemaDb = await getTestDatabase({
      ...dbConfig,
      classes: ['PromptOverride'],
    });
    if (typeof (schemaDb as any).close === 'function') {
      await (schemaDb as any).close();
    }

    const configOverrides = await PromptOverrideCollection.create({
      db: dbConfig,
    });

    try {
      const initial = await resolvePrompt('test.config.cache', {
        db: dbConfig,
        tenantId: 'tenant-a',
        variables: { name: 'Will' },
      });
      expect(initial.text).toBe('Code Will');

      await configOverrides.create({
        key: 'test.config.cache',
        tenantId: null,
        template: 'App {name}',
      });

      const afterWrite = await resolvePrompt('test.config.cache', {
        db: dbConfig,
        tenantId: 'tenant-a',
        variables: { name: 'Will' },
      });
      expect(afterWrite.text).toBe('App Will');
    } finally {
      if (typeof (configOverrides.db as any).close === 'function') {
        await (configOverrides.db as any).close();
      }
    }
  });

  it('never repopulates a key with a value read before a concurrent write', async () => {
    definePrompt({
      key: 'test.race',
      template: 'Code {name}',
      editable: { template: true },
    });

    const loadLayers = PromptOverrideCollection.prototype.getResolutionLayers;

    // Interleave a write between the resolution's layer read and its cache
    // write: the resolution has already read the pre-write state, then the
    // write lands and invalidates the key.
    const spy = vi
      .spyOn(PromptOverrideCollection.prototype, 'getResolutionLayers')
      .mockImplementationOnce(async function (
        this: PromptOverrideCollection,
        ...args: Parameters<typeof loadLayers>
      ) {
        const staleLayers = await loadLayers.apply(this, args);
        await overrides.create({
          key: 'test.race',
          tenantId: null,
          template: 'App {name}',
        });
        return staleLayers;
      });

    try {
      // This in-flight resolution legitimately returns what it read.
      const racing = await resolvePrompt('test.race', {
        db,
        tenantId: 'tenant-a',
        variables: { name: 'Will' },
      });
      expect(racing.text).toBe('Code Will');
    } finally {
      spy.mockRestore();
    }

    // The point of the fix: that stale value must not have been written back
    // over the invalidated key, so the next resolution sees the write rather
    // than serving the pre-write value for the rest of the TTL.
    const afterRace = await resolvePrompt('test.race', {
      db,
      tenantId: 'tenant-a',
      variables: { name: 'Will' },
    });
    expect(afterRace.text).toBe('App Will');
  });

  it('refuses a cache write from a resolution that started before clearPromptCache()', async () => {
    definePrompt({
      key: 'test.clear.race',
      template: 'Code {name}',
      editable: { template: true },
    });

    const loadLayers = PromptOverrideCollection.prototype.getResolutionLayers;

    // Interleave the flush — not a save() — between the resolution's layer read
    // and its cache write. This key has never been invalidated, so it has no
    // generation entry of its own; only a clear that raises a floor covering
    // absent keys can refuse the write below.
    const spy = vi
      .spyOn(PromptOverrideCollection.prototype, 'getResolutionLayers')
      .mockImplementationOnce(async function (
        this: PromptOverrideCollection,
        ...args: Parameters<typeof loadLayers>
      ) {
        const staleLayers = await loadLayers.apply(this, args);
        clearPromptCache();
        // Written directly so no `save()` invalidation runs: the flush alone
        // has to be what makes this row visible.
        await (db as any).upsert('_smrt_prompt_overrides', ['key', 'context'], {
          id: crypto.randomUUID(),
          slug: 'test-clear-race-app',
          context: '__app__',
          created_at: new Date(),
          updated_at: new Date(),
          key: 'test.clear.race',
          tenant_id: null,
          template: 'DB {name}',
          profile: null,
          model: null,
          params: null,
        });
        return staleLayers;
      });

    try {
      const racing = await resolvePrompt('test.clear.race', {
        db,
        tenantId: 'tenant-a',
        variables: { name: 'Will' },
      });
      expect(racing.text).toBe('Code Will');
    } finally {
      spy.mockRestore();
    }

    const afterClear = await resolvePrompt('test.clear.race', {
      db,
      tenantId: 'tenant-a',
      variables: { name: 'Will' },
    });
    expect(afterClear.text).toBe('DB Will');
  });

  it('expires stale cache entries after the ttl when storage changes without invalidation', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    definePrompt({
      key: 'test.ttl',
      template: 'Code {name}',
    });

    const initial = await resolvePrompt('test.ttl', {
      db,
      tenantId: 'tenant-a',
      variables: { name: 'Will' },
    });
    expect(initial.text).toBe('Code Will');

    await (db as any).upsert('_smrt_prompt_overrides', ['key', 'context'], {
      id: crypto.randomUUID(),
      slug: 'test-ttl-app',
      context: '__app__',
      created_at: new Date(),
      updated_at: new Date(),
      key: 'test.ttl',
      tenant_id: null,
      template: 'DB {name}',
      profile: null,
      model: null,
      params: null,
    });

    const cached = await resolvePrompt('test.ttl', {
      db,
      tenantId: 'tenant-a',
      variables: { name: 'Will' },
    });
    expect(cached.text).toBe('Code Will');

    vi.advanceTimersByTime(getPromptCacheTtlMs() + 1);

    const refreshed = await resolvePrompt('test.ttl', {
      db,
      tenantId: 'tenant-a',
      variables: { name: 'Will' },
    });
    expect(refreshed.text).toBe('DB Will');
  });

  it('renders missing interpolation variables as empty strings without breaking the template', async () => {
    definePrompt({
      key: 'test.interpolate',
      template: 'Hello {name}! Missing:{missing}',
    });

    const resolved = await resolvePrompt('test.interpolate', {
      variables: { name: 'Will' },
    });

    expect(resolved.text).toBe('Hello Will! Missing:');
  });

  it('rejects invalid stored overrides at write-time', async () => {
    definePrompt({
      key: 'test.locked',
      template: 'Locked',
      editable: {
        template: false,
        profile: false,
        model: true,
        params: false,
      },
    });

    await expect(
      overrides.create({
        key: 'missing.prompt',
        template: 'Oops',
      }),
    ).rejects.toThrow('Unknown prompt key');

    await expect(
      overrides.create({
        key: 'test.locked',
        template: 'Override',
      }),
    ).rejects.toThrow('does not allow template overrides');

    await expect(
      overrides.create({
        key: 'test.locked',
        profile: 'unknown',
      }),
    ).rejects.toThrow('does not allow profile overrides');

    await expect(
      overrides.create({
        key: 'test.locked',
        model: 'claude-3-7-sonnet',
      }),
    ).rejects.toThrow('require an effective prompt profile');

    definePrompt({
      key: 'test.mutable',
      template: 'Mutable',
      ai: {
        profile: 'deep',
      },
      editable: {
        template: true,
        profile: true,
        model: true,
        params: true,
      },
    });

    await expect(
      overrides.create({
        key: 'test.mutable',
        profile: 'unknown',
      }),
    ).rejects.toThrow('is not configured');

    await expect(
      overrides.create({
        key: 'test.mutable',
        model: 'not-allowed',
      }),
    ).rejects.toThrow('is not in the allowed model list');
  });

  it('keeps app-level overrides visible through normal CRUD inside a tenant context', async () => {
    definePrompt({
      key: 'test.crud.scope',
      template: 'Scoped',
      editable: {
        template: true,
        profile: true,
        model: true,
        params: true,
      },
    });

    const appOverride = await overrides.create({
      key: 'test.crud.scope',
      tenantId: null,
      template: 'App override',
    });
    await overrides.create({
      key: 'test.crud.scope',
      tenantId: 'tenant-a',
      template: 'Tenant override',
    });

    await withTenant({ tenantId: 'tenant-a' }, async () => {
      const visible = await overrides.list({
        where: { key: 'test.crud.scope' },
        orderBy: 'createdAt ASC',
      });

      expect(visible.map((item) => item.tenantId)).toEqual([null, 'tenant-a']);

      const loadedAppOverride = await overrides.get({
        id: appOverride.id as string,
      });
      expect(loadedAppOverride?.tenantId).toBeNull();
    });
  });
});
