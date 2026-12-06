import { createHash } from 'node:crypto';
import {
  field,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import {
  type TenantGuestGrantActor,
  TenantGuestGrantService,
} from '@happyvertical/smrt-users';
import { postgresPrincipalSettings } from '@happyvertical/smrt-users/postgres-settings';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  type AppDefinition,
  EngineError,
  recipeModelFor,
  tableFor,
  visible,
} from '../../engine/index.ts';
import { getGuestBaseDb, getShellDb, shellProfile } from '../server/host.ts';
import { sharedTableModels } from '../server/model-access.ts';
import { assertOwner } from '../server/owner.ts';
import {
  isPostgresHandle,
  wrapTransactionDb,
} from '../server/shell-tenancy.ts';
import { ShellVersionStore } from '../server/version-store.ts';

const IDENTIFIER = /^[a-z][a-z0-9]{0,39}(?:[A-Z][a-z0-9]{1,39})*$/;

const PROTECTED_GUEST_FIELDS = new Set([
  'id',
  'slug',
  'context',
  'tenant',
  'tenantid',
  'tenant_id',
  'owner',
  'ownerid',
  'owner_id',
  'userid',
  'user_id',
  'createdby',
  'created_by',
  'updatedby',
  'updated_by',
  'createdat',
  'created_at',
  'updatedat',
  'updated_at',
  'deletedat',
  'deleted_at',
  'profileid',
  'profile_id',
  'actorid',
  'actor_id',
  'actorkind',
  'actor_kind',
]);

export function isProtectedGuestFieldName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    PROTECTED_GUEST_FIELDS.has(lower) ||
    lower.startsWith('_') ||
    lower.startsWith('smrt_') ||
    lower.startsWith('sync_')
  );
}

