import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import MethodRunner from '../lib/components/MethodRunner.svelte';
import Approvals from '../routes/approvals/+page.svelte';
import Reports from '../routes/reports/+page.svelte';
import { description } from '../test/draft-fixtures.js';
import { report } from '../test/report-fixtures.js';
import Harness from './__tests__/AcceptedFindingsHarness.svelte';
import { messageCatalog } from './catalog.js';

const messages = (locale: string) =>
  Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  );
const text = (locale: string, key: string, vars: Record<string, string> = {}) =>
  messages(locale)[key].replace(
    /\{([^{}]+)\}/g,
    (token, name) => vars[name] ?? token,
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
function submit() {
  target
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}
const click = async (label: string) => {
  const b = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === label,
  );
  expect(b, label).toBeDefined();
  b!.click();
  await tick();
};
const key = 'app_shell.native.policy.sign_in';
const literals = [
  key,
  messages('en')[key],
  'app_shell.method_runner.the_method_failed',
  messages('en')['app_shell.method_runner.the_method_failed'],
];
for (const mode of ['mcp', 'http', 'empty', 'broken'] as const)
  for (const literal of mode === 'mcp' || mode === 'http' ? literals : [''])
    it(`MethodRunner ${mode} preserves provenance ${literal}`, async () => {
      const fetcher = vi.fn(
        async (_input: RequestInfo | URL, _init?: RequestInit) => {
          if (mode === 'broken')
            return {
              text: async () => {
                throw Error('private');
              },
            };
          return new Response(
            JSON.stringify(
              mode === 'http'
                ? { error: literal }
                : {
                    jsonrpc: '2.0',
                    id: 1,
                    result: {
                      isError: true,
                      content: [{ type: 'text', text: literal }],
                    },
                  },
            ),
            { status: mode === 'http' ? 400 : 200 },
          );
        },
      );
      vi.stubGlobal('fetch', fetcher);
      const store = await render(MethodRunner, {
        target: 'live',
        className: 'Customer',
        name: 'run',
        method: { params: {} },
      });
      submit();
      await vi.waitFor(() =>
        expect(target.querySelector('[role="alert"]')).not.toBeNull(),
      );
      for (const locale of ['en', 'es', 'en']) {
        store.snapshot = { locale, messages: messages(locale) };
        await tick();
        expect(target.querySelector('[role="alert"]')?.textContent).toBe(
          mode === 'mcp' || mode === 'http'
            ? literal
            : text(locale, 'app_shell.method_runner.the_method_failed'),
        );
      }
      expect(fetcher).toHaveBeenCalledOnce();
      expect(
        JSON.parse(fetcher.mock.calls[0]?.[1]?.body as string).params,
      ).toEqual({ name: 'customer_run', arguments: {} });
    });
