import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../i18n/catalog.js';
import { M } from '../arena.messages.js';
import Harness from './__tests__/arena-context-harness.svelte';
import PromptArenaPanel from './PromptArenaPanel.svelte';

const mounted: ReturnType<typeof mount>[] = [];
afterEach(() => {
  for (const component of mounted.splice(0)) unmount(component);
  document.body.innerHTML = '';
});
const runners = [
  {
    key: 'app.summarize',
    template: 'Current {text}',
    fixtures: [{ id: 'welcome', label: 'Welcome article' }],
  },
];
const blind = {
  id: 'experiment',
  key: 'app.summarize',
  pairs: [
    {
      id: 'pair',
      input: { text: 'article' },
      status: 'complete' as const,
      outputs: [
        { side: 'A' as const, text: 'First response', failed: false },
        { side: 'B' as const, text: 'Second response', failed: false },
      ],
    },
  ],
};
const metrics = [
  {
    variant: 'current' as const,
    wins: 0,
    judgedPairs: 1,
    winRate: 0,
    cost: 0.001,
    latencyMs: 4,
    tokens: 12,
    uncostedCalls: 0,
  },
  {
    variant: 'draft' as const,
    wins: 1,
    judgedPairs: 1,
    winRate: 1,
    cost: 0,
    latencyMs: 5,
    tokens: 14,
    uncostedCalls: 1,
  },
];
function render(props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  mounted.push(
    mount(PromptArenaPanel, {
      target,
      props: { runners, contextKey: 'user:tenant-a', ...props },
    }),
  );
  flushSync();
  return target;
}
function change(
  element: HTMLSelectElement | HTMLTextAreaElement,
  value: string,
) {
  element.value = value;
  element.dispatchEvent(
    new Event(element instanceof HTMLSelectElement ? 'change' : 'input', {
      bubbles: true,
    }),
  );
  flushSync();
}
function select(target: HTMLElement) {
  change(target.querySelector('select')!, 'app.summarize');
}
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  flushSync();
}
function button(target: HTMLElement, label: string) {
  return [...target.querySelectorAll('button')].find(
    (item) => item.textContent === label,
  )!;
}

it('executes a registered fixture, presents blind outputs, judges, shows metrics and promotes', async () => {
  const onExecute = vi.fn(async () => blind);
  const onJudge = vi.fn(async () => ({
    experiment: {
      ...blind,
      pairs: [
        {
          ...blind.pairs[0],
          decision: 'B' as const,
          variants: [
            {
              side: 'A' as const,
              variant: 'current' as const,
              runId: 'run-a',
              usageIds: ['usage-a'],
            },
            {
              side: 'B' as const,
              variant: 'draft' as const,
              runId: 'run-b',
              usageIds: ['usage-b'],
            },
          ],
        },
      ],
    },
    metrics,
  }));
  const onPromote = vi.fn(async () => undefined);
  const target = render({
    onExecute,
    onJudge,
    onPromote,
    promotionScopes: ['tenant'],
  });
  select(target);
  expect(target.querySelector('textarea')?.value).toBe('Current {text}');
  change(target.querySelector('textarea')!, 'Alternative {text}');
  target
    .querySelector('form')!
    .dispatchEvent(
      new SubmitEvent('submit', { bubbles: true, cancelable: true }),
    );
  await settle();
  expect(onExecute).toHaveBeenCalledWith({
    key: 'app.summarize',
    draft: 'Alternative {text}',
    inputs: [{ fixtureId: 'welcome' }],
  });
  expect(target.textContent).toContain('First response');
  expect(target.textContent).not.toMatch(/run-a|usage-a|draft|Judgement/);
  button(target, 'Prefer B').click();
  await settle();
  expect(onJudge).toHaveBeenCalledWith('experiment', 'pair', 'B');
  expect(target.textContent).toContain('Judgement: B');
  expect(target.textContent).toContain('100.0%');
  expect(target.textContent).toContain('1 uncosted');
  expect(target.textContent).toContain('draft');
  button(target, 'Promote winner to tenant').click();
  await settle();
  expect(onPromote).toHaveBeenCalledWith('experiment', 'tenant');
  expect(target.textContent).toContain('Winning template promoted');
});