/** Deterministic UUID v5-layout id for one (tenant, model) guest config row. */
export function guestModelConfigId(tenantId: string, model: string): string {
  const h = createHash('sha256')
    .update(`smrt-guest-model-config\0${tenantId}\0${model}`)
    .digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

const guestModelRestrictions = {
  unknown: 'unknown model',
  shared_table:
    'Shares its table with another kind of record, so it cannot be shared publicly.',
  profile: 'Built-in profile records cannot be shared publicly.',
};
export type GuestModelRestriction = keyof typeof guestModelRestrictions;
export type GuestFieldRestriction = 'system' | 'calculated' | 'reference';

/**
 * Why a model of `def` cannot be opened to guests, or `null` when it can.
 * Shared-table models and shipped recipe subclasses (`Profile`, STI) stay closed.
 */
export function guestModelRestriction(
  def: AppDefinition,
  model: string,
): { code: GuestModelRestriction; reason: string } | null {
  const md = Object.hasOwn(def.models, model) ? def.models[model] : undefined;
  const code = !md
    ? 'unknown'
    : sharedTableModels(def).has(model)
      ? 'shared_table'
      : md.extends || recipeModelFor(model, md)
        ? 'profile'
        : null;
  return code ? { code, reason: guestModelRestrictions[code] } : null;
}

export function guestModelIneligibleReason(
  def: AppDefinition,
  model: string,
): string | null {
  return guestModelRestriction(def, model)?.reason ?? null;
}

export interface GuestFieldEligibility {
  name: string;
  label: string;
  required: boolean;
  eligible: boolean;
  reason?: string;
  reasonCode?: GuestFieldRestriction;
}

/** Per-field public-submission eligibility for one model of `def`. */
export function guestFieldsForModel(
  def: AppDefinition,
  model: string,
): GuestFieldEligibility[] {
  const md = Object.hasOwn(def.models, model) ? def.models[model] : undefined;
  if (!md) return [];
  const fields = visible(md.fields);
  return Object.entries(fields).map(([name, fd]) => {
    const label = fd.label ?? name;
    const required = fd.required === true && !fd.calculated;
    if (isProtectedGuestFieldName(name) || !IDENTIFIER.test(name))
      return {
        name,
        label,
        required,
        eligible: false,
        reason: 'System field',
        reasonCode: 'system',
      };
    if (fd.calculated)
      return {
        name,
        label,
        required: false,
        eligible: false,
        reason: 'Calculated field (read-only)',
        reasonCode: 'calculated',
      };
    if (fd.type === 'reference' || fd.ref)
      return {
        name,
        label,
        required,
        eligible: false,
        reason: 'Links to another record',
        reasonCode: 'reference',
      };
    return { name, label, required, eligible: true };
  });
}

/**
 * Validate `allowedFields` against `def.models[model]`. Returns deduplicated
 * field names, or throws a typed `EngineError` (`invalid` -> 400, `refused` -> 409).
 */
export function validateGuestAllowedFields(
  def: AppDefinition,
  model: string,
  rawFields: unknown,
): string[] {
  const ineligible = guestModelIneligibleReason(def, model);
  if (ineligible) throw new EngineError(ineligible, 'refused');
  if (!Array.isArray(rawFields) || rawFields.length === 0)
    throw new EngineError(
      `choose at least one field guests may fill in on '${model}'`,
      'invalid',
    );
  const md = def.models[model];
  const ownVisible = visible(md.fields);
  for (const [f, fd] of Object.entries(ownVisible)) {
    if (fd.required && !fd.calculated && (fd.type === 'reference' || fd.ref))
      throw new EngineError(
        `'${model}' requires '${fd.label ?? f}', which links to another record and cannot be filled in by guests`,
        'refused',
      );
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawFields) {
    if (typeof raw !== 'string' || !IDENTIFIER.test(raw))
      throw new EngineError(
        `invalid guest field name '${String(raw).slice(0, 64)}'`,
        'invalid',
      );
    if (isProtectedGuestFieldName(raw))
      throw new EngineError(
        `field '${raw}' is system-owned and cannot be set by guests`,
        'invalid',
      );
    if (!Object.hasOwn(ownVisible, raw))
      throw new EngineError(
        `'${model}' has no visible field '${raw}'`,
        'invalid',
      );
    const fd = ownVisible[raw];
    if (fd.calculated)
      throw new EngineError(
        `field '${raw}' is calculated and cannot be set by guests`,
        'invalid',
      );
    if (fd.type === 'reference' || fd.ref)
      throw new EngineError(
        `field '${raw}' links to another record and cannot be set by guests`,
        'invalid',
      );
    if (!seen.has(raw)) {
      seen.add(raw);
      out.push(raw);
    }
  }
  for (const [f, fd] of Object.entries(ownVisible)) {
    if (fd.required && !fd.calculated && !seen.has(f))
      throw new EngineError(
        `required field '${fd.label ?? f}' must be included in public submission fields for '${model}'`,
        'invalid',
      );
  }
  return out;
}

function ownerGrantActor(ownerId: string): TenantGuestGrantActor {
  return {
    userId: ownerId,
    permissionSet: [
      'tenantguestgrants.create',
      'tenantguestgrants.delete',
      'tenantguestgrants.read',
    ],
  };
}

/**
 * Run `fn` with a `TenantGuestGrantService` bound to the owner's tenant and
 * `tenantguestgrants.*` + `tenants.read` RLS settings when running on cloud
 * PostgreSQL (so `smrt-users` table policies, when enabled, admit the owner).
 */
async function withOwnerGrantService<T>(
  owner: { id: string; tenantId: string },
  shellDb: DatabaseInterface,
  fn: (
    service: TenantGuestGrantService,
    actor: TenantGuestGrantActor,
  ) => Promise<T>,
): Promise<T> {
  const actor = ownerGrantActor(owner.id);
  if ((await shellProfile()) === 'cloud') {
    const baseDb = await getGuestBaseDb();
    if (isPostgresHandle(baseDb) && typeof baseDb.transaction === 'function') {
      return baseDb.transaction(async (tx) => {
        const settings = postgresPrincipalSettings({
          tenantId: owner.tenantId,
          userId: owner.id,
          session: null,
          sessionId: null,
          permissions: [
            'tenants.read',
            'tenantguestgrants.create',
            'tenantguestgrants.delete',
            'tenantguestgrants.read',
          ],
          superAdminBypass: false,
          systemContext: false,
        });
        for (const [name, value] of settings) {
          await tx.query('SELECT set_config(?, ?, true)', [name, value]);
        }
        return fn(
          new TenantGuestGrantService({ db: wrapTransactionDb(baseDb, tx) }),
          actor,
        );
      });
    }
  }
  return fn(new TenantGuestGrantService({ db: shellDb }), actor);
}

function parseFieldList(raw: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) &&
      parsed.every((item): item is string => typeof item === 'string')
      ? parsed
      : [];
  } catch {
    return [];
  }
}

