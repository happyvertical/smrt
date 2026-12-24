import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../src/i18n/catalog.js';
import Harness from './AttentionPagesHarness.svelte';

type Submit = (input: { cancel: () => void; submitter: Element | null }) => unknown;
const enhanced = new Map<HTMLFormElement, Submit>();
vi.mock('$app/forms', () => ({
  enhance: (form: HTMLFormElement, submit: Submit) => {
    enhanced.set(form, submit);
    return { destroy() {} };
  },
}));

const messages = (locale: string) =>
  Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === locale)
      .map((message) => [message.key, message.template]),
  );

let target: HTMLElement;
let instance: ReturnType<typeof mount> | undefined;
beforeEach(() => {
  target = document.createElement('div');
  document.body.append(target);
});
afterEach(async () => {
  if (instance) await unmount(instance);
  instance = undefined;
  target.remove();
});

type Question = ReturnType<typeof item>;
/** The page's data: each open question is a row of the one queue. */
async function render(
  { items = [] as Question[], history = [] as Question[], openTotal = items.length, unavailable = [] as string[] },
  form?: unknown,
  locale = 'en',
) {
  const store = createI18nContext({ locale, messages: messages(locale) });
  const data = {
    items: items.map((question) => ({
      key: `questions:${question.id}`,
      data: { kind: 'question', question },
    })),
    openTotal,
    history,
    historyTotal: history.length,
    unavailable,
  };
  instance = mount(Harness, {
    target,
    props: { store, page: 'attention', data: data as never, form: form as never },
  });
  await tick();
}
const text = (selector: string) => target.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();

const item = (over: Record<string, unknown> = {}) => ({
  id: 'q1',
  revision: 3,
  status: 'open',
  prompt: 'Which supplier?',
  options: [
    { id: 'a', label: 'Northfield', description: 'Cheaper', recommended: true },
    { id: 'b', label: 'Prairie', description: '', recommended: false },
  ],
  urgency: 'urgent',
  brief: 'Two quotes.',
  recommendation: 'Use Northfield.',
  link: '/m/customers',
  linkHost: '',
  spend: { amountMinor: 18650, currency: 'CAD', recurring: false, unblocks: 'The Friday bake' },
  raisedBy: { kind: 'assistant', name: '', task: 'Weekly reorder' },
  askedAt: '2026-12-20T10:00:00.000Z',
  answer: '',
  selectedOptionId: '',
  answeredAt: null,
  ...over,
});

it('shows the question, brief, labelled recommendation, spend, link and the revision-bound form', async () => {
  await render({ items: [item(), item({ id: 'q2', urgency: 'low', options: [], spend: null, link: '', raisedBy: { kind: 'client', name: 'Claude Desktop', task: '' } })] });
  const first = target.querySelector('[data-question-id="q1"]')!;
  // A deep link lands on the row.
  expect(target.querySelector('#question-q1')?.contains(first)).toBe(true);
  expect(first.querySelector('h3')?.textContent).toBe('Which supplier?');
  expect(first.textContent).toContain('Two quotes.');
  expect(first.querySelector('[data-testid="waiting-recommendation"] h4')?.textContent).toBe('Recommendation');
  expect(first.querySelector('[data-testid="waiting-recommendation"]')?.textContent).toContain('Use Northfield.');
  expect(first.querySelector('[data-testid="waiting-spend"]')?.textContent).toContain('one time');
  expect(first.querySelector('[data-testid="waiting-spend"]')?.textContent).toContain('The Friday bake');
  expect(first.querySelector('a')?.getAttribute('href')).toBe('/m/customers');
  // The task is the requester's own wording, labelled as such, never as verified.
  expect(first.textContent).toContain('Raised by the assistant · task named by the requester: Weekly reorder');
  expect(first.querySelector('[data-testid="waiting-link-host"]')).toBeNull();
  expect(first.textContent).toContain('Recommended');
  expect(first.querySelector<HTMLInputElement>('input[name="revision"]')?.value).toBe('3');
  expect(first.querySelector<HTMLInputElement>('input[name="id"]')?.value).toBe('q1');
  expect(first.querySelectorAll('input[type="radio"]')).toHaveLength(2);
  const second = target.querySelector('[data-question-id="q2"]')!;
  expect(second.textContent).toContain('Raised by Claude Desktop');
  expect(second.querySelector('[data-testid="waiting-spend"]')).toBeNull();
  expect(second.querySelectorAll('input[type="radio"]')).toHaveLength(0);
  expect(second.querySelector('textarea[name="answer"]')).not.toBeNull();
  // Ordered as given (the host orders by urgency, then age).
  expect([...target.querySelectorAll('[data-testid="waiting-item"]')].map((n) => n.getAttribute('data-urgency'))).toEqual(['urgent', 'low']);
});

