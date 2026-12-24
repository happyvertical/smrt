// Inference settings, owner only. Every action runs as the verified owner
// (`asOwner` refuses a member or a stranger before a body is read); the load
// and the writes are smrt-inference's shared controller. No key ever comes
// back: the page learns only whether one is stored.
import type { InferenceSettingsOutcome } from '@happyvertical/smrt-inference/server';
import { error, fail } from '@sveltejs/kit';
import {
  decideModelReview,
  getModelReview,
  hasBrowserModelSession,
} from '#lib/server/assistant/model-review.js';
import { shellProfile } from '#lib/server/host.js';
import type { NativePresentationEvent } from '#lib/server/http.js';
import {
  type asOwner,
  shellInferenceController,
} from '#lib/server/inference.js';
import { hideDeploymentRows } from '#lib/server/inference-hosted-view.js';
import { ownedInference } from '#lib/server/inference-owned.js';
import { writeInferenceSettings } from '#lib/server/inference-settings-gate.js';
import type { Actions, PageServerLoad } from './$types';

type Controller = ReturnType<typeof shellInferenceController>;
type Locals = Parameters<typeof asOwner>[0];
type OwnerRun<T> = Parameters<typeof asOwner<T>>[1];

/** The page's action result for a controller outcome. */
function result(
  outcome: InferenceSettingsOutcome<Record<string, unknown>> & {
    errorPresentation?: { key: string };
  },
) {
  return outcome.ok
    ? outcome
    : fail(outcome.status, {
        error: outcome.error,
        ...(outcome.errorPresentation
          ? { errorPresentation: outcome.errorPresentation }
          : {}),
      });
}

const owned = ownedInference;

/** The JSON `payload` form field the settings client posts. */
async function readPayload(request: Request): Promise<unknown> {
  const form = await request.formData();
  const raw = form.get('payload');
  if (typeof raw !== 'string') error(400, 'Missing payload');
  try {
    return JSON.parse(raw);
  } catch {
    error(400, 'Invalid payload');
  }
}

export const load: PageServerLoad = async (event) => {
  const { locals, url, depends } = event;
  depends('smrt:inference-settings');
  const proposalId = url.searchParams.get('modelReview');
  if (proposalId !== null) event.setHeaders({ 'cache-control': 'no-store' });
  const { page, modelReview } = await owned(
    locals,
    async (owner, session) => ({
      page: await shellInferenceController().load(
        session,
        url.searchParams.get('by'),
      ),
      modelReview:
        proposalId !== null && hasBrowserModelSession(event)
          ? await getModelReview(owner, proposalId)
          : null,
    }),
    event,
  );
  // Cloud: an owner owns one tenant, not the deployment, so the operator's
  // tiers, aliases and fusions are not theirs to see (and are not theirs to
  // write: `tenantOnlyInCloud`).
  const hosted = (await shellProfile()) === 'cloud';
  return { ...(hosted ? hideDeploymentRows(page) : page), hosted, modelReview };
};

type Writer = (
  session: never,
  payload: never,
) => Promise<InferenceSettingsOutcome<Record<string, unknown>>>;

/** One action: as the owner, parse the payload, then call the controller. */
function action(
  name: Exclude<
    keyof Controller,
    'canCustomize' | 'load' | 'discoverModels' | 'history' | 'compare'
  >,
) {
  return (event: NativePresentationEvent & { locals: Locals }) =>
    owned(
      event.locals,
      async (_owner, session) => {
        const payload = await readPayload(event.request);
        const write = shellInferenceController()[name] as unknown as Writer;
        const perform = () => write(session as never, payload as never);
        return result(
          await (name === 'testConnection' ||
          name === 'testCandidate' ||
          name === 'saveTranscripts'
            ? perform()
            : writeInferenceSettings(perform)),
        );
      },
      event,
    );
}

function reviewAction(confirm: boolean): Actions[string] {
  return (event) => {
    if (
      !hasBrowserModelSession(event) ||
      event.request.headers.get('origin') !== event.url.origin
    )
      return fail(403, { modelReviewOutcome: 'unavailable' });
    return owned(
      event.locals,
      async (owner, session) => {
        const form = await event.request.formData();
        const keys = [...form.keys()];
        if (keys.length !== 1 || keys[0] !== 'proposal')
          return fail(400, { modelReviewOutcome: 'unavailable' });
        const outcome = await decideModelReview(
          owner,
          session,
          form.get('proposal'),
          confirm,
        );
        if (outcome === 'confirmed' || outcome === 'cancelled')
          return { modelReviewOutcome: outcome };
        return fail(outcome === 'failed' ? 503 : 409, {
          modelReviewOutcome: outcome,
        });
      },
      event,
    );
  };
}

export const actions: Actions = {
  confirmModelReview: reviewAction(true),
  cancelModelReview: reviewAction(false),
  saveDefaults: action('saveDefaults'),
  // The key is stored through the user resolver (as the
  // `inference.provider-config` secret) and never comes back to the browser.
  saveKey: action('saveKey'),
  // The Connect AI key screen: service, key and engine together, or nothing.
  connectKey: action('connectKey'),
  saveTier: action('saveTier'),
  saveDefaultTier: action('saveDefaultTier'),
  saveAlias: action('saveAlias'),
  saveFusion: action('saveFusion'),
  saveTranscripts: action('saveTranscripts'),
  // Probes return a key-free result; they write nothing.
  testConnection: action('testConnection'),
  testCandidate: action('testCandidate'),
  discoverModels: (event) =>
    owned(
      event.locals,
      (_owner, session) => shellInferenceController().discoverModels(session),
      event,
    ),
};
