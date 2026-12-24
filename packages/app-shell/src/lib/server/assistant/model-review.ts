import { randomUUID } from 'node:crypto';
import {
  CUSTOMIZE_INFERENCE_PERMISSION,
  type InferenceControllerSession,
  inferenceTargetRef,
  isAllowedByList,
} from '@happyvertical/smrt-inference/server';
import {
  modelReviewHref,
  PROPOSE_MODEL_TOOL,
  INFERENCE_SETTINGS_HREF as SETTINGS_HREF,
} from '../../assistant/model-review.ts';
import { isDesktopWrapper } from '../desktop.ts';
import { shellProfile } from '../host.ts';
import { HttpError } from '../http.ts';
import {
  ownerSession,
  shellInference,
  shellInferenceController,
} from '../inference.ts';
import {
  inferenceSettingsGeneration,
  noteInferenceSettingsChange,
  withInferenceSettingsGate,
} from '../inference-settings-gate.ts';
import { isOwner, type Principal, runAs } from '../owner.ts';
import type { CallScope } from '../target.ts';
import { AssistantNotConfiguredError, resolveApiTarget } from './config.ts';
import { assistantEngine } from './engine.ts';

const LIFETIME_MS = 10 * 60_000;
const MAX_OPEN_PROPOSALS = 32;
const MODEL_ID = /^[a-zA-Z0-9][a-zA-Z0-9._/:@+-]{0,127}$/;
const TIERS = ['cheap', 'good', 'great', 'best'] as const;

type Tier = (typeof TIERS)[number];
type Scope = 'app' | 'tenant';
type Current = {
  tier: Tier;
  provider: string | null;
  model: string | null;
  provenance:
    | 'owner-key'
    | 'local-connection'
    | 'configured'
    | 'app-tier'
    | 'tenant-tier'
    | 'unknown';
};

type Proposal = {
  id: string;
  ownerId: string;
  tenantId: string;
  generation: number;
  expiresAt: number;
  current: Current;
  model: string;
  scope: Scope;
};

const proposals = new Map<string, Proposal>();

export function hasBrowserModelSession(event: {
  locals: { sessionId?: string | null };
  request: Request;
}): boolean {
  return Boolean(
    event.locals.sessionId && !event.request.headers.has('authorization'),
  );
}

async function enabled(owner: Principal): Promise<boolean> {
  return (
    isDesktopWrapper() &&
    (await shellProfile()) === 'local' &&
    (await isOwner(owner)) &&
    (await assistantEngine(owner).catch((error) => {
      if (error instanceof AssistantNotConfiguredError) return undefined;
      throw error;
    })) === 'api'
  );
}

export function canOfferModelTools(
  owner: Principal,
  scope: CallScope,
): Promise<boolean> {
  return scope.source === 'assistant' && scope.desktopModelTools === true
    ? enabled(owner)
    : Promise.resolve(false);
}

function identifier(value: unknown, secrets: Set<unknown>): string | null {
  if (
    typeof value !== 'string' ||
    !MODEL_ID.test(value) ||
    value.includes('://') ||
    value.startsWith('sk-') ||
    secrets.has(value)
  )
    return null;
  return value;
}

/** Only literal, single-provider tier settings can supply a model choice. */
function simpleModel(
  target: unknown,
  provider: string,
  secrets: Set<unknown>,
): string | null {
  if (!target || typeof target !== 'object' || Array.isArray(target))
    return null;
  const value = target as Record<string, unknown>;
  if (
    Object.keys(value).some((key) => key !== 'provider' && key !== 'model') ||
    (value.provider !== undefined && value.provider !== provider)
  )
    return null;
  return identifier(value.model, secrets);
}

async function snapshot(owner: Principal) {
  return runAs(owner, async () => {
    const resolved = await resolveApiTarget(owner, {});
    const { options, resolution } = resolved;
    const tier = resolution.tierResolved;
    if (!TIERS.includes(tier))
      throw new HttpError(409, 'The active tier is unavailable.');
    const secrets = new Set([
      options.apiKey,
      options.baseUrl,
      resolution.target.apiKey,
      resolution.target.baseUrl,
    ]);
    const settings = await shellInference().settingsService(
      ownerSession(owner),
      CUSTOMIZE_INFERENCE_PERMISSION,
    );
    const rows = await settings.listInferenceSettings({
      tenantId: owner.tenantId,
    });
    const row = rows.find((entry) => entry.tier === tier);
    const providerId = identifier(options.provider ?? options.type, secrets);
    const provider =
      settings.listProviderOptions().find((entry) => entry.id === providerId)
        ?.id ?? null;
    const model = identifier(options.model ?? options.defaultModel, secrets);
    const provenance: Current['provenance'] =
      resolved.source === 'byo'
        ? 'owner-key'
        : resolved.source === 'local'
          ? 'local-connection'
          : resolved.source === 'app' && row?.supplyingLevel === 'tenant'
            ? 'tenant-tier'
            : resolved.source === 'app' && row?.supplyingLevel === 'app'
              ? 'app-tier'
              : resolved.source === 'app'
                ? 'configured'
                : 'unknown';
    const current: Current = { tier, provider, model, provenance };
    const scope: Scope = row?.supplyingLevel === 'tenant' ? 'tenant' : 'app';
    // A saved connection takes precedence over tier settings. A complex
    // binding can carry routing or endpoint policy and is read-only here.
    const editable =
      provider &&
      model &&
      resolved.bound &&
      (provenance === 'app-tier' || provenance === 'tenant-tier') &&
      row &&
      simpleModel(row.effectiveTarget, provider, secrets) === model;
    const optionsForProvider = editable
      ? rows.flatMap((entry) => {
          const target = entry.effectiveTarget;
          const choice = simpleModel(target, provider, secrets);
          return target?.provider === provider && choice ? [choice] : [];
        })
      : [];
    const choices = [...new Set(optionsForProvider)].filter(
      (choice) =>
        choice !== model &&
        (scope === 'app' ||
          (provider !== null &&
            isAllowedByList(
              inferenceTargetRef({ provider, model: choice }),
              row?.tenantAllowList ?? null,
            ))),
    );
    return { current, scope, choices };
  });
}

