import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../src/i18n/catalog.js';
import Harness from './WaitingPageHarness.svelte';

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

async function render(data: unknown, form?: unknown, locale = 'en') {
  const store = createI18nContext({ locale, messages: messages(locale) });
  instance = mount(Harness, {
    target,
    props: { store, data: data as never, form: form as never },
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

it('says so naturally when nothing is waiting', async () => {
  await render({ items: [], resolved: [], unavailable: false });
  expect(text('[data-testid="waiting-empty"]')).toContain('No questions waiting on you');
  expect(target.querySelector('[data-testid="waiting-item"]')).toBeNull();
  expect(target.querySelector('[data-testid="waiting-unavailable"]')).toBeNull();
});

it('an unreadable queue says so and is never shown as empty', async () => {
  await render({ items: [], resolved: [], unavailable: true });
  expect(target.querySelector('[data-testid="waiting-unavailable"]')).not.toBeNull();
  expect(target.querySelector('[data-testid="waiting-empty"]')).toBeNull();
});

it('shows the question, brief, labelled recommendation, spend, link and the revision-bound form', async () => {
  await render({ items: [item(), item({ id: 'q2', urgency: 'low', options: [], spend: null, link: '', raisedBy: { kind: 'client', name: 'Claude Desktop', task: '' } })], resolved: [], unavailable: false });
  const first = target.querySelector('[data-question-id="q1"]')!;
  expect(first.querySelector('h2')?.textContent).toBe('Which supplier?');
  expect(first.textContent).toContain('Two quotes.');
  expect(first.querySelector('[data-testid="waiting-recommendation"] h3')?.textContent).toBe('Recommendation');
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
  await render({ items: [item({ link: 'https://example.com/x', linkHost: 'example.com' })], resolved: [], unavailable: false });
  const a = target.querySelector('[data-question-id="q1"] a')!;
  expect(a.getAttribute('rel')).toBe('noopener noreferrer');
  expect(text('[data-question-id="q1"] [data-testid="waiting-link-host"]')).toBe('(example.com)');
  expect(target.querySelector('form')?.getAttribute('action')).toBe('?/answer');
  expect(target.querySelector('button[formaction="?/dismiss"]')).not.toBeNull();
});

it('after an answer: the item is gone, the outcome is announced, and it is in "recently decided"', async () => {
  await render(
    { items: [], resolved: [item({ status: 'answered', answer: 'Northfield', revision: 2 })], unavailable: false },
    { done: 'answered', id: 'q1' },
  );
  expect(text('[data-testid="waiting-status"]')).toContain('Answered.');
  expect(text('[data-testid="waiting-resolved"]')).toContain('Your answer: Northfield');
  expect(target.querySelector('form[action="?/reopen"]')).not.toBeNull();
});

it('a stale answer is explained on its own item', async () => {
  await render({ items: [item()], resolved: [], unavailable: false }, { code: 'stale', id: 'q1' });
  expect(text('[data-question-id="q1"] [role="alert"]')).toContain('already decided');
});

it('labels the task as the requester’s own in Spanish too', async () => {
  await render({ items: [item()], resolved: [], unavailable: false }, undefined, 'es');
  expect(text('[data-question-id="q1"]')).toContain('tarea indicada por quien lo planteó: Weekly reorder');
});

it('renders in Spanish', async () => {
  await render({ items: [], resolved: [], unavailable: false }, undefined, 'es');
  expect(text('h1')).toBe('Preguntas que esperan tu respuesta');
  expect(text('[data-testid="waiting-empty"]')).toContain('Ninguna pregunta espera tu respuesta');
});

it('says how many are waiting when the page cannot show them all', async () => {
  await render({ items: [item()], pendingTotal: 3, resolved: [], unavailable: false });
  expect(text('[data-testid="waiting-more"]')).toBe('Showing 1 of 3 waiting decisions. Decide some to see the rest.');
  await unmount(instance!);
  instance = undefined;
  await render({ items: [item()], pendingTotal: 3, resolved: [], unavailable: false }, undefined, 'es');
  expect(text('[data-testid="waiting-more"]')).toContain('1 de 3');
  await unmount(instance!);
  instance = undefined;
  await render({ items: [item()], pendingTotal: 1, resolved: [], unavailable: false });
  expect(target.querySelector('[data-testid="waiting-more"]')).toBeNull();
});

it('labels an item raised before per-conversation roots as an earlier conversation', async () => {
  await render({ items: [item({ raisedBy: { kind: 'earlier', name: '', task: '' } })], resolved: [], unavailable: false });
  expect(text('[data-question-id="q1"]')).toContain('Raised in an earlier conversation');
  expect(text('[data-question-id="q1"]')).not.toContain('Raised by the assistant');
});

it('ignores a second press while the first answer is being saved, then frees the buttons', async () => {
  await render({ items: [item()], resolved: [], unavailable: false });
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
