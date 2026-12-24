import { createHash, randomUUID } from 'node:crypto';
import type { ManagedLocalInferenceAvailability } from '../local-inference/index.js';
import { isModelTargetId } from '../model-bank/catalog.js';
import {
  type DesktopManagedLocalModel,
  desktopManagedLocalModel,
  desktopManagedLocalModelPlan,
  type ManagedLocalModelPlan,
  ManagedModelBusyError,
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
  targetId: string;
  control: DesktopManagedLocalModel;
  catalog: string;
}

/**
 * Top-level reasons, unchanged for hosts that predate the pack chooser.
 * `qualification-required` stays in the type for published consumers and is
 * never emitted: no allowlist gates the offer any more.
 */
type BlockedReason =
  | 'desktop-required'
  | 'qualification-required'
  | 'unavailable';
/**
 * Per-pack suitability. Distinguishes why one pack cannot be offered.
 * `insufficient-memory` with readiness state `unavailable` is a transient
 * shortage of available memory; with `incompatible` the pack is estimated
 * too large for the machine's total memory. `memory-unreadable` is an
 * available-memory reading that failed (refused like a shortage).
 * `runtime-unavailable` is a runtime that is missing or failed verification
 * and cannot be fetched by the install. `qualification-required` is kept for
 * published consumers and never emitted.
 */
export type PackBlockedReason =
  | 'qualification-required'
  | 'insufficient-memory'
  | 'memory-unreadable'
  | 'runtime-unavailable'
  | 'unsupported-platform'
  | 'insufficient-disk'
  | 'unavailable';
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
  // metadata, including the exact notices of the model and of a runtime the
  // install will fetch, must still match the owner's offer.
  const { target, model, runtime, readiness } = availability;
  return JSON.stringify([
    target,
    model,
    runtime ?? null,
    readiness.state,
    readiness.reason,
  ]);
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

/**
 * Why one pack cannot be offered, as a code only. Shared by the REST chooser
 * and the read-only MCP status so both name the same reason.
 */
export function packBlockedFor(
  availability: ManagedLocalInferenceAvailability,
  _control?: DesktopManagedLocalModel,
): PackBlockedReason | undefined {
  const { state, reason } = availability.readiness;
  if (state === 'insufficient-disk') return 'insufficient-disk';
  if (state === 'unavailable') {
    if (reason === 'insufficient-memory' || reason === 'memory-unreadable')
      return reason;
    return reason === 'runtime-unavailable'
      ? 'runtime-unavailable'
      : 'unavailable';
  }
  if (state !== 'incompatible') return undefined;
  if (reason === 'insufficient-memory') return 'insufficient-memory';
  if (
    reason === 'unsupported-platform' ||
    reason === 'unsupported-hardware' ||
    reason === 'unsupported-os' ||
    reason === 'unsupported-backend'
  )
    return 'unsupported-platform';
  return 'unavailable';
}

function blockedFor(
  availability: ManagedLocalInferenceAvailability,
): BlockedReason | undefined {
  const state = availability.readiness.state;
  if (state !== 'unavailable' && state !== 'incompatible') return undefined;
  return 'unavailable';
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
      !isModelTargetId(targetId) ||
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
  /** How well a model did in the application's own test, shown at the choice. */
  grade?: (targetId: string) => 'strong' | 'good' | 'basic' | null;
  /** @deprecated Ignored. An offer has no time limit. */
  now?: () => number;
}) {
  // An offer lasts until it is used or what it shows changes, never by the
  // clock: a download can run overnight with its screen left open. It is
  // already bound to the owner's session, the control and the exact terms.
  const offers = new Map<string, Offer>();
  const active = new Set<string>();
  const currentControl = options.control ?? desktopManagedLocalModel;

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
    const owner = ownerKey(binding);
    const packs = control.list
      ? await control.list()
      : [{ availability: await control.status(), disclosure: undefined }];
    const views = [];
    for (const { availability, disclosure } of packs) {
      const blockedReason = blockedFor(availability);
      const selected = await binding.selected(
        availability.target.id,
        availability.model.revision,
      );
      const catalog = catalogKey(availability);
      // Reuse a read-only offer while the projected state remains the same.
      // Repeated polling does not evict receipts the owner is reviewing.
      let offer: string | undefined;
      if (!blockedReason) {
        offer = [...offers].find(
          ([, previous]) =>
            previous.owner === owner &&
            previous.control === control &&
            previous.targetId === availability.target.id &&
            previous.catalog === catalog,
        )?.[0];
        if (!offer) {
          if (offers.size >= MAX_OFFERS)
            offers.delete(offers.keys().next().value as string);
          offer = randomUUID();
          offers.set(offer, {
            owner,
            targetId: availability.target.id,
            control,
            catalog,
          });
        }
      }
      const packBlocked = packBlockedFor(availability, control);
      views.push({
        blockedReason,
        offer,
        selected,
        view: {
          availability,
          selected,
          ...(packBlocked ? { blockedReason: packBlocked } : {}),
          ...(offer ? { offer } : {}),
          ...(disclosure ?? {}),
          ...(options.grade
            ? { grade: options.grade(availability.target.id) ?? 'ungraded' }
            : {}),
        },
      });
    }
    // The pack the owner chose, else the default, keeps the legacy fields.
    const top = views.find((item) => item.selected) ?? views[0];
    const availabilities = views.map((item) => item.view);
    if (top.blockedReason)
      return {
        availability: top.view.availability,
        blockedReason: top.blockedReason,
        selected: top.selected,
        ...(planned ? { planned } : {}),
        availabilities,
      };
    return {
      availability: top.view.availability,
      selected: top.selected,
      ...(top.offer ? { offer: top.offer } : {}),
      availabilities,
    };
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
      let release: (() => void) | undefined;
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
          receipt.targetId !== input.targetId
        )
          return failure(409, 'stale_offer');
        const availability = await control.status(input.targetId);
        if (
          input.targetId !== availability.target.id ||
          input.revision !== availability.model.revision ||
          catalogKey(availability) !== receipt.catalog ||
          blockedFor(availability) ||
          !availableAction(availability.readiness.state, input.action) ||
          (input.action === 'download' &&
            input.licenseId !== availability.model.license.id)
        )
          return failure(409, 'stale_offer');
        let current = await stillOwner(event, key);
        if (!current) return failure(403, 'not_allowed');
        if (currentControl() !== control) return failure(409, 'stale_offer');
        const { targetId, revision } = input;
        if (input.action === 'download') {
          // Claim the slot synchronously, before any await: a refused
          // download must not leave this pack's license acknowledged, and two
          // sessions racing for different packs cannot both pass.
          if (control.reserveDownload)
            release = control.reserveDownload(targetId);
          else {
            const busy = control.activeDownload?.();
            if (busy && busy !== targetId)
              return failure(409, 'download_in_progress');
          }
        }
        offers.delete(input.offer);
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
      } catch (error) {
        if (error instanceof ManagedModelBusyError)
          return failure(409, error.code);
        return failure(503, 'operation_failed');
      } finally {
        release?.();
        if (lock) active.delete(lock);
      }
    },
  };
}
