import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import type { InferenceComparisonView } from '../types.js';
import HistoryContextHarness from './__tests__/history-context-harness.svelte';
import HistoryI18nHarness from './__tests__/history-i18n-harness.svelte';
import InferenceSettingsPanel from './InferenceSettingsPanel.svelte';

let component: ReturnType<typeof mount> | undefined;
afterEach(() => {
  if (component) unmount(component);
  document.body.innerHTML = '';
});
async function settle() {
  await tick();
  await Promise.resolve();
  flushSync();
}
function click(target: HTMLElement, text: string) {
  const button = [...target.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === text,
  );
  expect(button).toBeTruthy();
  button!.click();
  flushSync();
}
function fill(target: HTMLElement, selector: string, value: string) {
  const input = target.querySelector<HTMLInputElement>(selector)!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}
const side = {
  selector: { templateHash: 'one' },
  calls: 2,
  blocked: 1,
  promptTokens: 4,
  completionTokens: 2,
  totalTokens: 6,
  estimatedCost: 0.2,
  uncostedCalls: 1,
  meanCost: 0.2,
  latencyMs: { p50: 10, p90: 20, p95: 30, p99: 40 },
  fallbackRate: 0.5,
  degradedRate: null,
  meanScore: null,
  evaluations: { rejected: 1 },
  transcriptCount: 1,
  transcripts: [
    { id: 'ref-one', callId: 'call-one', labels: ['rejected'], worstScore: 0 },
  ],
};
it('discovers history in Usage, selects two hashes and links exact calls with metrics', async () => {
  const onHistory = vi.fn(async () => ({
    promptKey: 'test.prompt',
    hashes: ['one', 'two', null].map((templateHash) => ({
      templateHash,
      calls: 2,
      blocked: 0,
      layers: ['tenant'],
      models: ['openai:two'],
      firstSeen: '2026-01-01',
      lastSeen: '2026-01-02',
    })),
  }));
  const onCompare = vi.fn(
    async () =>
      ({
        promptKey: 'test.prompt',
        since: null,
        until: null,
        costBasis: 'recorded',
        a: side,
        b: { ...side, selector: { templateHash: 'two' } },
        rows: 4,
        unmatched: 0,
        inBoth: 0,
        excluded: { externalAgent: 1 },
      }) as InferenceComparisonView,
  );
  const transcriptHref = vi.fn(
    (filters) => `/transcripts?${new URLSearchParams(filters)}`,
  );
  const target = document.createElement('div');
  document.body.append(target);
  component = mount(InferenceSettingsPanel, {
    target,
    props: { onHistory, onCompare, transcriptHref },
  });
  flushSync();
  click(target, 'Usage');
  await settle();
  fill(target, 'input[name="promptKey"]', 'test.prompt');
  target
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  expect(onHistory).toHaveBeenCalledWith({ promptKey: 'test.prompt' });
  const rows = target.querySelectorAll('tbody tr');
  (rows[0].querySelectorAll('button')[0] as HTMLButtonElement).click();
  (rows[1].querySelectorAll('button')[1] as HTMLButtonElement).click();
  flushSync();
  expect((rows[2].querySelector('button') as HTMLButtonElement).disabled).toBe(
    true,
  );
  target
    .querySelectorAll('form')[1]
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  expect(onCompare).toHaveBeenCalledWith({
    promptKey: 'test.prompt',
    a: { templateHash: 'one' },
    b: { templateHash: 'two' },
  });
  const metricCells = (label: string) => {
    const row = [...target.querySelectorAll('tr')].find(
      (item) => item.querySelector('th')?.textContent?.trim() === label,
    );
    return [...row!.querySelectorAll('td')].map((cell) =>
      cell.textContent?.trim(),
    );
  };
  expect(metricCells('Uncosted calls')).toEqual(['1', '1']);
  expect(metricCells('Estimated cost (USD)')).toEqual(['$0.2000', '$0.2000']);
  expect(metricCells('Mean cost (costed calls)')).toEqual([
    '$0.2000',
    '$0.2000',
  ]);
  expect(target.textContent).toContain('50.0%');
  expect(target.textContent).toContain('rejected');
  expect(target.textContent).toContain('4');
  expect(transcriptHref).toHaveBeenCalledWith({
    callId: 'call-one',
    promptKey: 'test.prompt',
  });
  expect(target.querySelector('a')?.getAttribute('href')).toContain(
    'callId=call-one',
  );
});
it('shows an actionable error after rejected history reads', async () => {
  const target = document.createElement('div');
  document.body.append(target);
  component = mount(InferenceSettingsPanel, {
    target,
    props: {
      onHistory: async () => {
        throw new Error('secret');
      },
    },
  });
  flushSync();
  click(target, 'Usage');
  await settle();
  fill(target, 'input[name="promptKey"]', 'empty');
  target
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  expect(target.querySelector('[role="alert"]')?.textContent).toContain(
    'Try again',
  );
  expect(target.textContent).not.toContain('secret');
});

it('discards a pending historical read when the tenant context changes', async () => {
  let finish!: (value: { promptKey: string; hashes: [] }) => void;
  const target = document.createElement('div');
  document.body.append(target);
  component = mount(HistoryContextHarness, {
    target,
    props: {
      onHistory: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    },
  });
  flushSync();
  click(target, 'Usage');
  await settle();
  fill(target, 'input[name="promptKey"]', 'private.tenant-one');
  target
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  expect(target.textContent).toContain('Loading recorded usage');
  click(target, 'Switch tenant');
  await settle();
  finish({ promptKey: 'private.tenant-one', hashes: [] });
  await settle();
  expect(target.textContent).not.toContain('private.tenant-one');
  expect(target.textContent).not.toContain('Loading recorded usage');
  expect(
    target.querySelector<HTMLInputElement>('input[name="promptKey"]')!.value,
  ).toBe('');
});

it.each([
  [
    'es',
    'Historial de plantillas y comparación de solicitudes registradas',
    'Valor del lado A',
    'Plantillas de {promptKey}',
    'ltr',
  ],
  [
    'ar',
    'سجل القوالب ومقارنة الطلبات المسجلة',
    'قيمة الجانب أ',
    'قوالب {promptKey}',
    'rtl',
  ],
])('uses the host %s snapshot for visible copy, accessible names and placeholders', async (locale, heading, sideLabel, historyTitle, direction) => {
  const target = document.createElement('div');
  document.body.append(target);
  const onHistory = vi.fn(async () => ({
    promptKey: '<private.prompt>',
    hashes: [],
  }));
  component = mount(HistoryI18nHarness, {
    target,
    props: {
      locale,
      messages: {
        'inference.prompt_history.heading': heading,
        'inference.prompt_history.side_a_value': sideLabel,
        'inference.prompt_history.history_title': historyTitle,
      },
      onHistory,
      onCompare: vi.fn(),
    },
  });
  await settle();
  expect(target.querySelector('h3')?.textContent).toBe(heading);
  expect(
    target.querySelector('input[aria-label]')?.getAttribute('aria-label'),
  ).toBe(sideLabel);
  expect(target.querySelector('[lang]')?.getAttribute('dir')).toBe(direction);
  fill(target, 'input[name="promptKey"]', '<private.prompt>');
  target
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  expect(onHistory).toHaveBeenCalledWith({ promptKey: '<private.prompt>' });
  expect(target.querySelector('h4')?.textContent).toBe(
    historyTitle.replace('{promptKey}', '<private.prompt>'),
  );
  expect(target.querySelector('private')).toBeNull();
});
