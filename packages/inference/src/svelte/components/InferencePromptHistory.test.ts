import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../i18n/catalog.js';
import type { InferenceComparisonView } from '../types.js';
import HistoryContextHarness from './__tests__/history-context-harness.svelte';
import HistoryI18nHarness from './__tests__/history-i18n-harness.svelte';
import PanelContextHarness from './__tests__/panel-context-harness.svelte';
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

const packageSnapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === locale)
      .map((message) => [message.key, message.template]),
  ),
});
const captionKey = 'inference.prompt_history.recorded_cost_basis';
function runComparison(target: HTMLElement, locale: string) {
  const messages = packageSnapshot(locale).messages;
  fill(target, 'input[name="promptKey"]', 'literal.user.prompt');
  fill(
    target,
    `input[aria-label="${messages['inference.prompt_history.side_a_value']}"]`,
    'one',
  );
  fill(
    target,
    `input[aria-label="${messages['inference.prompt_history.side_b_value']}"]`,
    'two',
  );
  click(target, messages['inference.prompt_history.run_compare']);
}
const recordedComparison: InferenceComparisonView = {
  promptKey: 'literal.user.prompt',
  since: null,
  until: null,
  costBasis: 'Canonical recorded-rate diagnostic; keep exact source data.',
  a: side,
  b: { ...side, selector: { templateHash: 'two' } },
  rows: 4,
  unmatched: 0,
  inBoth: 0,
  excluded: { externalAgent: 1 },
};
it('updates an existing load failure on locale changes without retrying or resetting the prompt', async () => {
  const target = document.createElement('div');
  document.body.append(target);
  const onHistory = vi.fn(async () => {
    throw new Error('private server detail');
  });
  const en = packageSnapshot('en'),
    es = packageSnapshot('es');
  const mounted = mount(HistoryI18nHarness, {
    target,
    props: { ...en, onHistory },
  });
  component = mounted;
  await settle();
  fill(target, 'input[name="promptKey"]', 'literal.user.prompt');
  click(target, en.messages['inference.prompt_history.load_history']);
  await settle();
  expect(target.querySelector('[role="alert"]')?.textContent).toBe(
    en.messages['inference.prompt_history.load_error'],
  );
  mounted.switchLocale(es);
  await settle();
  expect(target.querySelector('[role="alert"]')?.textContent).toBe(
    es.messages['inference.prompt_history.load_error'],
  );
  expect(
    target.querySelector<HTMLInputElement>('input[name="promptKey"]')?.value,
  ).toBe('literal.user.prompt');
  mounted.switchLocale(en);
  await settle();
  expect(target.querySelector('[role="alert"]')?.textContent).toBe(
    en.messages['inference.prompt_history.load_error'],
  );
  expect(onHistory).toHaveBeenCalledTimes(1);
  expect(target.textContent).not.toContain('private server detail');
});
it('projects only the explicit stock cost caption on locale changes, leaving the canonical comparison intact', async () => {
  const target = document.createElement('div');
  document.body.append(target);
  const result = structuredClone(recordedComparison),
    raw = JSON.stringify(result);
  const onCompare = vi.fn(async () => result);
  const es = packageSnapshot('es'),
    en = packageSnapshot('en');
  const mounted = mount(HistoryI18nHarness, {
    target,
    props: { ...es, onCompare, costBasisCaptionKey: captionKey },
  });
  component = mounted;
  await settle();
  runComparison(target, 'es');
  await settle();
  expect(target.textContent).toContain(es.messages[captionKey]);
  expect(target.textContent).not.toContain(result.costBasis);
  mounted.switchLocale(en);
  await settle();
  expect(target.textContent).toContain(en.messages[captionKey]);
  expect(target.textContent).toContain('literal.user.prompt');
  expect(JSON.stringify(result)).toBe(raw);
  expect(onCompare).toHaveBeenCalledTimes(1);
});
it.each([
  'Caller-owned cost note',
  packageSnapshot('en').messages[captionKey],
])('preserves a literal caller cost basis without an explicit view caption: %s', async (costBasis) => {
  const target = document.createElement('div');
  document.body.append(target);
  const result = { ...structuredClone(recordedComparison), costBasis };
  component = mount(HistoryI18nHarness, {
    target,
    props: { ...packageSnapshot('es'), onCompare: async () => result },
  });
  await settle();
  runComparison(target, 'es');
  await settle();
  expect(target.textContent).toContain(costBasis);
  expect(target.textContent).not.toContain(
    packageSnapshot('es').messages[captionKey],
  );
  expect(result.costBasis).toBe(costBasis);
});

function comparison(promptKey: string): InferenceComparisonView {
  return {
    promptKey,
    since: null,
    until: null,
    costBasis: 'literal recorded basis',
    a: side,
    b: side,
    rows: 2,
    unmatched: 0,
    inBoth: 0,
    excluded: { externalAgent: 0 },
  };
}

