// Add a catalog template to the app: ask the server to put it in the changes
// waiting, let the check finish (a few seconds at most), then Apply exactly
// the checked state. The same path as any other change: it can be undone from
// History. Throws an Error with a message fit to show the owner.

import { api } from './api.ts';
import type { createLocalizedChanges } from './changes.ts';

type ChangesApi = ReturnType<typeof createLocalizedChanges>['changesApi'];

export async function addTemplate(
  id: string,
  changesApi: ChangesApi,
  wait: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  // Apply approves the whole batch, so only ever apply a batch that is just
  // this template: other changes waiting are reviewed on their own page.
  if ((await changesApi.get()).data.count > 0)
    throw new Error(
      'Other changes are waiting. Review or discard them first, then add the template.',
    );
  const added = await api<{ result?: { cardId?: string } }>(
    '/api/shell/templates',
    {
      method: 'POST',
      body: { id },
      target: null,
    },
  );
  await applyTemplateCard(added.data?.result?.cardId, changesApi, wait);
}

/** The server finds the same operation after a reload or lost response. */
export async function addWelcomeTemplate(
  id: string,
  changesApi: ChangesApi,
  attempt?: string,
): Promise<string> {
  const { data } = await api<{
    result: {
      status: 'applied' | 'change_waiting';
      attempt: string;
      cardId?: string;
    };
  }>('/api/shell/templates', {
    method: 'POST',
    body: { id, surface: 'welcome', attempt },
    target: null,
  });
  if (data.result.status === 'change_waiting')
    await applyTemplateCard(
      data.result.cardId,
      changesApi,
      (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      data.result.attempt,
    );
  return data.result.attempt;
}

async function applyTemplateCard(
  cardId: string | undefined,
  changesApi: ChangesApi,
  wait: (ms: number) => Promise<void>,
  welcomeAttempt?: string,
): Promise<void> {
  let waiting = (await changesApi.get()).data;
  for (let i = 0; i < 40 && waiting.count > 0; i++) {
    if (waiting.checkState !== 'stale' && waiting.checkState !== 'checking')
      break;
    await wait(500);
    waiting = (await changesApi.get()).data;
  }
  if (waiting.count === 0) return;
  // The one waiting change must be the card this call added: another tab may
  // have removed it and queued something else in the meantime.
  const active = (waiting.cards ?? []).filter((c) => c.status === 'active');
  if (
    waiting.count !== 1 ||
    !cardId ||
    active.length !== 1 ||
    active[0]?.id !== cardId ||
    // A new card is revision 1; only an edit (a comment or Quick edit) raises
    // it, never a background check. A revised card goes to review instead.
    active[0]?.revision !== 1
  )
    throw new Error(
      'Other changes are waiting. Review or discard them first, then add the template.',
    );
  if (!waiting.canApply || waiting.blockers.length)
    throw new Error('This template cannot be added to your app right now.');
  await changesApi.apply(waiting.digest, {
    generation: waiting.generation,
    ...(welcomeAttempt === undefined ? {} : { welcomeAttempt }),
  });
}