/**
 * Shell-side metadata for per-model public (guest) access (#5197 G2).
 *
 * The underlying permission grants (`<table>.read`, `<table>.create`) live in
 * `smrt-users`'s `tenant_guest_grants` via `TenantGuestGrantService`; this
 * table holds the shell's model creation stamp (`modelStamp`, so a recreated
 * model never inherits an old guest grant) and the owner's chosen
 * `allowedFields` for public submissions ("contact form").
 */
@smrt({
  tableName: 'guest_model_configs',
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['id'],
  tenantScoped: { mode: 'optional' },
})
export class GuestModelConfig extends SmrtObject {
  declare tenantId?: string | null;

  @field({ type: 'text', required: true, requiredFor: 'identity' })
  modelName: string = '';

  @field({ type: 'text', required: true, requiredFor: 'identity' })
  modelStamp: string = '';

  /** Guarded JSON array of field names (`getAllowedFields` / `setAllowedFields`). */
  @field({ type: 'text' })
  allowedFields: string = '[]';

  @field({ type: 'text' })
  grantedBy: string = '';

  getAllowedFields(): string[] {
    return parseFieldList(this.allowedFields);
  }

  setAllowedFields(fields: readonly string[]): void {
    this.allowedFields = JSON.stringify([...fields]);
  }

  private static async upsertConfig(
    configs: GuestModelConfigCollection,
    input: {
      tenantId: string;
      model: string;
      stamp: string;
      allowedFields?: readonly string[];
      grantedBy: string;
    },
  ): Promise<void> {
    const id = guestModelConfigId(input.tenantId, input.model);
    const updateExisting = async (): Promise<boolean> => {
      const [row] = await configs.list({ where: { id }, limit: 1 });
      if (!row) return false;
      // If the model was recreated (stamp changed), do not carry old allowedFields
      // unless this write explicitly supplies new ones.
      if (row.modelStamp !== input.stamp && input.allowedFields === undefined)
        row.setAllowedFields([]);
      row.modelStamp = input.stamp;
      if (input.allowedFields !== undefined)
        row.setAllowedFields(input.allowedFields);
      row.grantedBy = input.grantedBy;
      await row.save();
      return true;
    };
    if (!(await updateExisting())) {
      try {
        const created = await configs.create({
          id,
          tenantId: input.tenantId,
          modelName: input.model,
          modelStamp: input.stamp,
          allowedFields: JSON.stringify([...(input.allowedFields ?? [])]),
          grantedBy: input.grantedBy,
        });
        await created.save();
      } catch (error) {
        if (!(await updateExisting())) throw error;
      }
    }
  }

  private static async pruneIfUnused(
    configs: GuestModelConfigCollection,
    service: TenantGuestGrantService,
    tenantId: string,
    actor: TenantGuestGrantActor,
    model: string,
    table: string,
  ): Promise<void> {
    const remaining = new Set(
      (await service.list(tenantId, actor)).map((g) => g.permissionSlug ?? ''),
    );
    if (!remaining.has(`${table}.read`) && !remaining.has(`${table}.create`)) {
      const id = guestModelConfigId(tenantId, model);
      const [row] = await configs.list({ where: { id }, limit: 1 });
      if (row) await row.delete();
    }
  }

  /** Owner only: toggle public visibility (`<table>.read`) on `model`. */
  static async setPublicRead(model: string, allowed: boolean): Promise<void> {
    const owner = await assertOwner();
    const db = await getShellDb();
    const { def, stamps } = await new ShellVersionStore(
      db,
      owner.tenantId,
    ).modelStamps();
    const stamp = stamps.get(model);
    if (!def || !stamp || !Object.hasOwn(def.models, model))
      throw new Error(`there is no model '${model}'`);
    const ineligible = guestModelIneligibleReason(def, model);
    if (ineligible) throw new EngineError(ineligible, 'refused');
    const table = tableFor(model, def.models[model]);
    const configs = await GuestModelConfigCollection.create({ db });
    if (allowed) {
      await GuestModelConfig.upsertConfig(configs, {
        tenantId: owner.tenantId,
        model,
        stamp,
        grantedBy: owner.id,
      });
      await withOwnerGrantService(owner, db, (service, actor) =>
        service.grant(owner.tenantId, `${table}.read`, actor),
      );
    } else {
      await withOwnerGrantService(owner, db, async (service, actor) => {
        await service.revoke(owner.tenantId, `${table}.read`, actor);
        await GuestModelConfig.pruneIfUnused(
          configs,
          service,
          owner.tenantId,
          actor,
          model,
          table,
        );
      });
    }
  }