function audit(id: string, outcome: string): void {
  // biome-ignore lint/suspicious/noConsole: fixed event and generated identifier only
  console.info('Assistant model review', { id, outcome });
}

export async function runModelReviewTool(
  owner: Principal,
  scope: CallScope,
  name: string,
  args: Record<string, unknown>,
) {
  return withInferenceSettingsGate(async () => {
    if (!(await canOfferModelTools(owner, scope)))
      throw new HttpError(403, 'Assistant model tools are unavailable.');
    const proposing = name === PROPOSE_MODEL_TOOL;
    const keys = Object.keys(args);
    if (
      proposing ? keys.length !== 1 || keys[0] !== 'model' : keys.length !== 0
    )
      throw new HttpError(400, 'Invalid model review input.');

    let active: Awaited<ReturnType<typeof snapshot>>;
    try {
      active = await snapshot(owner);
    } catch {
      throw new HttpError(
        409,
        'The active model could not be verified. Review Inference settings.',
      );
    }
    if (!proposing) {
      return {
        value: {
          ...active.current,
          choices: active.choices,
          settingsHref: SETTINGS_HREF,
          ...(active.choices.length === 0
            ? {
                message:
                  active.current.provenance === 'owner-key' ||
                  active.current.provenance === 'local-connection'
                    ? 'The saved connection takes precedence over tier settings. Manage the connection in Inference settings.'
                    : 'No vetted model choice is available for this binding. Manage the binding in Inference settings.',
              }
            : {}),
        },
      };
    }
    const model = active.choices.find((choice) => choice === args.model);
    if (!model)
      throw new HttpError(
        409,
        'Choose an available model for the active provider.',
      );

    const now = Date.now();
    for (const [id, proposal] of proposals) {
      if (now >= proposal.expiresAt) {
        proposals.delete(id);
        audit(id, 'expired');
      }
    }
    if (proposals.size >= MAX_OPEN_PROPOSALS)
      throw new HttpError(
        409,
        'Review or cancel an open model proposal first.',
      );
    const id = randomUUID();
    const expiresAt = now + LIFETIME_MS;
    proposals.set(id, {
      id,
      ownerId: owner.id,
      tenantId: owner.tenantId,
      generation: inferenceSettingsGeneration(),
      expiresAt,
      current: active.current,
      model,
      scope: active.scope,
    });
    audit(id, 'proposed');
    return {
      reviewId: id,
      value: {
        current: active.current,
        proposed: {
          ...active.current,
          model,
          provenance: active.scope === 'tenant' ? 'tenant-tier' : 'app-tier',
        },
        reviewHref: modelReviewHref(id),
        expiresAt,
      },
    };
  });
}

function proposalFor(owner: Principal, id: unknown): Proposal | undefined {
  if (typeof id !== 'string' || !modelReviewHref(id)) return undefined;
  const proposal = proposals.get(id);
  if (proposal?.ownerId !== owner.id || proposal.tenantId !== owner.tenantId)
    return undefined;
  if (Date.now() >= proposal.expiresAt) {
    proposals.delete(id);
    audit(id, 'expired');
    return undefined;
  }
  return proposal;
}

export async function getModelReview(owner: Principal, id: string) {
  if (!(await enabled(owner))) return null;
  const proposal = proposalFor(owner, id);
  if (!proposal) return null;
  return {
    id: proposal.id,
    current: proposal.current,
    proposed: {
      ...proposal.current,
      model: proposal.model,
      provenance:
        proposal.scope === 'tenant'
          ? ('tenant-tier' as const)
          : ('app-tier' as const),
    },
  };
}

export async function decideModelReview(
  owner: Principal,
  session: InferenceControllerSession,
  id: unknown,
  confirm: boolean,
) {
  return withInferenceSettingsGate(async () => {
    if (!(await enabled(owner))) return 'unavailable';
    const proposal = proposalFor(owner, id);
    if (!proposal) return 'unavailable';
    if (!confirm) {
      proposals.delete(proposal.id);
      audit(proposal.id, 'cancelled');
      return 'cancelled';
    }
    const active = await snapshot(owner).catch(() => undefined);
    if (!proposalFor(owner, id)) return 'unavailable';
    if (
      proposal.generation !== inferenceSettingsGeneration() ||
      !active ||
      active.scope !== proposal.scope ||
      JSON.stringify(active.current) !== JSON.stringify(proposal.current) ||
      !active.choices.includes(proposal.model)
    ) {
      proposals.delete(proposal.id);
      audit(proposal.id, 'stale');
      return 'stale';
    }

    const saved = await shellInferenceController()
      .saveTier(session, {
        tier: proposal.current.tier,
        scope: proposal.scope,
        target: { provider: active.current.provider, model: proposal.model },
      })
      .catch(() => undefined);
    if (!saved?.ok) {
      audit(proposal.id, 'failed');
      return 'failed';
    }
    proposals.delete(proposal.id);
    noteInferenceSettingsChange();
    audit(proposal.id, 'confirmed');
    return 'confirmed';
  });
}