const summary = 'User {summary} app_shell.page.approved';
for (const mode of [
  'approved',
  'denied',
  'unknown',
  'failed',
  '404',
  '409',
  'broken',
] as const)
  it(`approval ${mode} updates owned feedback without replay`, async () => {
    const fetcher = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        mode === 'broken'
          ? {
              text: async () => {
                throw Error('private');
              },
            }
          : new Response(
              JSON.stringify(
                mode === '404' || mode === '409'
                  ? { error: key }
                  : { status: mode },
              ),
              { status: mode === '404' ? 404 : mode === '409' ? 409 : 200 },
            ),
    );
    vi.stubGlobal('fetch', fetcher);
    const store = await render(Approvals, {
      data: {
        approvals: [
          {
            id: 'a1',
            status: 'pending',
            summary,
            humanSummary: summary,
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
    });
    const buttons = target.querySelectorAll<HTMLButtonElement>(
      '[data-smrt-component="AssistantApprovalCard"] button',
    );
    buttons[mode === 'denied' ? 1 : 0].click();
    await vi.waitFor(() =>
      expect(target.querySelector('[role="status"]')?.textContent).not.toBe(''),
    );
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = { locale, messages: messages(locale) };
      await tick();
      const expected =
        mode === 'approved' || mode === 'denied'
          ? `${text(locale, `app_shell.page.${mode}`)}: ${summary}`
          : mode === 'unknown'
            ? text(
                locale,
                'app_shell.page.approved_but_the_outcome_is_unknown_3cd558',
                { summary },
              )
            : mode === 'failed'
              ? text(locale, 'app_shell.page.approved_but_it_failed_3dc51b', {
                  summary,
                })
              : mode === '404'
                ? text(locale, 'app_shell.page.this_request_no_longer_exists')
                : mode === '409'
                  ? text(
                      locale,
                      'app_shell.page.the_list_has_been_refreshed_eb6c9d',
                      { value1: key },
                    )
                  : text(locale, 'app_shell.page.could_not_send_your_decision');
      expect(target.querySelector('[role="status"]')?.textContent).toBe(
        expected,
      );
    }
    expect(fetcher).toHaveBeenCalledOnce();
  });
// The decided action keeps its identity even when refreshed list data changes.
for (const mode of ['approved', 'denied', 'unknown', 'failed'] as const)
  for (const source of ['missing', 'empty', 'authored'] as const)
    it(`approval semantic heading ${mode} ${source} follows locale without replacing authored text`, async () => {
      const authored = text('en', 'app_shell.approvals.delete_record_ca3ee2');
      const approval = {
        id: 'a1',
        status: 'pending',
        summary: '',
        ...(source === 'authored'
          ? { humanSummary: authored }
          : source === 'empty'
            ? { humanSummary: '' }
            : {}),
        preview: {},
        action: { kind: 'record-delete', model: 'Customer', id: 'c1' },
        requestedBy: '',
        decidedBy: '',
        decidedAt: '',
        result: null,
        createdAt: '2026-11-10T00:00:00Z',
      };
      const fetcher = vi.fn(
        async () => new Response(JSON.stringify({ status: mode })),
      );
      vi.stubGlobal('fetch', fetcher);
      const store = await render(Approvals, {
        data: { approvals: [approval] },
      });
      target
        .querySelectorAll<HTMLButtonElement>(
          '[data-smrt-component="AssistantApprovalCard"] button',
        )
        [mode === 'denied' ? 1 : 0].click();
      await vi.waitFor(() =>
        expect(target.querySelector('[role="status"]')?.textContent).not.toBe(
          '',
        ),
      );
      Object.assign(approval, {
        humanSummary: 'Changed after decision',
        preview: { modelLabel: 'Changed after decision' },
      });
      for (const locale of ['en', 'es', 'en']) {
        store.snapshot = { locale, messages: messages(locale) };
        await tick();
        const summary =
          source === 'authored'
            ? authored
            : text(locale, 'app_shell.approvals.delete_record_ca3ee2');
        const expected =
          mode === 'approved' || mode === 'denied'
            ? `${text(locale, `app_shell.page.${mode}`)}: ${summary}`
            : text(
                locale,
                mode === 'unknown'
                  ? 'app_shell.page.approved_but_the_outcome_is_unknown_3cd558'
                  : 'app_shell.page.approved_but_it_failed_3dc51b',
                { summary },
              );
        expect(target.querySelector('[role="status"]')?.textContent).toBe(
          expected,
        );
      }
      expect(fetcher).toHaveBeenCalledOnce();
    });
for (const mode of ['unknown', 'failed'] as const)
  for (const literal of literals)
    it(`approval ${mode} preserves downstream literal ${literal}`, async () => {
      const fetcher = vi.fn(
        async (_input: RequestInfo | URL, _init?: RequestInit) =>
          new Response(JSON.stringify({ status: mode, error: literal })),
      );
      vi.stubGlobal('fetch', fetcher);
      const store = await render(Approvals, {
        data: {
          approvals: [
            {
              id: 'a1',
              status: 'pending',
              summary,
              humanSummary: summary,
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
      });
      target
        .querySelector<HTMLButtonElement>(
          '[data-smrt-component="AssistantApprovalCard"] button',
        )!
        .click();
      await vi.waitFor(() => expect(target.textContent).toContain(literal));
      for (const locale of ['es', 'en']) {
        store.snapshot = { locale, messages: messages(locale) };
        await tick();
        expect(target.textContent).toContain(literal);
      }
      expect(fetcher).toHaveBeenCalledOnce();
    });
for (const action of ['rename', 'remove'] as const)
  for (const literal of [
    null,
    ...literals,
    'app_shell.page.could_not_change_this_report',
    messages('en')['app_shell.page.could_not_change_this_report'],
  ])
    it(`report ${action} ${literal ?? 'owned fallback'} updates without mutation replay`, async () => {
      const fetcher = vi.fn(
        async (_input: RequestInfo | URL, _init?: RequestInit) =>
          literal === null
            ? {
                text: async () => {
                  throw Error('private');
                },
              }
            : new Response(JSON.stringify({ error: literal }), { status: 400 }),
      );
      vi.stubGlobal('fetch', fetcher);
      const store = await render(Reports, {
        data: {
          description: { ...description(), reports: { sales: report } },
          target: 'draft',
        },
      });
      const menuLabel = text('en', 'app_shell.recordlist.actions_for_90b2bf', {
        value1: report.label ?? report.spec.title,
      });
      const menu = [
        ...target.querySelectorAll<HTMLButtonElement>('button'),
      ].find((button) => button.getAttribute('aria-label') === menuLabel);
      expect(menu, menuLabel).toBeDefined();
      expect(menu?.getAttribute('aria-expanded')).toBe('false');
      menu?.click();
      await tick();
      expect(menu?.getAttribute('aria-expanded')).toBe('true');
      expect(fetcher).not.toHaveBeenCalled();
      const actionLabel = text(
        'en',
        action === 'rename'
          ? 'app_shell.page.rename_6cb4f3'
          : 'app_shell.page.remove_0ab4d0',
        { value1: report.label ?? report.spec.title },
      );
      const actionButton = [
        ...target.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
      ].find((button) => button.getAttribute('aria-label') === actionLabel);
      expect(actionButton, actionLabel).toBeDefined();
      actionButton?.click();
      await tick();
      if (action === 'rename') {
        const input = target.querySelector('input')!;
        input.value = key;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await tick();
        submit();
      } else await click('Remove report');
      await vi.waitFor(() =>
        expect(target.querySelector('[role="alert"]')).not.toBeNull(),
      );
      for (const locale of ['en', 'es', 'en']) {
        store.snapshot = { locale, messages: messages(locale) };
        await tick();
        expect(target.querySelector('[role="alert"]')?.textContent).toBe(
          literal ??
            text(locale, 'app_shell.page.could_not_change_this_report'),
        );
      }
      expect(fetcher).toHaveBeenCalledOnce();
      expect(JSON.parse(fetcher.mock.calls[0]?.[1]?.body as string)).toEqual(
        action === 'rename' ? { action, label: key } : { action },
      );
    });