  /** Owner only: toggle public submissions (`<table>.create` + `allowedFields`) on `model`. */
  static async setPublicCreate(
    model: string,
    allowed: boolean,
    rawFields?: unknown,
  ): Promise<void> {
    const owner = await assertOwner();
    const db = await getShellDb();
    const { def, stamps } = await new ShellVersionStore(
      db,
      owner.tenantId,
    ).modelStamps();
    const stamp = stamps.get(model);
    if (!def || !stamp || !Object.hasOwn(def.models, model))
      throw new Error(`there is no model '${model}'`);
    const ineligible = guestModelIneligibleReason(def, model);
    if (ineligible) throw new EngineError(ineligible, 'refused');
    const table = tableFor(model, def.models[model]);
    const configs = await GuestModelConfigCollection.create({ db });
    if (allowed) {
      const fields = validateGuestAllowedFields(def, model, rawFields);
      await GuestModelConfig.upsertConfig(configs, {
        tenantId: owner.tenantId,
        model,
        stamp,
        allowedFields: fields,
        grantedBy: owner.id,
      });
      await withOwnerGrantService(owner, db, (service, actor) =>
        service.grant(owner.tenantId, `${table}.create`, actor),
      );
    } else {
      const id = guestModelConfigId(owner.tenantId, model);
      const [row] = await configs.list({ where: { id }, limit: 1 });
      if (row) {
        row.setAllowedFields([]);
        await row.save();
      }
      await withOwnerGrantService(owner, db, async (service, actor) => {
        await service.revoke(owner.tenantId, `${table}.create`, actor);
        await GuestModelConfig.pruneIfUnused(
          configs,
          service,
          owner.tenantId,
          actor,
          model,
          table,
        );
      });
    }
  }

  /**
   * Owner only: active per-model guest state (cross-checked against
   * `TenantGuestGrantService`, current `modelStamps`, and field validity).
   */
  static async overview(): Promise<
    Map<string, { read: boolean; create: boolean; allowedFields: string[] }>
  > {
    const owner = await assertOwner();
    const db = await getShellDb();
    const { def, stamps } = await new ShellVersionStore(
      db,
      owner.tenantId,
    ).modelStamps();
    const out = new Map<
      string,
      { read: boolean; create: boolean; allowedFields: string[] }
    >();
    if (!def) return out;
    const slugs = new Set(
      (
        await withOwnerGrantService(owner, db, (service, actor) =>
          service.list(owner.tenantId, actor),
        )
      ).map((g) => g.permissionSlug ?? ''),
    );
    const configs = await (
      await GuestModelConfigCollection.create({ db })
    ).list({ limit: 10000 });
    const byModel = new Map<string, GuestModelConfig>();
    for (const c of configs)
      if (c.tenantId === owner.tenantId) byModel.set(c.modelName, c);
    for (const [model, md] of Object.entries(def.models)) {
      if (guestModelIneligibleReason(def, model) !== null) continue;
      const cfg = byModel.get(model);
      if (!cfg || cfg.modelStamp !== stamps.get(model)) continue;
      const table = tableFor(model, md);
      const read = slugs.has(`${table}.read`);
      let allowedFields: string[] = [];
      let create = false;
      if (slugs.has(`${table}.create`)) {
        try {
          allowedFields = validateGuestAllowedFields(
            def,
            model,
            cfg.getAllowedFields(),
          );
          create = true;
        } catch {
          allowedFields = [];
          create = false;
        }
      }
      if (read || create) out.set(model, { read, create, allowedFields });
    }
    return out;
  }
}

export class GuestModelConfigCollection extends SmrtCollection<GuestModelConfig> {
  static readonly _itemClass = GuestModelConfig;
}