it('accepts ad hoc JSON and reports malformed JSON and host callback failures', async () => {
  const onExecute = vi.fn(async () => {
    throw new Error('Permission denied');
  });
  const target = render({ onExecute });
  select(target);
  change(target.querySelectorAll('select')[1], '');
  change(target.querySelectorAll('textarea')[1], '{broken');
  target
    .querySelector('form')!
    .dispatchEvent(new SubmitEvent('submit', { cancelable: true }));
  await settle();
  expect(onExecute).not.toHaveBeenCalled();
  expect(target.querySelector('[role="status"]')).not.toBeNull();
  change(target.querySelectorAll('textarea')[1], '{"text":"hello"}');
  target
    .querySelector('form')!
    .dispatchEvent(new SubmitEvent('submit', { cancelable: true }));
  await settle();
  expect(onExecute).toHaveBeenCalledWith(
    expect.objectContaining({ inputs: [{ input: { text: 'hello' } }] }),
  );
  expect(target.textContent).toContain('Permission denied');
});

it('shows failures without judgement controls and disables unavailable callbacks', async () => {
  const target = render({
    onExecute: async () => ({
      ...blind,
      pairs: [
        {
          ...blind.pairs[0],
          status: 'failed',
          outputs: [{ side: 'A', failed: true }],
        },
      ],
    }),
  });
  select(target);
  target
    .querySelector('form')!
    .dispatchEvent(new SubmitEvent('submit', { cancelable: true }));
  await settle();
  expect(target.textContent).toContain('Execution failed');
  expect(target.textContent).not.toContain('Prefer A');
  expect(target.textContent).not.toContain('Promote');
  const noCallbacks = render();
  select(noCallbacks);
  expect(button(noCallbacks, 'Run comparison').disabled).toBe(true);
  expect(render({ runners: [] }).textContent).toContain('No runnable prompts');
});

it('uses host translations for accessible labels and parameterized arena copy', async () => {
  const target = document.createElement('div');
  document.body.appendChild(target);
  mounted.push(
    mount(Harness, {
      target,
      props: {
        panel: { runners, onExecute: async () => blind },
        messages: {
          'prompts.arena.heading': 'Arène de prompts',
          'prompts.arena.output': 'Résultat {side}',
          'prompts.arena.prefer': 'Préférer {side}',
        },
      },
    }),
  );
  flushSync();
  expect(target.querySelector('section')?.getAttribute('aria-label')).toBe(
    'Arène de prompts',
  );
  expect(target.querySelector('h2')?.textContent).toBe('Arène de prompts');
  expect(target.textContent).toContain('Choose a prompt');
  select(target);
  button(target, 'Run comparison').click();
  await settle();
  expect(target.textContent).toContain('Résultat A');
  expect(target.textContent).toContain('Préférer B');
  expect(target.textContent).toContain('First response');
  expect(target.textContent).not.toMatch(/current|draft/);
});

it('renders the owned Spanish Arena catalog and preserves blind host outputs', async () => {
  const messages = Object.fromEntries(
    messageCatalog.messages
      .filter(
        ({ key, locale }) =>
          locale === 'es' && key.startsWith('prompts.arena.'),
      )
      .map(({ key, template }) => [key, template]),
  );
  expect(Object.keys(messages).sort()).toEqual(Object.keys(M).sort());

  const target = document.createElement('div');
  document.body.append(target);
  mounted.push(
    mount(Harness, {
      target,
      props: {
        panel: { runners, onExecute: async () => blind },
        locale: 'es',
        messages,
      },
    }),
  );
  flushSync();
  expect(target.querySelector('section')?.getAttribute('aria-label')).toBe(
    'Comparador de prompts',
  );
  select(target);
  button(target, 'Ejecutar comparación').click();
  await settle();
  expect(target.textContent).toContain('Resultado A');
  expect(target.textContent).toContain('Prefiero B');
  expect(target.textContent).toContain('First response');
});

it('clears tenant drafts/results and ignores stale responses when request context changes', async () => {
  let finish!: (view: typeof blind) => void;
  const onExecute = vi.fn(
    () =>
      new Promise<typeof blind>((resolve) => {
        finish = resolve;
      }),
  );
  const target = document.createElement('div');
  document.body.appendChild(target);
  const harness = mount(Harness, {
    target,
    props: { panel: { runners, onExecute } },
  });
  mounted.push(harness);
  flushSync();
  select(target);
  target
    .querySelector('form')!
    .dispatchEvent(new SubmitEvent('submit', { cancelable: true }));
  await settle();
  expect(target.textContent).toContain('Working');
  harness.setContextKey('tenant-b');
  flushSync();
  expect(target.querySelector('textarea')).toBeNull();
  expect(target.querySelector('select')!.value).toBe('');
  finish(blind);
  await settle();
  expect(target.textContent).not.toContain('First response');
  expect(target.textContent).not.toContain('Working');
});
