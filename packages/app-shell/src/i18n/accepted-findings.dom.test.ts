import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import AssistantPanel from '../lib/assistant/AssistantPanel.svelte';
import Approvals from '../routes/approvals/+page.svelte';
import History from '../routes/history/+page.svelte';
import { card, changes, noChanges } from '../test/changes-fixtures.js';
import { description, versions } from '../test/draft-fixtures.js';
import { result } from '../test/report-fixtures.js';
import Harness from './__tests__/AcceptedFindingsHarness.svelte';
import { messageCatalog } from './catalog.js';
import { interfaceCount } from './count.js';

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
  locale = 'en',
) {
  target = document.createElement('div');
  document.body.append(target);
  const store = createI18nContext({ locale, messages: messages(locale) });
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
const click = async (label: string, scope: ParentNode = target) => {
  const button = [...scope.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === label,
  );
  expect(button, label).toBeDefined();
  button!.click();
  await tick();
};

for (const locale of ['en', 'es']) {
  for (const approve of [true, false])
    it(`translates the actual ${approve ? 'approve' : 'deny'} result in ${locale} without changing the supplied summary`, async () => {
      const literal = 'Customer {name} app_shell.page.approved';
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(
              JSON.stringify({ status: approve ? 'approved' : 'denied' }),
            ),
        ),
      );
      await render(
        Approvals,
        {
          data: {
            approvals: [
              {
                id: 'a1',
                status: 'pending',
                summary: literal,
                humanSummary: literal,
                preview: {},
                action: { kind: 'record-delete', model: 'Customer', id: 'c1' },
                requestedBy: '',
                decidedBy: '',
                decidedAt: '',
                result: null,
                createdAt: '2026-11-10T00:00:00Z',
              },
            ],
          },
        },
        locale,
      );
      const decisions = target.querySelectorAll<HTMLButtonElement>(
        '[data-smrt-component="AssistantApprovalCard"] button',
      );
      expect(decisions).toHaveLength(2);
      decisions[approve ? 0 : 1].click();
      await vi.waitFor(() =>
        expect(target.querySelector('[role="status"]')?.textContent).toBe(
          `${locale === 'es' ? (approve ? 'Aprobado' : 'Rechazado') : approve ? 'Approved' : 'Denied'}: ${literal}`,
        ),
      );
    });
  for (const summary of [
    null,
    'Approved {name} app_shell.page.the_selected_change',
  ])
    it(`translates only the null undo fallback in ${locale}: ${summary === null ? 'null' : 'literal'}`, async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(JSON.stringify({ version: 1, humanSummary: summary })),
        ),
      );
      await render(
        History,
        {
          data: {
            versions: versions.map((v) => ({
              ...v,
              publish: null,
              humanSummary: v.summary,
            })),
            description: description('live'),
            changes: null,
          },
        },
        locale,
      );
      await click(
        locale === 'es' ? 'Deshacer este cambio' : 'Undo this change',
      );
      await click(
        locale === 'es' ? 'Deshacer' : 'Undo',
        target.querySelector('dialog')!,
      );
      await vi.waitFor(() =>
        expect(target.querySelector('[role="status"]')?.textContent).toBe(
          `${locale === 'es' ? 'Deshecho' : 'Undone'}: ${summary ?? (locale === 'es' ? 'el cambio seleccionado' : 'the selected change')}`,
        ),
      );
    });
}
for (const count of [1, 2])
  it(`renders the whole batch undo sentence for ${count} and updates en-es-en`, async () => {
    const store = await render(History, {
      data: {
        versions: versions.map((v) => ({
          ...v,
          publish: v.publish ? { ...v.publish, name: 'Changes waiting' } : null,
          humanSummary: v.summary,
        })),
        description: description('live'),
        changes: noChanges({
          lastApplied: {
            batchId: 'b1',
            appliedAt: '2026-11-10T00:00:00Z',
            versions: [2, 3],
            undone: false,
            undoDigest: 'digest',
            count,
          },
        }),
      },
    });
    await click('Undo these changes');
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = { locale, messages: messages(locale) };
      await tick();
      const text = target.querySelector('dialog p')?.textContent?.trim();
      expect(text).toBe(
        locale === 'es'
          ? `${count === 1 ? 'Este 1 cambio se deshará' : 'Estos 2 cambios se desharán juntos'}. Los registros añadidos o editados después se conservarán y se recuperará todo lo que los cambios apartaron.`
          : `${count === 1 ? 'This 1 change will be taken back' : 'All 2 of these changes will be taken back together'}. Records you added or edited since stay as they are, and anything the changes set aside comes back.`,
      );
    }
  });
for (const count of [0, 1, 2])
  it(`updates mounted hidden columns and questions at ${count} en-es-en`, async () => {
    const wide = {
      ...result,
      columns: [
        {
          id: 'customer',
          label: 'Customer',
          role: 'dimension',
          type: 'string',
        },
        ...Array.from({ length: count + 2 }, (_, i) => ({
          id: `hidden${i}`,
          label: `Host ${i}`,
          role: 'dimension',
          type: 'string',
        })),
      ],
      rows: [
        {
          customer: 'Maple',
          ...Object.fromEntries(
            Array.from({ length: count + 2 }, (_, i) => [
              `hidden${i}`,
              `Host value ${i}`,
            ]),
          ),
        },
      ],
      chart: { type: 'table' },
    };
    const events = [
      { type: 'tool_call', id: 'r', name: 'app_runreport', args: '{}' },
      {
        type: 'tool_result',
        id: 'r',
        name: 'app_runreport',
        ok: true,
        summary: 'Ran Sales',
        report: { result: wide, href: '/reports/sales' },
      },
      { type: 'changes_block' },
      { type: 'done', stop: 'complete' },
    ];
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
    const store = await render(AssistantPanel, {
      open: true,
      changes: changes({
        cards: [
          card({
            questions: Array.from({ length: count }, (_, i) => ({
              id: `q${i}`,
              text: `Host {question} ${i}`,
              choices: [],
              state: 'open',
            })),
          }),
        ],
      }),
    });
    await vi.waitFor(() =>
      expect(target.querySelector('textarea')?.disabled).toBe(false),
    );
    const field = target.querySelector('textarea')!;
    field.value = 'Show customers';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    target
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() =>
      expect(
        target.querySelector('[data-testid="changes-block"]'),
      ).not.toBeNull(),
    );
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = { locale, messages: messages(locale) };
      await tick();
      const caption = target.querySelector(
        '.smrt-assistant-panel__result-f .smrt-app-shell__muted',
      )?.textContent;
      const question = target.querySelector(
        '.smrt-assistant-panel__q',
      )?.textContent;
      if (count === 0) {
        expect(caption).toBeUndefined();
        expect(question).toBeUndefined();
      } else {
        expect(caption).toBe(
          locale === 'es'
            ? `${count} ${count === 1 ? 'columna' : 'columnas'} más`
            : `${count} more ${count === 1 ? 'column' : 'columns'}`,
        );
        expect(question).toContain(
          locale === 'es'
            ? `${count} ${count === 1 ? 'pregunta' : 'preguntas'}`
            : `${count} ${count === 1 ? 'question' : 'questions'}`,
        );
      }
      const t = (key: string, vars: Record<string, unknown> = {}) =>
        (messages(locale)[key] ?? key).replace(
          /\{([^{}]+)\}/g,
          (token, name) =>
            Object.hasOwn(vars, name) ? String(vars[name]) : token,
        );
      expect(interfaceCount(count, 'Host {noun}', t, locale)).toBe(
        `${count} Host {noun}`,
      );
    }
  });
