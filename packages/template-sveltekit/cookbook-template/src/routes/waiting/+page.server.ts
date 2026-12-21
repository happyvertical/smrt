import { error, fail, redirect } from '@sveltejs/kit';
import { byUrgencyThenAge, externalHost, raiserKind } from '#lib/waiting.js';
import { host } from '#lib/server/smrt.js';
import type { Actions, PageServerLoad } from './$types';

/** What the page needs of one decision; nothing the assistant could not already say. */
function shape(question: Awaited<ReturnType<typeof host.waiting.list>>['items'][number]) {
  const waiting = question.waiting;
  const raisedBy = question.askedBy;
  const [root, ...task] = (raisedBy?.id ?? '').split('/');
  return {
    id: question.id,
    revision: question.revision,
    status: question.status,
    prompt: question.prompt,
    options: question.options
      .filter((option) => option.id !== 'other')
      .map((option) => ({
        id: option.id,
        label: option.label,
        description: option.description ?? '',
        recommended: option.recommended === true,
      })),
    urgency: waiting?.urgency ?? 'normal',
    brief: waiting?.brief ?? '',
    recommendation: waiting?.recommendation ?? '',
    link: waiting?.link ?? '',
    linkHost: externalHost(waiting?.link ?? ''),
    spend: waiting?.spend ?? null,
    raisedBy: {
      kind: raiserKind(root),
      name: raiserKind(root) === 'client' ? root.slice('client:'.length).split('#')[0] : '',
      task: task.join('/'),
    },
    askedAt: question.askedAt,
    answer: question.answer,
    selectedOptionId: question.selectedOptionId,
    answeredAt: question.answeredAt,
  };
}

function refuse(cause: unknown) {
  const code = (cause as { code?: unknown } | null)?.code;
  if (code === 'conflict') return fail(409, { code: 'stale' as const });
  if (code === 'invalid') return fail(400, { code: 'invalid' as const });
  if (code === 'not_found') return fail(404, { code: 'stale' as const });
  if (code === 'forbidden') return fail(403, { code: 'forbidden' as const });
  throw cause;
}

/**
 * The owner's decision queue. The host re-verifies the session principal as
 * the tenant's owner for every read; nothing here is reachable by a tool.
 */
export const load: PageServerLoad = async (event) => {
  if (!event.locals.user) redirect(303, '/setup');
  event.depends('app:attention');
  try {
    // Pending and resolved are read apart, so a long history can never push a
    // waiting decision off the page.
    const [waiting, answered, dismissed] = await Promise.all([
      host.waiting.list(event, { status: 'pending' }),
      host.waiting.list(event, { status: 'answered', limit: 50 }),
      host.waiting.list(event, { status: 'dismissed', limit: 50 }),
    ]);
    return {
      items: waiting.items.map(shape).sort(byUrgencyThenAge),
      // More waiting than one page holds: the page says so rather than hiding it.
      pendingTotal: waiting.total,
      resolved: [...answered.items, ...dismissed.items]
        .map(shape)
        .sort((a, b) => String(b.answeredAt ?? '').localeCompare(String(a.answeredAt ?? '')))
        .slice(0, 8),
      unavailable: false,
    };
  } catch (cause) {
    const code = (cause as { code?: unknown } | null)?.code;
    if (code === 'forbidden') error(403);
    // Never an empty list: the page says it could not read the queue.
    return { items: [], resolved: [], pendingTotal: 0, unavailable: true };
  }
};

const text = (value: FormDataEntryValue | null) => (typeof value === 'string' ? value : '');

export const actions: Actions = {
  /** Answer one decision at the revision this page showed. */
  answer: async (event) => {
    const form = await event.request.formData();
    const id = text(form.get('id'));
    const revision = Number(text(form.get('revision')));
    const selectedOptionId = text(form.get('selectedOptionId')).trim();
    const answer = text(form.get('answer')).trim();
    if (!id || !Number.isSafeInteger(revision) || (!selectedOptionId && !answer))
      return fail(400, { code: 'invalid' as const, id });
    try {
      await host.waiting.answer(event, {
        questionId: id,
        expectedRevision: revision,
        ...(selectedOptionId ? { selectedOptionId } : {}),
        ...(answer ? { answer } : {}),
        // The same page revision always names the same request: a repeat is a replay.
        requestKey: `answer:${id}:${revision}`,
      });
      return { done: 'answered' as const, id };
    } catch (cause) {
      const failed = refuse(cause);
      return fail(failed.status, { ...failed.data, id });
    }
  },
  dismiss: async (event) => {
    const form = await event.request.formData();
    const id = text(form.get('id'));
    const revision = Number(text(form.get('revision')));
    if (!id || !Number.isSafeInteger(revision)) return fail(400, { code: 'invalid' as const, id });
    try {
      await host.waiting.dismiss(event, { questionId: id, expectedRevision: revision });
      return { done: 'dismissed' as const, id };
    } catch (cause) {
      const failed = refuse(cause);
      return fail(failed.status, { ...failed.data, id });
    }
  },
  reopen: async (event) => {
    const form = await event.request.formData();
    const id = text(form.get('id'));
    const revision = Number(text(form.get('revision')));
    if (!id || !Number.isSafeInteger(revision)) return fail(400, { code: 'invalid' as const, id });
    try {
      await host.waiting.reopen(event, { questionId: id, expectedRevision: revision });
      return { done: 'reopened' as const, id };
    } catch (cause) {
      const failed = refuse(cause);
      return fail(failed.status, { ...failed.data, id });
    }
  },
};
