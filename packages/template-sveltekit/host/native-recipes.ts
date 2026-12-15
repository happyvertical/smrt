import { createHash, randomUUID } from 'node:crypto';
import { isApprovalOwner } from '@happyvertical/smrt-app-runtime';
import {
  type ApprovedRecipeSurface,
  createRecipeSurfaceMount,
  type RecipeSurfaceComposition,
  type RecipeSurfaceDelegation,
  type RecipeSurfaceProvider,
  recipeTransactionDelegations,
  type SmrtRuntimeLocals,
  type SmrtSvelteKitRuntime,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import { ObjectRegistry, publicSerializerOf } from '@happyvertical/smrt-core';
import {
  coveredModels,
  type EngineCatalog,
  type InstalledRecipeRelationships,
  type RecipeRelationshipSelection,
  type ResolvedRecipeBinding,
  resolveRecipeRelationships,
} from '@happyvertical/smrt-core/cookbook/engine';
import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import { isRuntimeModelEnabled } from '@happyvertical/smrt-core/runtime-exposure';
import type { Cookbook } from '@happyvertical/smrt-types';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { RequestEvent } from '@sveltejs/kit';
import type { createCookbookHostState } from './state.js';

export type NativeRecipeSettings = Record<
  string,
  Record<string, Record<string, unknown>>
>;

/** A static, manifest-verified package registry supplied by the compiled host. */
export interface NativeCookbookRecipeOptions {
  providers: readonly RecipeSurfaceProvider[];
  installed: readonly InstalledRecipeRelationships[];
  authorizeBinding?: (
    candidate: ResolvedRecipeBinding,
    settings: Readonly<Record<string, unknown>>,
  ) => boolean;
  references?: Readonly<
    Record<
      string,
      { labelField: string; permission: string; readFields?: readonly string[] }
    >
  >;
  /** Verify dynamic binding targets using only this tenant's admitted executor. */
  validateBindingSettings?: (input: {
    tenantId: string;
    database: DatabaseInterface;
    binding: ResolvedRecipeBinding;
    settings: Readonly<Record<string, unknown>>;
  }) => boolean | Promise<boolean>;
  /** Qualified models that are read-only outside native operations. */
  readOnlyModels?: readonly string[];
  legacyEffects?: NonNullable<
    Parameters<typeof resolveRecipeRelationships>[0]['legacyEffects']
  >;
}

interface NativeRecipeAuthority {
  operations: readonly ApprovedRecipeSurface[];
  selections: readonly RecipeRelationshipSelection[];
  delegations: readonly RecipeSurfaceDelegation[];
  settings: NativeRecipeSettings;
}

export interface NativeRecipeApproval extends NativeRecipeAuthority {
  id: string;
  actor: string;
  fingerprint: string;
}

type LocalState = Awaited<ReturnType<typeof createCookbookHostState>>;
type ModelRow = { id: string } & Record<
  string,
  string | number | boolean | null
>;

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function own<T>(
  map: Readonly<Record<string, T>> | undefined,
  key: string,
): T | undefined {
  return map && Object.hasOwn(map, key) ? map[key] : undefined;
}

function fingerprint(value: unknown): string {
  return createHash('sha256')
    .update(
      JSON.stringify(value, (_key, entry: unknown) =>
        record(entry)
          ? Object.fromEntries(
              Object.keys(entry)
                .sort()
                .map((key) => [key, entry[key]]),
            )
          : entry,
      ),
    )
    .digest('hex');
}

function caller(locals: object) {
  const { user, tenantId, permissions, principalKind } =
    locals as SmrtRuntimeLocals;
  if (
    !user?.id ||
    !tenantId ||
    (principalKind !== 'human' && principalKind !== 'agent')
  )
    return null;
  return {
    tenantId,
    actor: {
      id: user.id,
      type: principalKind === 'human' ? ('user' as const) : ('agent' as const),
    },
    permissions: [...(permissions ?? [])],
  };
}

/** Attach the native mount to durable approval in the local cookbook row. */
export function createNativeCookbookRecipes(options: {
  runtime: SmrtSvelteKitRuntime;
  installed: NativeCookbookRecipeOptions;
  ready: () => Promise<{ state: LocalState; catalog: EngineCatalog }>;
}) {
  const { runtime, installed } = options;
  const byRecipe = new Map(
    installed.providers.map((provider) => [
      provider.surface.recipeId,
      provider,
    ]),
  );

  async function relationshipInput(
    tenantId: string,
    catalog: EngineCatalog,
    cookbook: Cookbook,
    settings: NativeRecipeSettings,
    database: DatabaseInterface,
  ) {
    const modelIds = [];
    for (const qualifiedName of coveredModels(catalog, cookbook)) {
      const model = ObjectRegistry.getExposureModel(qualifiedName);
      const table =
        model?.qualifiedName === qualifiedName ||
        model?.replacedQualifiedNames?.includes(qualifiedName)
          ? ObjectRegistry.getTableName(qualifiedName)
          : undefined;
      if (table && (await database.tableExists?.(table)))
        modelIds.push(qualifiedName);
    }
    return {
      catalog,
      cookbook,
      installed: installed.installed,
      legacyEffects: installed.legacyEffects,
      scope: {
        tenantId,
        modelIds,
        authorize: (binding: ResolvedRecipeBinding) =>
          installed.authorizeBinding?.(
            binding,
            own(own(settings, binding.consumer.id), binding.binding.id) ?? {},
          ) ?? true,
      },
    };
  }

  function compile(
    input: Awaited<ReturnType<typeof relationshipInput>>,
    settings: NativeRecipeSettings,
    selection: {
      choices?: readonly RecipeRelationshipSelection[];
      selections?: readonly RecipeRelationshipSelection[];
    },
  ) {
    const active = new Set(input.cookbook.recipes);
    const mounted = new Set(input.scope.modelIds);
    const missing = [
      ...new Set(
        input.catalog.recipes
          .filter((recipe) => recipe.relationships && active.has(recipe.id))
          .flatMap((recipe) => recipe.models)
          .filter((id) => !mounted.has(id)),
      ),
    ];
    if (missing.length)
      return {
        ok: false as const,
        diagnostics: missing.map((id) => ({
          code: 'recipe_storage_unavailable',
          message: `Installed recipe storage is unavailable for ${id}.`,
        })),
      };
    const result = resolveRecipeRelationships({ ...input, ...selection });
    if (!result.ok) return result;
    const operations: ApprovedRecipeSurface[] = [];
    for (const offer of result.plan.offers) {
      const { identity } = offer;
      const provider = byRecipe.get(identity.recipeId);
      if (
        !provider ||
        provider.packageName !== identity.packageName ||
        provider.packageVersion !== offer.packageVersion ||
        provider.offerId !== identity.offerId ||
        provider.contractId !== identity.interface ||
        provider.contractVersion !== identity.version ||
        provider.registration !== offer.surface ||
        !provider.operations.length ||
        provider.operations.some(
          (name) => !Object.values(offer.operations).includes(name),
        )
      )
        return {
          ok: false as const,
          diagnostics: [
            {
              code: 'provider_mismatch',
              message:
                'An installed recipe operation surface does not match its package offer.',
            },
          ],
        };
      operations.push({
        recipeId: identity.recipeId,
        packageName: identity.packageName,
        offerId: identity.offerId,
        contractId: identity.interface,
        contractVersion: identity.version,
        operations: [...provider.operations].sort(),
      });
    }
    for (const [recipeId, bindings] of Object.entries(settings))
      for (const bindingId of Object.keys(bindings))
        if (
          !result.plan.bindings.some(
            (entry) =>
              entry.consumer.id === recipeId && entry.binding.id === bindingId,
          )
        )
          return {
            ok: false as const,
            diagnostics: [
              {
                code: 'binding_settings',
                message: 'Settings must belong to a resolved recipe binding.',
              },
            ],
          };
    return {
      ok: true as const,
      bindings: result.plan.bindings,
      offers: result.plan.offers.map(({ identity, packageVersion }) => ({
        ...identity,
        packageVersion,
      })),
      authority: {
        operations,
        selections: result.plan.selections,
        delegations: recipeTransactionDelegations(result.plan),
        settings,
      } satisfies NativeRecipeAuthority,
    };
  }

  async function validSettings(
    database: DatabaseInterface,
    tenantId: string,
    bindings: readonly ResolvedRecipeBinding[],
    settings: NativeRecipeSettings,
  ) {
    if (!installed.validateBindingSettings) return true;
    for (const binding of bindings)
      if (
        !(await installed.validateBindingSettings({
          tenantId,
          database,
          binding,
          settings:
            own(own(settings, binding.consumer.id), binding.binding.id) ?? {},
        }))
      )
        return false;
    return true;
  }

  async function current(tenantId: string, tx?: DatabaseInterface) {
    const { state, catalog } = await options.ready();
    const saved = await state.nativeState(tenantId, tx);
    if (!saved?.approval) return null;
    const { approval, cookbook } = saved;
    const database = tx ?? (await runtime.database());
    if (
      !(await isApprovalOwner(database, {
        id: approval.actor,
        tenantId,
      }))
    )
      return null;
    const input = await relationshipInput(
      tenantId,
      catalog,
      cookbook,
      approval.settings,
      database,
    );
    const verified = compile(input, approval.settings, {
      selections: approval.selections,
    });
    if (
      !verified.ok ||
      fingerprint(verified.authority) !== approval.fingerprint ||
      !(await validSettings(
        database,
        tenantId,
        verified.bindings,
        approval.settings,
      ))
    )
      return null;
    return { approval, input, authority: verified.authority };
  }

  const mount = createRecipeSurfaceMount(runtime, {
    providers: installed.providers,
    approvalFor: async (tenantId, tx) =>
      (await current(tenantId, tx))?.authority.operations ?? null,
    compositionFor: async (
      tenantId,
      tx,
    ): Promise<RecipeSurfaceComposition | null> => {
      const checked = await current(tenantId, tx);
      if (!checked) return null;
      const { input, authority } = checked;
      return {
        relationships: {
          ...input,
          scope: {
            modelIds: input.scope.modelIds,
            authorize: input.scope.authorize,
          },
          selections: authority.selections,
        },
        delegations: authority.delegations,
      };
    },
  });

  const json = (value: unknown, status = 200) =>
    Response.json(value, { status, headers: { 'cache-control': 'no-store' } });

  async function readRows(
    qualifiedName: string,
    locals: object,
  ): Promise<ModelRow[]> {
    const config = own(installed.references, qualifiedName);
    const principal = caller(locals);
    if (!config || !principal?.permissions.includes(config.permission))
      return [];
    const { tenantId } = principal;
    const fields = [
      ...new Set([config.labelField, ...(config.readFields ?? [])]),
    ];
    return runtime.runAsPrincipal(
      {
        id: principal.actor.id,
        tenantId,
        scopes: principal.permissions,
        kind: principal.actor.type === 'user' ? 'human' : 'agent',
      },
      async (bound) => {
        if (
          !bound?.scopes?.includes(config.permission) ||
          !isRuntimeModelEnabled(
            ObjectRegistry.getExposureModel(qualifiedName),
            { surface: 'screen', tenantId },
          )
        )
          return [];
        const { state, catalog } = await options.ready();
        const saved = await state.nativeState(
          tenantId,
          await runtime.database(),
        );
        const model = ObjectRegistry.getExposureModel(qualifiedName);
        if (!saved || !model?.qualifiedName) return [];
        const modelIds = new Set([
          qualifiedName,
          model.qualifiedName,
          ...(model.replacedQualifiedNames ?? []),
        ]);
        const active = new Set(saved.cookbook.recipes);
        const visible = fields.filter(
          (field) =>
            !saved.cookbook.policies.some(
              (policy) =>
                modelIds.has(policy.objectRef) &&
                policy.fieldName === field &&
                policy.visibility === 'hidden',
            ) &&
            !catalog.recipes.some(
              (recipe) =>
                active.has(recipe.id) &&
                [...modelIds].some(
                  (id) =>
                    own(own(recipe.options, id)?.fields, field)?.visibility ===
                    'hidden',
                ),
            ),
        );
        const collection = await runtime.getCollection(qualifiedName);
        const rows = await collection.list({ limit: 50 });
        return rows.flatMap((row) => {
          const entity = row as unknown as Record<string, unknown>;
          if (entity.tenantId !== tenantId || typeof row.id !== 'string')
            return [];
          const values = publicSerializerOf(row)?.({
            permissions: bound.scopes,
          });
          if (!record(values)) return [];
          const projection: Record<string, string | number | boolean | null> =
            {};
          for (const field of visible) {
            if (field === 'id' || Object.hasOwn(Object.prototype, field))
              continue;
            const value = own(values, field);
            if (
              value === null ||
              typeof value === 'string' ||
              typeof value === 'number' ||
              typeof value === 'boolean'
            )
              projection[field] = value;
          }
          return [{ ...projection, id: row.id }];
        });
      },
    );
  }

  return {
    ...mount,
    async definitions(locals: object) {
      const allowed = await mount.allowed(locals);
      return installed.providers.flatMap(({ surface }) => {
        const names = own(allowed, surface.recipeId);
        return names?.length
          ? [
              {
                recipeId: surface.recipeId,
                operations: surface.operations.filter((entry) =>
                  names.includes(entry.name),
                ),
              },
            ]
          : [];
      });
    },
    async bindingSettings(
      tenantId: string,
      recipeId: string,
      bindingId: string,
      tx?: DatabaseInterface,
    ) {
      const checked = await current(tenantId, tx);
      const settings = own(
        own(checked?.authority.settings, recipeId),
        bindingId,
      );
      if (!settings)
        throw new OperationError(
          'unavailable',
          'No approved settings for this recipe binding.',
        );
      return settings;
    },
    async references(qualifiedName: string, locals: object) {
      const projection = own(installed.references, qualifiedName);
      if (!projection) return [];
      return (await readRows(qualifiedName, locals)).flatMap((row) => {
        const label = row[projection.labelField];
        return typeof label === 'string' ? [{ id: row.id, label }] : [];
      });
    },
    modelRows: readRows,
    async approval(event: RequestEvent) {
      const principal = caller(event.locals);
      if (principal?.actor.type !== 'user')
        return json({ code: 'not_allowed' }, 403);
      const { tenantId, actor } = principal;
      const sessionId = event.cookies.get(runtime.sessionCookie.name);
      const local = await runtime.localRuntime();
      const session = sessionId ? await local.restoreSession(sessionId) : null;
      if (
        !session ||
        session.user.id !== actor.id ||
        session.tenantId !== tenantId ||
        session.parent ||
        session.permissionCeiling !== null ||
        !['local-bootstrap', 'password', 'passkey'].includes(
          session.authMethod ?? '',
        )
      )
        return json({ code: 'not_allowed' }, 403);
      const db = await runtime.database();
      const owner = (tx: DatabaseInterface) =>
        isApprovalOwner(tx, { id: actor.id, tenantId });
      if (!(await owner(db))) return json({ code: 'not_allowed' }, 403);
      const { state, catalog } = await options.ready();
      const saved = await state.nativeState(tenantId);
      if (!saved) return json({ code: 'not_found' }, 404);
      const { revision, cookbook } = saved;
      const active = async () => (await current(tenantId))?.approval ?? null;
      if (event.request.method === 'GET') {
        const approval = await active();
        return json({
          revision,
          active: approval,
          needsReview: !!saved.approval && !approval,
          savedApprovalId: saved.approval?.id ?? null,
        });
      }
      if (event.request.method !== 'POST')
        return json({ code: 'method_not_allowed' }, 405);
      if (event.request.headers.get('origin') !== event.url.origin)
        return json({ code: 'invalid_origin' }, 403);
      if (
        event.request.headers.get('content-type')?.split(';')[0].trim() !==
        'application/json'
      )
        return json({ code: 'invalid_request' }, 415);

      try {
        const text = await event.request.text();
        if (text.length > 65_536) return json({ code: 'invalid_request' }, 413);
        const body: unknown = JSON.parse(text);
        if (!record(body)) return json({ code: 'invalid_request' }, 400);
        const expectedId = saved.approval?.id ?? null;
        if (body.action === 'revoke') {
          const revoked =
            expectedId &&
            body.id === expectedId &&
            (await state.saveNativeApproval(
              tenantId,
              { actor: actor.id, revision, expectedId },
              null,
              owner,
            ));
          return revoked
            ? json({ revision, active: null })
            : json({ code: 'approval_changed' }, 409);
        }
        if (body.action !== 'preview' && body.action !== 'approve')
          return json({ code: 'invalid_request' }, 400);
        const settings = body.settings ?? {};
        if (
          !record(settings) ||
          !Object.values(settings).every(
            (slots) => record(slots) && Object.values(slots).every(record),
          ) ||
          (body.choices !== undefined && !Array.isArray(body.choices))
        )
          return json({ code: 'invalid_request' }, 400);
        const input = await relationshipInput(
          tenantId,
          catalog,
          cookbook,
          settings as NativeRecipeSettings,
          db,
        );
        const proposal = compile(input, settings as NativeRecipeSettings, {
          choices: body.choices as RecipeRelationshipSelection[] | undefined,
        });
        if (!proposal.ok)
          return json({ revision, diagnostics: proposal.diagnostics }, 422);
        const approval = proposal.authority;
        if (
          !(await validSettings(
            db,
            tenantId,
            proposal.bindings,
            approval.settings,
          ))
        )
          return json(
            {
              revision,
              diagnostics: [
                {
                  code: 'binding_settings',
                  message:
                    'A binding setting does not resolve in the active tenant.',
                },
              ],
            },
            422,
          );
        const approvalFingerprint = fingerprint(approval);
        const digest = fingerprint({
          revision,
          actor: actor.id,
          tenantId,
          expectedId,
          approvalFingerprint,
        });
        if (body.action === 'preview')
          return json({
            revision,
            digest,
            approval,
            offers: proposal.offers,
            active: await active(),
          });
        if (body.digest !== digest || body.revision !== revision)
          return json({ code: 'approval_changed' }, 409);
        const approved = {
          ...approval,
          id: randomUUID(),
          actor: actor.id,
          fingerprint: approvalFingerprint,
        };
        const committed = await state.saveNativeApproval(
          tenantId,
          { actor: actor.id, revision, expectedId },
          approved,
          async (tx) => {
            if (!(await owner(tx))) return false;
            const verified = compile(
              await relationshipInput(
                tenantId,
                catalog,
                cookbook,
                approval.settings,
                tx,
              ),
              approval.settings,
              { selections: approval.selections },
            );
            return (
              verified.ok &&
              fingerprint(verified.authority) === approvalFingerprint &&
              (await validSettings(
                tx,
                tenantId,
                verified.bindings,
                approval.settings,
              ))
            );
          },
        );
        return committed
          ? json({ revision, active: approved })
          : json({ code: 'approval_changed' }, 409);
      } catch {
        return json({ code: 'invalid_request' }, 400);
      }
    },
  };
}
