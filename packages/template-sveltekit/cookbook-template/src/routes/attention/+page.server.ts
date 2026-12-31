import { error, fail, redirect } from '@sveltejs/kit';
import { host } from '#lib/server/smrt.js';
import { type QuestionRow, shapeQuestion } from '#lib/waiting.js';
import type { Actions, PageServerLoad } from './$types';

/** The most open questions one page draws; the attention count stops here too. */
const OPEN_SHOWN = 500;
const HISTORY_STEP = 20;
const HISTORY_MOST = 10_000;

/** Every open question, a store page at a time, and how many there are. */
async function openQuestions(event: Parameters<PageServerLoad>[0]) {
  const items: QuestionRow[] = [];
  let total = 0;
  do {
    const page = await host.waiting.list(event, {
      status: 'pending',
      offset: items.length,
    });
    total = page.total;
    if (page.items.length === 0) break;
    items.push(...page.items.map(shapeQuestion));
  } while (items.length < Math.min(total, OPEN_SHOWN));
  return { items, total };
}

/**
 * The owner's one queue. The host re-verifies the session principal as the
 * tenant's owner for every read; a source that fails comes back as
 * `unavailable`, never as an empty list.
 */
export const load: PageServerLoad = async (event) => {
  if (!event.locals.user) redirect(303, '/setup');
  event.depends('app:attention');
  const shown = Math.min(
    Math.max(
      Math.trunc(Number(event.url.searchParams.get('answered'))) || 0,
      HISTORY_STEP,
    ),
    HISTORY_MOST,
  );
  try {
    const read = await host.attention.described(event);
    const unavailable = [...read.unavailable];
    // A queue that cannot be read is said so, never drawn as empty.
    const unreadable = (cause: unknown) => {
      if ((cause as { code?: unknown } | null)?.code === 'forbidden')
        throw cause;
      if (!unavailable.includes('questions')) unavailable.push('questions');
      return { items: [], total: 0 };
    };
    const [open, history] = await Promise.all([
      openQuestions(event).catch(unreadable),
      host.waiting
        .history(event, { limit: shown })
        .then((page) => ({
          items: page.items.map(shapeQuestion),
          total: page.total,
        }))
        .catch(unreadable),
    ]);
    const asked = new Map(open.items.map((item) => [item.id, item]));
    return {
      // A question row carries the question itself; every other row only names
      // what it is, and its exact action stays on its own page.
      items: read.items.flatMap((item) => {
        const { kind } = item.data;
        const question =
          item.data.kind === 'question'
            ? asked.get(item.data.questionId)
            : undefined;
        return kind === 'question' && !question
          ? []
          : [{ ...item, data: { kind, question } }];
      }),
      openTotal: open.total,
      history: history.items,
      historyTotal: history.total,
      unavailable,
    };
  } catch (cause) {
    const code = (cause as { code?: unknown } | null)?.code;
    if (code === 'unauthenticated') redirect(303, '/setup');
    if (code === 'forbidden') error(403);
    throw cause;
  }
};

function refuse(cause: unknown) {
  const code = (cause as { code?: unknown } | null)?.code;
  if (code === 'conflict') return fail(409, { code: 'stale' as const });
  if (code === 'invalid') return fail(400, { code: 'invalid' as const });
  if (code === 'not_found') return fail(404, { code: 'stale' as const });
  if (code === 'forbidden') return fail(403, { code: 'forbidden' as const });
  throw cause;
}

const text = (value: FormDataEntryValue | null) =>
  typeof value === 'string' ? value : '';

export const actions: Actions = {
  /** Answer one decision at the revision this page showed. */
  answer: async (event) => {
    const form = await event.request.formData();
    const id = text(form.get('id'));
    const revision = Number(text(form.get('revision')));
    const selectedOptionId = text(form.get('selectedOptionId')).trim();
    const answer = text(form.get('answer')).trim();
    if (
      !id ||
      !Number.isSafeInteger(revision) ||
      (!selectedOptionId && !answer)
    )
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
    if (!id || !Number.isSafeInteger(revision))
      return fail(400, { code: 'invalid' as const, id });
    try {
      await host.waiting.dismiss(event, {
        questionId: id,
        expectedRevision: revision,
      });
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
    if (!id || !Number.isSafeInteger(revision))
      return fail(400, { code: 'invalid' as const, id });
    try {
      await host.waiting.reopen(event, {
        questionId: id,
        expectedRevision: revision,
      });
      return { done: 'reopened' as const, id };
    } catch (cause) {
      const failed = refuse(cause);
      return fail(failed.status, { ...failed.data, id });
    }
  },
};