it('an external link opens safely and shows the host it goes to; the answer form posts to the answer action', async () => {
  await render({ items: [item({ link: 'https://example.com/x', linkHost: 'example.com' })] });
  const a = target.querySelector('[data-question-id="q1"] a')!;
  expect(a.getAttribute('rel')).toBe('noopener noreferrer');
  expect(text('[data-question-id="q1"] [data-testid="waiting-link-host"]')).toBe('(example.com)');
  expect(target.querySelector('form')?.getAttribute('action')).toBe('?/answer');
  expect(target.querySelector('button[formaction="?/dismiss"]')).not.toBeNull();
});

it('after an answer: the row is gone, the outcome is announced, and it is under "Answered", closed', async () => {
  await render(
    { history: [item({ status: 'answered', answer: 'Northfield', revision: 2 })] },
    { done: 'answered', id: 'q1' },
  );
  expect(text('[data-testid="attention-status"]')).toContain('Answered.');
  expect(target.querySelector('[data-testid="attention-empty"]')).not.toBeNull();
  const answered = target.querySelector<HTMLDetailsElement>('[data-testid="attention-answered"]')!;
  expect(answered.open).toBe(false);
  expect(answered.querySelector('summary')?.textContent).toContain('1');
  expect(answered.textContent).toContain('Your answer: Northfield');
  expect(answered.querySelector('form[action="?/reopen"] input[name="revision"]')).not.toBeNull();
});

it('a stale answer is explained on its own item', async () => {
  await render({ items: [item()] }, { code: 'stale', id: 'q1' });
  expect(text('[data-question-id="q1"] [role="alert"]')).toContain('already decided');
});

it('labels the task as the requester’s own in Spanish too', async () => {
  await render({ items: [item()] }, undefined, 'es');
  expect(text('[data-question-id="q1"]')).toContain('tarea indicada por quien lo planteó: Weekly reorder');
});

it('says how many are waiting when the page cannot show them all', async () => {
  await render({ items: [item()], openTotal: 3 });
  expect(text('[data-testid="waiting-more"]')).toBe('Showing 1 of 3 waiting decisions. Decide some to see the rest.');
  await unmount(instance!);
  instance = undefined;
  await render({ items: [item()], openTotal: 3 }, undefined, 'es');
  expect(text('[data-testid="waiting-more"]')).toContain('1 de 3');
  await unmount(instance!);
  instance = undefined;
  await render({ items: [item()], openTotal: 1 });
  expect(target.querySelector('[data-testid="waiting-more"]')).toBeNull();
});

it('labels an item raised before per-conversation roots as an earlier conversation', async () => {
  await render({ items: [item({ raisedBy: { kind: 'earlier', name: '', task: '' } })] });
  expect(text('[data-question-id="q1"]')).toContain('Raised in an earlier conversation');
  expect(text('[data-question-id="q1"]')).not.toContain('Raised by the assistant');
});

it('ignores a second press while the first answer is being saved, then frees the buttons', async () => {
  await render({ items: [item()] });
  const form = target.querySelector('form')!;
  const [answer, dismiss] = [...form.querySelectorAll('button')];
  const cancel = vi.fn();
  const finish = enhanced.get(form)!({ cancel, submitter: answer }) as (result: { update: () => Promise<void> }) => Promise<void>;
  await tick();
  expect(answer.getAttribute('aria-busy')).toBe('true');
  expect(dismiss.disabled).toBe(true);
  expect(cancel).not.toHaveBeenCalled();
  enhanced.get(form)!({ cancel, submitter: dismiss });
  expect(cancel).toHaveBeenCalledTimes(1);
  await finish({ update: async () => {} });
  await tick();
  expect(answer.disabled).toBe(false);
});
