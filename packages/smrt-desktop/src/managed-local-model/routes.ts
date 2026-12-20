import { createHash, randomUUID } from 'node:crypto';
import type { ManagedLocalInferenceAvailability } from '../local-inference/index.js';
import {
  type DesktopManagedLocalModel,
  desktopManagedLocalModel,
  desktopManagedLocalModelPlan,
  type ManagedLocalModelPlan,
} from './control.js';

interface OwnerBinding {
  ownerId: string;
  tenantId: string;
  sessionId: string;
  canManage?: boolean;
  selected(targetId: string, revision: string): Promise<boolean>;
  select(targetId: string, revision: string): Promise<boolean>;
}

interface RouteEvent {
  request: Request;
  url: URL;
}

type Action =
  | {
      action: 'download';
      targetId: string;
      revision: string;
      offer: string;
      licenseId: string;
    }
  | {
      action: 'cancel' | 'use';
      targetId: string;
      revision: string;
      offer: string;
    };

interface Offer {
  owner: string;
  control: DesktopManagedLocalModel;
  catalog: string;
  expires: number;
}

type BlockedReason =
  | 'desktop-required'
  | 'qualification-required'
  | 'unavailable';
const OFFER_MS = 5 * 60_000;
const MAX_OFFERS = 128;
const MAX_BODY = 4096;

function json(value: unknown, status = 200): Response {
  return Response.json(value, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

function failure(status: number, code: string) {
  return json({ code }, status);
}

function ownerKey(binding: OwnerBinding) {
  return createHash('sha256')
    .update(
      JSON.stringify([binding.tenantId, binding.ownerId, binding.sessionId]),
    )
    .digest('hex');
}

function catalogKey(availability: ManagedLocalInferenceAvailability) {
  // Progress moves between polls. The eligible state and all disclosed pack
  // metadata, including the exact notice, must still match the owner's offer.
  const { target, model, readiness } = availability;
  return JSON.stringify([target, model, readiness.state, readiness.reason]);
}

function availableAction(
  state: ManagedLocalInferenceAvailability['readiness']['state'],
  action: Action['action'],
) {
  if (action === 'use') return state === 'ready';
  if (action === 'cancel') return state === 'installing';
  return (
    state === 'license-required' ||
    state === 'not-installed' ||
    state === 'cancelled' ||
    state === 'failed'
  );
}

function blockedFor(
  availability: ManagedLocalInferenceAvailability,
  control: DesktopManagedLocalModel,
): BlockedReason | undefined {
  const state = availability.readiness.state;
  if (state !== 'unavailable' && state !== 'incompatible') return undefined;
  return control.qualificationBlocked?.()
    ? 'qualification-required'
    : 'unavailable';
}

async function readAction(request: Request): Promise<Action | null> {
  if (
    !/^application\/json(?:\s*;|$)/i.test(
      request.headers.get('content-type') ?? '',
    ) ||
    !request.body
  )
    return null;
  const reader = request.body.getReader();
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    const value = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
    );
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return null;
    const { action, targetId, revision, offer, licenseId, acceptLicense } =
      value;
    if (
      !['download', 'cancel', 'use'].includes(action) ||
      typeof targetId !== 'string' ||
      !/^[a-z0-9-]{1,100}$/.test(targetId) ||
      typeof revision !== 'string' ||
      !/^[a-zA-Z0-9._-]{1,150}$/.test(revision) ||
      typeof offer !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(offer)
    )
      return null;
    if (action === 'download') {
      if (
        Object.keys(value).length !== 6 ||
        acceptLicense !== true ||
        typeof licenseId !== 'string' ||
        !/^[a-zA-Z0-9.+-]{1,100}$/.test(licenseId)
      )
        return null;
      return { action, targetId, revision, offer, licenseId };
    }
    if (Object.keys(value).length !== 4) return null;
    return { action, targetId, revision, offer };
  } catch {
    return null;
  }
}

