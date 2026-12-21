// Read-only MCP view of the managed local model, plus a "propose" that only
// points the owner at Settings. Download, license acceptance and "use this
// model" are deliberately UI-only (agents/ui-api-mcp-parity.md): they need the
// same-origin REST POST with a one-time offer the owner was shown, which no
// model-driven caller holds. Nothing here may reach `install`,
// `acknowledgeLicense`, `activate`, `cancel` or `select`; the control is
// narrowed to `list`/`status` and `invariants.test.ts` pins the source.

import type { McpAppPrincipal } from '@happyvertical/smrt-app-mcp';
import {
  desktopManagedLocalModel,
  type PackBlockedReason,
  packBlockedFor,
} from '@happyvertical/smrt-desktop/managed-local-model';
import { CUSTOMIZE_INFERENCE_PERMISSION } from '@happyvertical/smrt-inference/server';
import { shellProfile } from './host.ts';
import { HttpError } from './http.ts';
import {
  managedLocalChoice,
  privilegedDesktopOrigin,
  sameManagedLocalChoice,
} from './managed-local-model.ts';
import { type Principal, requireOwner } from './owner.ts';

export const MANAGED_MODEL_STATUS_TOOL = 'managed_model_status';
export const MANAGED_MODEL_PROPOSE_TOOL = 'managed_model_propose';
export const MANAGED_MODEL_SETTINGS_HREF = '/settings/assistant';

export function isManagedModelTool(name: string): boolean {
  return (
    name === MANAGED_MODEL_STATUS_TOOL || name === MANAGED_MODEL_PROPOSE_TOOL
  );
}

/** Bearer clients need the inference grant as well as live ownership. */
export function allowsManagedModelMcp(principal: McpAppPrincipal): boolean {
  return (
    principal.kind === 'human' &&
    (!principal.identity ||
      principal.scopes?.includes(CUSTOMIZE_INFERENCE_PERMISSION) === true)
  );
}

export interface ManagedModelView {
  id: string;
  label: string;
  /** The pack's published download size; never hardware figures. */
  downloadBytes: number;
  state: string;
  selected: boolean;
  blockedReason?: PackBlockedReason;
}

export type ManagedModelStatus =
  | { status: 'ok'; models: ManagedModelView[]; settingsHref: string }
  | {
      status: 'desktop-required' | 'unavailable';
      models: [];
      settingsHref: string;
    };

export const managedModelMcpTools = [
  {
    name: MANAGED_MODEL_STATUS_TOOL,
    description:
      'Read the on-device models: name, download size, readiness, whether one is in use, and why one cannot be offered. Read-only; downloading and switching happen in Settings.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    side: 'shell',
    risky: false,
  },
  {
    name: MANAGED_MODEL_PROPOSE_TOOL,
    description:
      'Point the owner to Settings, Assistant to review a named on-device model. Changes nothing: only the owner can accept its license, download it or switch to it.',
    inputSchema: {
      type: 'object',
      properties: { model: { type: 'string', maxLength: 100 } },
      required: ['model'],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    side: 'shell',
    risky: false,
  },
] as const;

export async function managedModelStatus(
  owner: Principal,
): Promise<ManagedModelStatus> {
  await requireOwner(owner);
  const settingsHref = MANAGED_MODEL_SETTINGS_HREF;
  const control = desktopManagedLocalModel();
  if (
    (await shellProfile()) !== 'local' ||
    !control ||
    !privilegedDesktopOrigin()
  )
    return { status: 'desktop-required', models: [], settingsHref };
  try {
    const packs = control.list
      ? await control.list()
      : [{ availability: await control.status() }];
    const chosen = await managedLocalChoice(owner);
    const models = packs.map(({ availability }): ManagedModelView => {
      const blockedReason = packBlockedFor(availability, control);
      return {
        id: availability.target.id,
        label: availability.target.label,
        downloadBytes: availability.model.expectedBytes,
        state: availability.readiness.state,
        selected: sameManagedLocalChoice(
          chosen,
          availability.target.id,
          availability.model.revision,
        ),
        ...(blockedReason ? { blockedReason } : {}),
      };
    });
    return { status: 'ok', models, settingsHref };
  } catch {
    return { status: 'unavailable', models: [], settingsHref };
  }
}

/** Validates the name against the live list and returns where to review it. */
export async function proposeManagedModel(
  owner: Principal,
  args: Record<string, unknown>,
) {
  const keys = Object.keys(args);
  if (
    keys.length !== 1 ||
    keys[0] !== 'model' ||
    typeof args.model !== 'string'
  )
    throw new HttpError(400, 'Invalid managed model input.');
  const current = await managedModelStatus(owner);
  if (current.status !== 'ok') return current;
  const model = current.models.find((entry) => entry.id === args.model);
  if (!model)
    throw new HttpError(409, 'Choose one of the listed on-device models.');
  return {
    status: 'review-in-settings' as const,
    model,
    settingsHref: current.settingsHref,
    message:
      'Open Settings, Assistant to review this model. Only the owner can accept its license, download it or switch to it.',
  };
}
