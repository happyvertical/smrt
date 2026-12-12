import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import AssistantPanel from '../lib/assistant/AssistantPanel.svelte';
import ChangesPill from '../lib/components/ChangesPill.svelte';
import ImportReview from '../lib/components/ImportReview.svelte';
import History from '../routes/history/+page.svelte';
import { card, changes } from '../test/changes-fixtures.js';
import { description, versions } from '../test/draft-fixtures.js';
import Harness from './__tests__/AcceptedFindingsHarness.svelte';
import { messageCatalog } from './catalog.js';

const RAW = 'Host {name} $19 app_shell.page.approved';
const messages = (locale: string) =>
  Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  );
let target: HTMLDivElement;
let instance: ReturnType<typeof mount>;
afterEach(async () => {
  if (instance) await unmount(instance);
  target?.remove();
  vi.unstubAllGlobals();
});
async function render(
  component: Component<never>,
  viewProps: Record<string, unknown>,
) {
  target = document.createElement('div');
  document.body.append(target);
  const store = createI18nContext({ locale: 'en', messages: messages('en') });
  instance = mount(Harness, {
    target,
    props: {
      store,
      component: component as Component<Record<string, unknown>>,
      viewProps,
    },
  });
  await tick();
  return store;
}
for (const count of [1, 2])
  it(`B12 mounted history details caption ${count} switches en-es-en without changing human summaries`, async () => {
    const rows = [
      versions[0],
      ...versions.slice(1, 1 + count).map((v, i) => ({
        ...v,
        current: i === count - 1,
        humanSummary: `${RAW} ${i}`,
      })),
    ];
    const data = {
      versions: rows,
      description: description('live'),
      changes: null,
    };
    const before = structuredClone(data);
    const store = await render(History, { data });
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = { locale, messages: messages(locale) };
      await tick();
      expect(target.querySelector('details summary')?.textContent).toBe(
        locale === 'es'
          ? `${count} ${count === 1 ? 'cambio' : 'cambios'}`
          : `${count} ${count === 1 ? 'change' : 'changes'}`,
      );
      expect(target.textContent).toContain(RAW);
    }
    expect(data).toEqual(before);
  });
it('B13 mounted import findings translate only null expected/actual sentinels and retain all raw value distinctions en-es-en', async () => {
  const values = [
    null,
    undefined,
    'blank',
    0,
    false,
    '',
    'NULL',
    'SELECT {name} $19 app_shell.page.approved',
  ];
  const current = {
    id: 'r',
    state: 'done',
    status: 'review',
    step: 'review',
    stopReason: null,
    draftId: 'd',
    plan: {
      tables: [
        {
          key: 't',
          label: RAW,
          source: { sheet: RAW, range: 'A1' },
          fields: [],
        },
      ],
    },
    findings: values.map((value, i) => ({
      code: 'calculated-mismatch',
      table: 't',
      sheet: `row-${i}`,
      count: 1,
      expected: value,
      actual: value,
    })),
  };
  const before = structuredClone(current);
  const store = await render(ImportReview, { current });
  for (const locale of ['en', 'es', 'en']) {
    store.snapshot = { locale, messages: messages(locale) };
    await tick();
    const rows = [...target.querySelectorAll('li')];
    expect(rows).toHaveLength(values.length);
    values.forEach((v, i) => {
      const text = rows[i].textContent ?? '';
      expect(text).toContain(RAW);
      if (v === undefined) {
        expect(text).not.toContain(locale === 'es' ? 'esperado' : 'expected');
        expect(text).not.toContain(locale === 'es' ? 'encontrado' : '· found');
      } else if (v === null) {
        expect(
          text.match(new RegExp(locale === 'es' ? 'en blanco' : 'blank', 'g')),
        ).toHaveLength(2);
      } else {
        expect(text).not.toContain('en blanco');
        expect(text).toContain(
          `${locale === 'es' ? '· esperado' : '· expected'} ${String(v)}`,
        );
        expect(text).toContain(
          `${locale === 'es' ? '· encontrado' : '· found'} ${String(v)}`,
        );
      }
    });
  }
  expect(current).toEqual(before);
});
for (const count of [0, 1, 2])
  for (const state of ['ok', 'checking', 'blocked'] as const)
    it(`F-C mounted pill count${count} ${state} preserves aria/countchip and switches en-es-en`, async () => {
      const value = changes({
        count,
        checkState: state,
        canApply: state === 'ok',
        blockers: state === 'blocked' ? [{ code: 'raw', message: RAW }] : [],
      });
      const before = structuredClone(value);
      const store = await render(ChangesPill, { changes: value });
      for (const locale of ['en', 'es', 'en']) {
        store.snapshot = { locale, messages: messages(locale) };
        await tick();
        const pill = target.querySelector('[data-testid="changes-pill"]');
        if (!count) {
          expect(pill).toBeNull();
          continue;
        }
        const waiting =
          locale === 'es'
            ? `${count} ${count === 1 ? 'cambio pendiente' : 'cambios pendientes'}`
            : `${count} ${count === 1 ? 'change' : 'changes'} waiting`;
        expect(pill?.getAttribute('aria-label')).toContain(waiting);
        expect(pill?.getAttribute('data-state')).toBe(
          state === 'ok' ? 'ready' : state,
        );
        const long = pill?.querySelector(
          '.smrt-changes-pill__long',
        )?.textContent;
        const short = pill?.querySelector(
          '.smrt-changes-pill__short',
        )?.textContent;
        const badge = pill?.querySelector('[data-smrt-component="Badge"]');
        if (state === 'ok') {
          expect(badge?.textContent).toBe(String(count));
          expect(badge?.getAttribute('aria-hidden')).toBe('true');
          expect(long).toBe(waiting.replace(/^\d+ /, ''));
          expect(short).toBe(long);
        } else if (state === 'checking') {
          expect(badge).toBeNull();
          expect(long).toBe(waiting);
          expect(short).toBe(waiting);
        } else {
          expect(badge?.textContent).toBe('!');
          expect(badge?.getAttribute('aria-hidden')).toBe('true');
          expect(long).toContain(waiting);
        }
      }
      expect(value).toEqual(before);
    });