/** Owner-bound mounts shared by the two application hosts. */
export function mountManagedLocalModelRoutes<E extends RouteEvent>(options: {
  authorize(event: E): Promise<OwnerBinding | null>;
  control?: () => DesktopManagedLocalModel | null;
  planned?: () => ManagedLocalModelPlan | undefined;
  now?: () => number;
}) {
  const offers = new Map<string, Offer>();
  const active = new Set<string>();
  const currentControl = options.control ?? desktopManagedLocalModel;
  const now = options.now ?? Date.now;

  async function envelope(
    binding: OwnerBinding,
    control: DesktopManagedLocalModel | null,
  ) {
    const planned =
      control?.planned ?? options.planned?.() ?? desktopManagedLocalModelPlan();
    if (!control || binding.canManage === false)
      return {
        availability: null,
        blockedReason: 'desktop-required',
        selected: false,
        ...(planned ? { planned } : {}),
      };
    const availability = await control.status();
    const blockedReason = blockedFor(availability, control);
    const selected = await binding.selected(
      availability.target.id,
      availability.model.revision,
    );
    if (blockedReason)
      return {
        availability,
        blockedReason,
        selected,
        ...(planned ? { planned } : {}),
      };
    const time = now();
    for (const [id, previous] of offers) {
      if (previous.expires <= time) offers.delete(id);
    }
    const owner = ownerKey(binding);
    const catalog = catalogKey(availability);
    // Reuse a read-only offer while the projected state remains the same.
    // Repeated polling does not evict receipts the owner is reviewing.
    let offer = [...offers].find(
      ([, previous]) =>
        previous.owner === owner &&
        previous.control === control &&
        previous.catalog === catalog,
    )?.[0];
    if (!offer && offers.size < MAX_OFFERS) {
      offer = randomUUID();
      offers.set(offer, { owner, control, catalog, expires: time + OFFER_MS });
    }
    return { availability, selected, ...(offer ? { offer } : {}) };
  }

  const stillOwner = async (event: E, key: string) => {
    const binding = await options.authorize(event);
    return binding?.sessionId &&
      binding.canManage !== false &&
      ownerKey(binding) === key &&
      !event.request.signal.aborted
      ? binding
      : null;
  };

  return {
    async GET(event: E) {
      if (event.request.method !== 'GET')
        return failure(405, 'method_not_allowed');
      try {
        const binding = await options.authorize(event);
        if (!binding?.sessionId) return failure(403, 'not_allowed');
        return json(await envelope(binding, currentControl()));
      } catch {
        return failure(503, 'managed_unavailable');
      }
    },
    async POST(event: E) {
      if (event.request.method !== 'POST')
        return failure(405, 'method_not_allowed');
      if (event.request.headers.get('origin') !== event.url.origin)
        return failure(403, 'not_allowed');
      let lock: string | undefined;
      try {
        const binding = await options.authorize(event);
        if (!binding?.sessionId || binding.canManage === false)
          return failure(403, 'not_allowed');
        const input = await readAction(event.request);
        if (!input) return failure(400, 'invalid_request');
        const control = currentControl();
        if (!control) return failure(409, 'managed_unavailable');
        const key = ownerKey(binding);
        if (active.has(key)) return failure(409, 'operation_failed');
        lock = key;
        active.add(lock);
        const receipt = offers.get(input.offer);
        if (
          !receipt ||
          receipt.owner !== key ||
          receipt.control !== control ||
          receipt.expires <= now()
        )
          return failure(409, 'stale_offer');
        const availability = await control.status();
        if (
          input.targetId !== availability.target.id ||
          input.revision !== availability.model.revision ||
          catalogKey(availability) !== receipt.catalog ||
          blockedFor(availability, control) ||
          !availableAction(availability.readiness.state, input.action) ||
          (input.action === 'download' &&
            input.licenseId !== availability.model.license.id)
        )
          return failure(409, 'stale_offer');
        let current = await stillOwner(event, key);
        if (!current) return failure(403, 'not_allowed');
        if (currentControl() !== control || receipt.expires <= now())
          return failure(409, 'stale_offer');
        offers.delete(input.offer);
        const { targetId, revision } = input;
        if (input.action === 'download') {
          await control.acknowledgeLicense(targetId, revision, input.licenseId);
          current = await stillOwner(event, key);
          if (!current) return failure(403, 'not_allowed');
          if (currentControl() !== control) return failure(409, 'stale_offer');
          await control.install(targetId, revision, input.licenseId);
        } else if (input.action === 'cancel') {
          if (!(await control.cancel(targetId, revision)))
            return failure(409, 'stale_offer');
        } else {
          if (
            (await control.activate(targetId, revision)).readiness.state !==
            'ready'
          )
            return failure(409, 'managed_unavailable');
          current = await stillOwner(event, key);
          if (!current || !(await current.select(targetId, revision)))
            return failure(403, 'not_allowed');
        }
        return json(await envelope(current, control));
      } catch {
        return failure(503, 'operation_failed');
      } finally {
        if (lock) active.delete(lock);
      }
    },
  };
}