it.each([
  ['defaults', undefined],
  ['tiers', null],
  ['explicit', 'tenant-a'],
] as const)('clears held and delayed history on actual panel %s replacement', async (change, key) => {
  const target = document.createElement('div');
  document.body.append(target);
  let complete: ((value: InferenceComparisonView) => void) | undefined;
  const onCompare = vi
    .fn()
    .mockResolvedValueOnce(comparison('held.private'))
    .mockImplementationOnce(
      () =>
        new Promise<InferenceComparisonView>((resolve) => {
          complete = resolve;
        }),
    )
    .mockResolvedValueOnce(comparison('new.public'));
  const onHistory = vi.fn(async () => ({
    promptKey: 'held.history',
    hashes: [],
  }));
  const harness = mount(PanelContextHarness, {
    target,
    props: { initial: [], contextKey: key, onHistory, onCompare },
  });
  component = harness;
  flushSync();
  click(target, 'Usage');
  const [historyForm, compareForm] = target.querySelectorAll<HTMLFormElement>(
    '[data-testid="inference-prompt-history"] form',
  );
  const [leftKind, rightKind] = compareForm.querySelectorAll('select');
  const kinds = () => [leftKind.value, rightKind.value];
  const selectKinds = () => {
    leftKind.value = 'model';
    leftKind.dispatchEvent(new Event('change', { bubbles: true }));
    rightKind.value = 'tier';
    rightKind.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
  };
  const requestComparison = (query: string, a: string, b: string) => {
    fill(target, 'input[name="promptKey"]', query);
    const [leftInput, rightInput] = compareForm.querySelectorAll('input');
    for (const [input, value] of [
      [leftInput, a],
      [rightInput, b],
    ] as const) {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    flushSync();
    compareForm.querySelector('button')!.click();
  };
  fill(target, 'input[name="promptKey"]', 'held.history');
  historyForm.querySelector('button')!.click();
  await settle();
  expect(target.textContent).toContain('held.history');
  selectKinds();
  requestComparison('held.private', 'private-model', 'great');
  await settle();
  expect(onCompare).toHaveBeenNthCalledWith(1, {
    promptKey: 'held.private',
    a: { model: 'private-model' },
    b: { tier: 'great' },
  });
  expect(target.textContent).toContain('held.private');
  expect(target.textContent).toContain('ref-one');

  if (change === 'explicit') {
    harness.resetDefaults();
    harness.setTiers([]);
    await settle();
    expect(target.textContent).toContain('held.private');
    expect(kinds()).toEqual(['model', 'tier']);
  }
  const reset = (nextKey: string) => {
    if (change === 'defaults') harness.resetDefaults();
    else if (change === 'tiers') harness.setTiers([]);
    else harness.setContextKey(nextKey);
    flushSync();
  };
  reset('tenant-next');
  expect.soft(kinds()).toEqual(['templateHash', 'templateHash']);
  expect(target.textContent).not.toContain('held.history');
  expect(target.textContent).not.toContain('held.private');
  expect(target.textContent).not.toContain('ref-one');
  expect(
    target.querySelector<HTMLInputElement>('input[name="promptKey"]')?.value,
  ).toBe('');
  selectKinds();
  requestComparison('delayed.private', 'older-model', 'cheap');
  await settle();
  if (!complete) throw new Error('Previous comparison was not started');
  reset('tenant-latest');
  expect.soft(kinds()).toEqual(['templateHash', 'templateHash']);
  complete(comparison('delayed.private'));
  await settle();
  expect(target.textContent).not.toContain('delayed.private');
  expect(target.textContent).not.toContain('ref-one');
  requestComparison('new.public', 'fresh-hash-a', 'fresh-hash-b');
  await settle();
  expect(onCompare).toHaveBeenNthCalledWith(3, {
    promptKey: 'new.public',
    a: { templateHash: 'fresh-hash-a' },
    b: { templateHash: 'fresh-hash-b' },
  });
  expect(target.textContent).toContain('new.public');
});

it('formats the same held comparison as locale changes without a new read', async () => {
  const target = document.createElement('div');
  document.body.append(target);
  const numericSide = {
    ...side,
    totalTokens: 12345,
    estimatedCost: 0.125,
    fallbackRate: 0.125,
    meanScore: 1.2345678,
  };
  const outcome = {
    ...comparison('literal.prompt'),
    a: numericSide,
    b: numericSide,
  };
  const onCompare = vi.fn(async () => outcome);
  const harness = mount(HistoryI18nHarness, {
    target,
    props: { locale: 'en-US', messages: {}, onCompare },
  });
  component = harness;
  flushSync();
  fill(target, 'input[name="promptKey"]', 'literal.prompt');
  target
    .querySelectorAll('form')[1]
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  for (const locale of ['en-US', 'es-ES']) {
    harness.switchLocale({ locale, messages: {} });
    flushSync();
    const cells = [...target.querySelectorAll('td')].map(
      (cell) => cell.textContent,
    );
    expect(cells).toContain(
      new Intl.NumberFormat(locale, {
        style: 'percent',
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }).format(0.125),
    );
    expect(cells).toContain(
      new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: 4,
        maximumFractionDigits: 4,
      }).format(0.125),
    );
    expect(cells).toContain(new Intl.NumberFormat(locale).format(12345));
    expect(cells).toContain(
      new Intl.NumberFormat(locale, { maximumSignificantDigits: 21 }).format(
        1.2345678,
      ),
    );
    expect(cells).toContain('–');
    expect(target.textContent).toContain('literal recorded basis');
  }
  expect(onCompare).toHaveBeenCalledTimes(1);
  expect(numericSide.estimatedCost).toBe(0.125);
});