for (const count of [0, 1, 2])
  for (const state of ['ok', 'checking', 'blocked'] as const)
    it(`F-A/F-C mounted raw successful step and reply count${count} ${state} preserve payloads en-es-en`, async () => {
      const raw =
        count === 0
          ? 'Change your app'
          : count === 1
            ? 'Cambiar tu aplicación'
            : 'app_shell.page.approved $19';
      const events = [
        { type: 'tool_call', id: 'h', name: 'custom_tool', args: '{}' },
        {
          type: 'tool_result',
          id: 'h',
          name: 'custom_tool',
          ok: true,
          summary: raw,
        },
        { type: 'changes_block' },
        { type: 'done', stop: 'complete' },
      ];
      const eventBefore = structuredClone(events);
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input) => {
          const p = String(input);
          return new Response(
            p.includes('/turn')
              ? events
                  .map((e) => `event: turn\ndata: ${JSON.stringify(e)}\n\n`)
                  .join('')
              : JSON.stringify(
                  p.includes('/status')
                    ? { configured: true }
                    : p.includes('/threads')
                      ? { threads: [] }
                      : { approvals: [] },
                ),
            {
              headers: p.includes('/turn')
                ? { 'content-type': 'text/event-stream' }
                : {},
            },
          );
        }),
      );
      const value = changes({
        count,
        cards: Array.from({ length: count }, (_, i) => card({ id: `c${i}` })),
        checkState: state,
        canApply: state === 'ok',
        applyNow: true,
        blockers: state === 'blocked' ? [{ code: 'raw', message: RAW }] : [],
      });
      const before = structuredClone(value);
      const store = await render(AssistantPanel, {
        open: true,
        changes: value,
      });
      await vi.waitFor(() =>
        expect(target.querySelector('textarea')?.disabled).toBe(false),
      );
      const field = target.querySelector('textarea');
      if (!field) throw Error('Missing input');
      field.value = 'Describe history';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      target
        .querySelector('form')
        ?.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
      await vi.waitFor(() =>
        expect(
          target.querySelector('.smrt-assistant-panel__steps')?.textContent ??
            target.textContent,
        ).toContain(raw),
      );
      for (const locale of ['en', 'es', 'en']) {
        store.snapshot = { locale, messages: messages(locale) };
        await tick();
        expect(target.textContent).toContain(raw);
        const block = target.querySelector('[data-testid="changes-block"]');
        if (!count) expect(block).toBeNull();
        else {
          expect(block?.getAttribute('aria-label')).toBe(
            locale === 'es'
              ? `${count} ${count === 1 ? 'cambio pendiente' : 'cambios pendientes'}`
              : `${count} ${count === 1 ? 'change' : 'changes'} waiting`,
          );
          expect(
            block?.querySelector('.smrt-assistant-panel__count')?.textContent,
          ).toBe(String(count));
        }
      }
      expect(value).toEqual(before);
      expect(events).toEqual(eventBefore);
    });
