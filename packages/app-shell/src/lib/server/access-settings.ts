// The owner's view and control of staff and public (guest) access per model,
// plus the per-tenant cross-site origin allow-list (#5197).
import { EngineError } from '../../engine/index.ts';
import {
  type GuestFieldEligibility,
  GuestModelConfig,
  type GuestModelRestriction,
  guestFieldsForModel,
  guestModelRestriction,
} from '../objects/GuestModelConfig.ts';
import { ModelAccessGrant } from '../objects/ModelAccessGrant.ts';
import { TenantAllowedOrigin } from '../objects/TenantAllowedOrigin.ts';
import { isGuestHostingAvailable } from './guest-access.ts';
import { hostFor } from './host.ts';
import { HttpError } from './http.ts';
import { sharedTableModels } from './model-access.ts';

export interface GuestModelAccessView {
  grantable: boolean;
  reason?: string;
  reasonCode?: GuestModelRestriction;
  read: boolean;
  create: boolean;
  allowedFields: string[];
  fields: GuestFieldEligibility[];
}

export interface ModelAccessRow {
  model: string;
  label: string;
  /** False when the model shares its table with another model: it stays closed. */
  grantable: boolean;
  read: boolean;
  create: boolean;
  update: boolean;
  guest: GuestModelAccessView;
}

export interface AccessSettingsState {
  models: ModelAccessRow[];
  guestHosted: boolean;
  allowedOrigins: string[];
}

/** Every model of the live app with what staff and guests may do with it now. Owner only. */
export async function accessOverview(): Promise<ModelAccessRow[]> {
  const [grants, guestState, host] = await Promise.all([
    ModelAccessGrant.list(),
    GuestModelConfig.overview(),
    hostFor('live'),
  ]);
  const shared = sharedTableModels(host.def);
  const held = new Set(grants.map((g) => `${g.model}:${g.action}`));
  return Object.entries(host.describe().models).map(([model, info]) => {
    const ineligible = guestModelRestriction(host.def, model);
    const activeGuest = guestState.get(model);
    return {
      model,
      label: info.label,
      grantable: !shared.has(model),
      read: held.has(`${model}:read`),
      create: held.has(`${model}:create`),
      update: held.has(`${model}:update`),
      guest: {
        grantable: ineligible === null,
        ...(ineligible
          ? { reason: ineligible.reason, reasonCode: ineligible.code }
          : {}),
        read: activeGuest?.read ?? false,
        create: activeGuest?.create ?? false,
        allowedFields: activeGuest?.allowedFields ?? [],
        fields: ineligible === null ? guestFieldsForModel(host.def, model) : [],
      },
    };
  });
}

/** Full owner access-settings payload (`models`, `guestHosted`, `allowedOrigins`). */
export async function accessSettingsState(): Promise<AccessSettingsState> {
  const [models, guestHosted, allowedOrigins] = await Promise.all([
    accessOverview(),
    isGuestHostingAvailable(),
    TenantAllowedOrigin.list(),
  ]);
  return { models, guestHosted, allowedOrigins };
}

/**
 * Allow (`allowed` true) or take back one staff action on one model, then
 * return the refreshed overview.
 */
export async function setAccess(
  model: string,
  action: string,
  allowed: boolean,
): Promise<ModelAccessRow[]> {
  const host = await hostFor('live');
  if (!Object.hasOwn(host.def.models, model))
    throw new HttpError(404, `This app has no "${model.slice(0, 64)}" model.`);
  if (allowed) await ModelAccessGrant.grant(model, action);
  else await ModelAccessGrant.revoke(model, action);
  return accessOverview();
}

/**
 * Allow or revoke public (guest) `read` or `create` on one model, then return
 * the refreshed access settings state.
 */
export async function setGuestAccess(
  model: string,
  action: string,
  allowed: boolean,
  allowedFields?: unknown,
): Promise<AccessSettingsState> {
  const host = await hostFor('live');
  if (!Object.hasOwn(host.def.models, model))
    throw new HttpError(404, `This app has no "${model.slice(0, 64)}" model.`);
  if (action === 'read') {
    if (allowedFields !== undefined)
      throw new HttpError(400, 'allowedFields applies only to guest create');
    await GuestModelConfig.setPublicRead(model, allowed);
  } else if (action === 'create') {
    await GuestModelConfig.setPublicCreate(model, allowed, allowedFields);
  } else {
    throw new EngineError(
      `guests can only be granted 'read' or 'create' (got '${action.slice(0, 64)}')`,
      'refused',
    );
  }
  return accessSettingsState();
}

/** Replace the tenant's allow-listed cross-site origins, then return refreshed state. */
export async function setAllowedOrigins(
  origins: unknown,
): Promise<AccessSettingsState> {
  await TenantAllowedOrigin.replaceAll(origins);
  return accessSettingsState();
}
