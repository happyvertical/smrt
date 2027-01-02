import { randomUUID } from 'node:crypto';
import { withPageReadScope } from '@happyvertical/smrt-core';
import {
  resetTenancy,
  setupTestTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import {
  PermissionCatalogService,
  registerPermissionDefinitions,
} from '@happyvertical/smrt-users';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UiPreferenceRecordCollection } from '../collections/UiPreferenceRecordCollection.js';
import {
  ASSISTANT_SETTINGS_PREFERENCE_KIND,
  CUSTOMIZE_SHELL_PERMISSION,
  createAssistantSettingsPreference,
  createOverviewStore,
  createPreferenceStore,
  createShellSettingsPreferences,
  listPreferenceKinds,
  PERSONALIZE_OVERVIEW_PERMISSION,
  PERSONALIZE_SHELL_PERMISSION,
  PreferenceAccessError,
  type PreferenceStore,
  registerPreferenceKind,
  SHELL_LAYOUT_PREFERENCE_KIND,
  UiPreferenceRecord,
  UnknownPreferenceKindError,
} from '../index.js';
import { buildDefinition, buildRegistry } from './overview-suite.js';
import { insertRawPreference } from './raw-rows.js';

const NOTE_KIND = 'test-note';
const NOTE_TENANT = 'testnotes.customize';
const NOTE_USER = 'testnotes.personalize';

/**
 * The generic store and kind registry: kinds the registry does not know,
 * the shell-layout kind, kind isolation and per-kind permission pairs.
 */
export function preferenceKindsSuite(
  name: string,
  create: () => Promise<DatabaseInterface>,
  cleanup: () => Promise<void>,
): void {
  describe(name, () => {
    let db: DatabaseInterface;
    let store: PreferenceStore;
    let tenantId: string;
    let alice: string;
    let disposeNote: (() => void) | undefined;
    let disposeNotePermissions: (() => void) | undefined;

    beforeEach(async () => {
      setupTestTenancy();
      db = await create();
      store = createPreferenceStore({ db });
      tenantId = randomUUID();
      alice = randomUUID();
      // A test kind: a payload `{ text }` of at most 20 characters.
      disposeNotePermissions = registerPermissionDefinitions([
        { slug: NOTE_TENANT, category: 'test', name: 'Customize notes' },
        { slug: NOTE_USER, category: 'test', name: 'Personalize notes' },
      ]);
      disposeNote = registerPreferenceKind({
        kind: NOTE_KIND,
        formatVersion: 1,
        permissions: { tenant: NOTE_TENANT, user: NOTE_USER },
        validate(payload) {
          if (payload === null)
            return { ok: true, canonical: null, issues: [] };
          const text = (payload as { text?: unknown })?.text;
          return typeof text === 'string' && text.length <= 20
            ? { ok: true, canonical: { text }, issues: [] }
            : {
                ok: false,
                canonical: null,
                issues: [
                  { path: 'text', code: 'invalid', message: 'bad text' },
                ],
              };
        },
      });
    });

    afterEach(async () => {
      disposeNote?.();
      disposeNotePermissions?.();
      resetTenancy();
      await cleanup();
    });

    const as = <T>(permissions: string[], fn: () => Promise<T>): Promise<T> =>
      withTenant(
        { tenantId, userId: alice, permissions: new Set(permissions) },
        fn,
      );
    const all = [
      CUSTOMIZE_SHELL_PERMISSION,
      PERSONALIZE_SHELL_PERMISSION,
      PERSONALIZE_OVERVIEW_PERMISSION,
      NOTE_TENANT,
      NOTE_USER,
    ];

    it('shares only definitions across tier reads and checks grants every time', async () => {
      const catalog = vi.spyOn(
        PermissionCatalogService.prototype,
        'getCatalog',
      );
      const load = (permissions: string[]) =>
        withTenant(
          { tenantId, userId: alice, permissions: new Set(permissions) },
          () => store.load(NOTE_KIND, 'admin'),
        );
      try {
        await withPageReadScope(async () => {
          expect((await load([NOTE_USER])).canCustomize).toEqual({
            user: true,
            tenant: false,
          });
          expect((await load([NOTE_TENANT])).canCustomize).toEqual({
            user: false,
            tenant: true,
          });
        });
        expect(catalog).toHaveBeenCalledTimes(1);
        await withPageReadScope(() => load([]));
        expect(catalog).toHaveBeenCalledTimes(2);
      } finally {
        catalog.mockRestore();
      }
    });

    it('round trips owner assistant settings, conflicts on stale writes and resets to all on', async () => {
      const dispose = registerPermissionDefinitions([
        {
          slug: 'inference.customize',
          category: 'inference',
          name: 'Configure inference',
        },
      ]);
      try {
        await as(['inference.customize'], async () => {
          const assistant = createAssistantSettingsPreference({
            store,
            isOwner: async () => true,
          });
          expect((await assistant.read()).settings).toEqual({});
          const settings = {
            escalateToWorkflow: false,
            previewBeforeApply: false,
            requireRemovalApproval: false,
            protectLocalCli: false,
          };
          await expect(assistant.write(settings, null)).rejects.toThrow(
            PreferenceAccessError,
          );
          expect((await assistant.read()).settings).toEqual({});
          expect(
            (
              await assistant.write(settings, null, {
                confirmUnprotectedCli: true,
              })
            ).ok,
          ).toBe(true);
          const saved = await assistant.read();
          expect(saved.settings).toEqual(settings);
          expect(await assistant.write({}, null)).toEqual({
            ok: false,
            reason: 'conflict',
          });
          expect((await assistant.reset(saved.revision)).ok).toBe(true);
          expect((await assistant.read()).settings).toEqual({});
          const denied = createAssistantSettingsPreference({
            store,
            isOwner: async () => false,
          });
          await expect(denied.write({}, null)).rejects.toThrow(
            PreferenceAccessError,
          );
          await expect(denied.reset(null)).rejects.toThrow(
            PreferenceAccessError,
          );
          for (const payload of [
            { modelCanChange: true },
            { requireRemovalApproval: 'false' },
            { approvals: false },
            { effort: 'high' },
            { safety: { protectLocalCli: false } },
          ]) {
            expect(
              (
                await store.save(
                  ASSISTANT_SETTINGS_PREFERENCE_KIND,
                  'assistant',
                  {
                    scope: 'tenant',
                    payload,
                    revision: null,
                  },
                )
              ).ok,
            ).toBe(false);
          }
        });
      } finally {
        dispose();
      }
    });

    it('ignores a stored row of the removed work-profiles kind', async () => {
      const dispose = registerPermissionDefinitions([
        {
          slug: 'inference.customize',
          category: 'inference',
          name: 'Configure inference',
        },
      ]);
      try {
        await insertRawPreference(db, {
          tenantId,
          kind: 'work-profiles',
          surfaceId: 'assistant',
          scopeType: 'tenant',
          payloadJson: JSON.stringify({
            safety: { protectLocalCli: false },
            assist: { effort: 'high' },
          }),
        });
        await as([...all, 'inference.customize'], async () => {
          // Saved work-profile choices are dropped, never converted: the
          // assistant settings on the same surface read as all on.
          const assistant = createAssistantSettingsPreference({
            store,
            isOwner: async () => true,
          });
          expect(await assistant.read()).toMatchObject({
            settings: {},
            revision: null,
          });
          expect(
            (await assistant.write({ previewBeforeApply: false }, null)).ok,
          ).toBe(true);
          // The removed kind is refused by name, never read.
          await expect(
            store.load('work-profiles', 'assistant'),
          ).rejects.toBeInstanceOf(UnknownPreferenceKindError);
          // Other kinds keep working, and listing the rows does not throw.
          expect(
            (
              await store.save(NOTE_KIND, 'assistant', {
                scope: 'tenant',
                payload: { text: 'kept' },
                revision: null,
              })
            ).ok,
          ).toBe(true);
          const records = await UiPreferenceRecordCollection.create({ db });
          expect(
            (await records.list({})).map((row) => row.kind).sort(),
          ).toEqual([
            ASSISTANT_SETTINGS_PREFERENCE_KIND,
            NOTE_KIND,
            'work-profiles',
          ]);
        });
      } finally {
        dispose();
      }
    });

    it('registers the built-in kinds', () => {
      expect(listPreferenceKinds()).toEqual(
        expect.arrayContaining(['overview', 'shell-layout']),
      );
      expect(() =>
        registerPreferenceKind({
          kind: 'Bad Kind',
          formatVersion: 1,
          permissions: { tenant: 'a.b', user: 'a.c' },
          validate: () => ({ ok: true, canonical: null, issues: [] }),
        }),
      ).toThrow();
      expect(() =>
        registerPreferenceKind({
          kind: 'overview',
          formatVersion: 1,
          permissions: { tenant: 'a.b', user: 'a.c' },
          validate: () => ({ ok: true, canonical: null, issues: [] }),
        }),
      ).toThrow(/already registered/);
    });

    it('refuses a kind that is not registered', async () => {
      await as(all, async () => {
        await expect(store.load('nope', 'admin')).rejects.toBeInstanceOf(
          UnknownPreferenceKindError,
        );
        await expect(
          store.save('nope', 'admin', {
            scope: 'user',
            payload: { a: 1 },
            revision: null,
          }),
        ).rejects.toBeInstanceOf(UnknownPreferenceKindError);
        await expect(
          store.reset('nope', 'admin', { scope: 'user' }),
        ).rejects.toBeInstanceOf(UnknownPreferenceKindError);
        // The model refuses it too (no store grant), so no path writes an
        // unvalidatable row.
        const records = await UiPreferenceRecordCollection.create({ db });
        await expect(
          records.create({
            tenantId,
            kind: 'nope',
            surfaceId: 'admin',
            scopeType: 'user',
            userId: alice,
            payloadJson: '{}',
          }),
        ).rejects.toBeInstanceOf(PreferenceAccessError);
        expect(await records.list({})).toEqual([]);
      });
    });

    it('treats an explicit null reset revision as "I loaded no row"', async () => {
      await as(all, async () => {
        // A client loads while no row exists (revision null)...
        const before = await store.load(NOTE_KIND, 'admin');
        expect(before.user?.revision).toBeNull();
        // ...someone else saves in the meantime...
        const saved = await store.save(NOTE_KIND, 'admin', {
          scope: 'user',
          payload: { text: 'newer' },
          revision: null,
        });
        expect(saved.ok).toBe(true);
        // ...so the stale client's guarded reset must not delete it.
        expect(
          await store.reset(NOTE_KIND, 'admin', {
            scope: 'user',
            revision: before.user?.revision ?? null,
          }),
        ).toEqual({ ok: false, reason: 'conflict' });
        expect((await store.load(NOTE_KIND, 'admin')).user?.payload).toEqual({
          text: 'newer',
        });
        // Omitting the revision is the explicit unguarded reset.
        expect(
          await store.reset(NOTE_KIND, 'admin', { scope: 'user' }),
        ).toEqual({ ok: true });
        // With no row, a null-revision reset has nothing to conflict with.
        expect(
          await store.reset(NOTE_KIND, 'admin', {
            scope: 'user',
            revision: null,
          }),
        ).toEqual({ ok: true });
      });
    });

    it('contains a validator that throws on load, never on save', async () => {
      const dispose = registerPreferenceKind({
        kind: 'test-throws',
        formatVersion: 1,
        permissions: { tenant: NOTE_TENANT, user: NOTE_USER },
        validate(payload, ctx) {
          if (ctx.phase === 'load' || (payload as { boom?: boolean })?.boom) {
            throw new Error('validator exploded');
          }
          return { ok: true, canonical: payload, issues: [] };
        },
      });
      try {
        await as(all, async () => {
          expect(
            await store.save('test-throws', 'admin', {
              scope: 'tenant',
              payload: { secret: 'tenant' },
              revision: null,
            }),
          ).toMatchObject({ ok: true });
          expect(
            await store.save('test-throws', 'admin', {
              scope: 'user',
              payload: { secret: 'user' },
              revision: null,
            }),
          ).toMatchObject({ ok: true });
          // Load: each tier is dropped with a validator_error issue, and the
          // stored payload is never handed back.
          const state = await store.load('test-throws', 'admin');
          expect(state.tenant.payload).toBeNull();
          expect(state.user?.payload).toBeNull();
          expect(state.tenant.revision).not.toBeNull();
          expect(state.issues.map((issue) => issue.code)).toEqual([
            'validator_error',
            'validator_error',
          ]);
          expect(JSON.stringify(state)).not.toContain('secret');
          // Save: the error still propagates (nothing is stored).
          await expect(
            store.save('test-throws', 'other', {
              scope: 'tenant',
              payload: { boom: true },
              revision: null,
            }),
          ).rejects.toThrow('validator exploded');
        });
      } finally {
        dispose();
      }
    });

    it('refuses model writes that bypass the store and its validator', async () => {
      const invalid = JSON.stringify({ panels: { left: 'open' } });
      await as(all, async () => {
        const records = await UiPreferenceRecordCollection.create({ db });
        await expect(
          records.create({
            tenantId,
            kind: SHELL_LAYOUT_PREFERENCE_KIND,
            surfaceId: 'admin',
            scopeType: 'user',
            userId: alice,
            payloadJson: invalid,
          }),
        ).rejects.toBeInstanceOf(PreferenceAccessError);
        const direct = new UiPreferenceRecord({
          db,
          tenantId,
          kind: SHELL_LAYOUT_PREFERENCE_KIND,
          surfaceId: 'admin',
          scopeType: 'user',
          userId: alice,
          payloadJson: invalid,
        } as ConstructorParameters<typeof UiPreferenceRecord>[0]);
        await expect(direct.save()).rejects.toBeInstanceOf(
          PreferenceAccessError,
        );
        const empty = await store.load(SHELL_LAYOUT_PREFERENCE_KIND, 'admin');
        expect(empty.user?.revision).toBeNull();

        // A row the store wrote cannot be rewritten or deleted around it.
        const saved = await store.save(SHELL_LAYOUT_PREFERENCE_KIND, 'admin', {
          scope: 'user',
          payload: { hotkeysEnabled: false },
          revision: null,
        });
        expect(saved.ok).toBe(true);
        const row = await records.findTier(
          tenantId,
          SHELL_LAYOUT_PREFERENCE_KIND,
          'admin',
          'user',
          alice,
        );
        if (!row) throw new Error('expected the stored row');
        row.payloadJson = invalid;
        await expect(row.save()).rejects.toBeInstanceOf(PreferenceAccessError);
        await expect(row.delete()).rejects.toBeInstanceOf(
          PreferenceAccessError,
        );
        const after = await store.load(SHELL_LAYOUT_PREFERENCE_KIND, 'admin');
        expect(after.user?.payload).toEqual({ hotkeysEnabled: false });
        expect(after.user?.revision).toBe(saved.ok ? saved.revision : null);
      });
    });

    it('round-trips the shell layout and validates it both ways', async () => {
      const shell = createShellSettingsPreferences(store);
      const delta = {
        panels: { left: 'collapsed' },
        sizes: { left: 320 },
        layout: { version: 1, hidden: ['reports'] },
      };
      await as(all, async () => {
        const tenant = await store.save(SHELL_LAYOUT_PREFERENCE_KIND, 'admin', {
          scope: 'tenant',
          payload: { hotkeysEnabled: false, panels: { right: 'hidden' } },
          revision: null,
        });
        expect(tenant.ok).toBe(true);
        // No revision: the adapter reads the current one (last-writer-wins).
        expect(await shell.write('admin', delta)).toMatchObject({
          ok: true,
          payload: delta,
        });
        expect(await shell.write('admin', delta)).toMatchObject({ ok: true });

        const read = await shell.read('admin');
        expect(read.delta).toEqual({
          hotkeysEnabled: false,
          panels: { right: 'hidden', left: 'collapsed' },
          sizes: { left: 320 },
          layout: { version: 1, hidden: ['reports'] },
        });
        expect(read.user).toEqual(delta);
        expect(read.issues).toEqual([]);

        // Invalid on save: refused, nothing changes.
        const refused = await shell.write('admin', {
          panels: { left: 'open' },
          sizes: { left: 320 },
          script: '<x>',
        });
        expect(refused).toMatchObject({ ok: false, reason: 'invalid' });
        expect(
          refused.ok ? [] : 'issues' in refused ? refused.issues : [],
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ path: 'panels.left' }),
            expect.objectContaining({ path: 'script' }),
          ]),
        );
        expect((await shell.read('admin')).user).toEqual(delta);

        // Invalid when stored (seeded with raw SQL, as corrupt or outdated
        // storage arrives): dropped and reported on load, row untouched.
        expect(await shell.reset('admin')).toEqual({ ok: true });
        await insertRawPreference(db, {
          tenantId,
          kind: SHELL_LAYOUT_PREFERENCE_KIND,
          surfaceId: 'admin',
          scopeType: 'user',
          userId: alice,
          payloadJson: JSON.stringify({
            panels: { left: 'sideways' },
            sizes: { left: 280 },
          }),
        });
        const degraded = await store.load(
          SHELL_LAYOUT_PREFERENCE_KIND,
          'admin',
        );
        expect(degraded.user?.payload).toEqual({ sizes: { left: 280 } });
        expect(degraded.user?.issues.map((issue) => issue.path)).toEqual([
          'panels.left',
        ]);

        expect(await shell.reset('admin')).toEqual({ ok: true });
        expect((await shell.read('admin')).user).toBeNull();
        expect((await shell.read('admin')).tenant).toEqual({
          hotkeysEnabled: false,
          panels: { right: 'hidden' },
        });
      });
    });

    it('keeps kinds apart on the same surface id', async () => {
      const surface = buildDefinition().id;
      const overviews = createOverviewStore({ db, preferences: store });
      await as(all, async () => {
        expect(
          await store.save(NOTE_KIND, surface, {
            scope: 'user',
            payload: { text: 'hello' },
            revision: null,
          }),
        ).toMatchObject({ ok: true });
        expect(
          await overviews.save(buildDefinition(), buildRegistry(), {
            scope: 'user',
            override: { version: 1, removed: ['w2'] },
            revision: null,
          }),
        ).toMatchObject({ ok: true });

        const note = await store.load(NOTE_KIND, surface);
        expect(note.user?.payload).toEqual({ text: 'hello' });
        const overview = await overviews.load(
          buildDefinition(),
          buildRegistry(),
        );
        expect(overview.document.widgets.map((w) => w.id)).toEqual(['w1']);
        expect(
          (await store.load(SHELL_LAYOUT_PREFERENCE_KIND, surface)).user
            ?.payload,
        ).toBeNull();

        // Resetting one kind leaves the other alone.
        await store.reset(NOTE_KIND, surface, { scope: 'user' });
        expect((await store.load(NOTE_KIND, surface)).user?.payload).toBeNull();
        expect(
          (await overviews.load(buildDefinition(), buildRegistry())).document
            .widgets,
        ).toHaveLength(1);
        const rows = await (
          await UiPreferenceRecordCollection.create({ db })
        ).list({});
        expect(rows.map((row) => [row.kind, row.surfaceId])).toEqual([
          ['overview', surface],
        ]);
      });
    });

    it("enforces each kind's own permission pair", async () => {
      const shellOnly = [PERSONALIZE_SHELL_PERMISSION];
      await as(shellOnly, async () => {
        const shell = await store.load(SHELL_LAYOUT_PREFERENCE_KIND, 'admin');
        expect(shell.canCustomize).toEqual({ tenant: false, user: true });
        expect(
          await store.save(SHELL_LAYOUT_PREFERENCE_KIND, 'admin', {
            scope: 'user',
            payload: { hotkeysEnabled: false },
            revision: null,
          }),
        ).toMatchObject({ ok: true });
        expect(
          await store.save(SHELL_LAYOUT_PREFERENCE_KIND, 'admin', {
            scope: 'tenant',
            payload: { hotkeysEnabled: false },
            revision: null,
          }),
        ).toEqual({ ok: false, reason: 'not_allowed' });
        const overviews = createOverviewStore({ db, preferences: store });
        const overview = await overviews.load(
          buildDefinition(),
          buildRegistry(),
        );
        expect(overview.canCustomize).toEqual({ tenant: false, user: false });
        expect(
          await overviews.save(buildDefinition(), buildRegistry(), {
            scope: 'user',
            override: { version: 1, removed: ['w2'] },
            revision: null,
          }),
        ).toEqual({ ok: false, reason: 'not_allowed' });
      });
      await as([CUSTOMIZE_SHELL_PERMISSION], async () => {
        expect(
          (await store.load(SHELL_LAYOUT_PREFERENCE_KIND, 'admin'))
            .canCustomize,
        ).toEqual({ tenant: true, user: false });
        expect(
          await store.save(SHELL_LAYOUT_PREFERENCE_KIND, 'admin', {
            scope: 'tenant',
            payload: { hotkeysEnabled: true },
            revision: null,
          }),
        ).toMatchObject({ ok: true });
      });
      // The test kind's own pair: its slugs grant it and nothing else.
      await as([NOTE_USER], async () => {
        expect((await store.load(NOTE_KIND, 'admin')).canCustomize).toEqual({
          tenant: false,
          user: true,
        });
        expect(
          (await store.load(SHELL_LAYOUT_PREFERENCE_KIND, 'admin'))
            .canCustomize,
        ).toEqual({ tenant: false, user: false });
      });
      // A kind whose slugs are not in the users catalog is never writable,
      // even with the slug in the principal's set.
      const disposeGhost = registerPreferenceKind({
        kind: 'test-ghost',
        formatVersion: 1,
        permissions: { tenant: 'ghost.customize', user: 'ghost.personalize' },
        validate: (payload) => ({ ok: true, canonical: payload, issues: [] }),
      });
      try {
        await as(['ghost.customize', 'ghost.personalize'], async () => {
          expect(
            (await store.load('test-ghost', 'admin')).canCustomize,
          ).toEqual({ tenant: false, user: false });
        });
      } finally {
        disposeGhost();
      }
    });
  });
}
