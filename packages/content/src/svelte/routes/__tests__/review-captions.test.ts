// @vitest-environment jsdom

import { fireEvent, screen, within } from '@happyvertical/smrt-vitest/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import PlaygroundHost from '../../../../../smrt-playground/src/svelte/PlaygroundHost.svelte';
import ContentContributionPortal from '../../components/ContentContributionPortal.svelte';
import ContentEditor from '../../components/ContentEditor.svelte';
import playground from '../../playground.js';
import ContentContributionsRoute from '../ContentContributionsRoute.svelte';
import ContentFactsRoute from '../ContentFactsRoute.svelte';
import ContentWorkspaceRoute from '../ContentWorkspaceRoute.svelte';
import { client, renderLocalized } from './review-caption-fixtures.js';

afterEach(() => vi.unstubAllGlobals());
const waitFor = vi.waitFor;

const diagnostic = 'content.workspace.heading';
const detailTitle = 'Spring buyer guide';
const endpoint = '/api/v1/contentcontributions/ingest-email';

function expectSeedBadges(surface: HTMLElement, caption: string) {
  const listEntry = within(surface).getByRole('button', {
    name: /Spring buyer guide/,
  });
  const detail = surface.querySelector<HTMLElement>('article');
  if (!detail) throw new Error('Missing selected contribution detail');
  expect.soft(within(listEntry).queryByText(caption)).toBeInTheDocument();
  expect
    .soft(
      detail
        .querySelector('header [data-smrt-part="badge"]')
        ?.textContent?.trim(),
    )
    .toBe(caption);
}

it('localizes the actual workbench request-changes badges without rewriting the seeded status', async () => {
  const { container, setLocale } = renderLocalized(ContentContributionsRoute, {
    client,
    embedded: true,
  });
  for (const [component, heading] of [
    ['ContentContributionInbox', 'h4'],
    ['ContentContributionPortal', 'h4'],
  ]) {
    const surface = await waitFor(() => {
      const node = container.querySelector<HTMLElement>(
        `[data-smrt-component="${component}"]`,
      );
      expect(node?.querySelector(heading)?.textContent).toBe(detailTitle);
      if (!node) throw new Error(`Missing ${component}`);
      return node;
    });
    expectSeedBadges(surface, 'Changes requested');
  }
  await setLocale('es');
  for (const component of [
    'ContentContributionInbox',
    'ContentContributionPortal',
  ]) {
    const surface = container.querySelector<HTMLElement>(
      `[data-smrt-component="${component}"]`,
    );
    if (!surface) throw new Error(`Missing ${component}`);
    expectSeedBadges(surface, 'Cambios solicitados');
  }
  const seed = (await client.contentContributions.listInbox()).data.find(
    (item) => item.title === detailTitle,
  );
  expect(seed?.status).toBe('needs_changes');
});

it.each([
  'draft',
  'review',
] as const)('keeps approval wire status %s and translates the visible destination', async (targetStatus) => {
  const approve = vi.fn(async () => ({ data: {} }));
  const { container, setLocale, store } = renderLocalized(
    ContentContributionsRoute,
    {
      client: {
        ...client,
        contentContributions: { ...client.contentContributions, approve },
      },
      embedded: true,
    },
  );
  const button = await waitFor(() => {
    const control = container.querySelector<HTMLButtonElement>(
      'button[value="approve"]',
    );
    if (!control) throw new Error('Missing approve control');
    return control;
  });
  const form = button.form;
  const destination = form?.querySelector('select[name="targetStatus"]');
  const note = form?.querySelector('textarea[name="editorNote"]');
  if (!destination || !note) throw new Error('Missing inbox workflow fields');
  await fireEvent.change(destination, { target: { value: targetStatus } });
  await fireEvent.input(note, { target: { value: 'Literal note' } });
  await fireEvent.click(button);
  await waitFor(() =>
    expect(approve).toHaveBeenCalledExactlyOnceWith(
      'contribution-spring-guide',
      { editorNote: 'Literal note', targetStatus },
    ),
  );
  await setLocale('es');
  const notice = container.querySelector(
    '.smrt-content-contributions-route__panel--notice p',
  );
  expect(notice?.textContent).toContain(detailTitle);
  expect(notice?.textContent).toContain(
    store.t(`content.token.${targetStatus}`),
  );
});

it.each([
  [
    'contributions',
    ContentContributionsRoute,
    (reason: unknown) => ({
      ...client,
      contentContributions: {
        ...client.contentContributions,
        listInbox: async () => {
          throw reason;
        },
      },
    }),
  ],
  [
    'facts',
    ContentFactsRoute,
    (reason: unknown) => ({
      ...client,
      contents: {
        ...client.contents,
        browseFacts: async () => {
          throw reason;
        },
      },
    }),
  ],
  [
    'workspace',
    ContentWorkspaceRoute,
    (reason: unknown) => ({
      ...client,
      contents: {
        ...client.contents,
        list: async () => {
          throw reason;
        },
      },
    }),
  ],
] as const)('preserves key-shaped external %s errors and localizes owned fallbacks', async (lane, route, failClient) => {
  const errorPanel = `.smrt-content-${lane}-route__panel--error`;
  const view = renderLocalized(route, {
    client: failClient(new Error(diagnostic)),
    embedded: true,
  });
  await waitFor(() =>
    expect(view.container.querySelector(errorPanel)).not.toBeNull(),
  );
  for (const locale of ['en', 'es', 'en'] as const) {
    await view.setLocale(locale);
    expect
      .soft(view.container.querySelector(errorPanel)?.textContent)
      .toContain(diagnostic);
  }
  view.unmount();
  for (const reason of [new Error(''), { unknown: true }]) {
    const fallback = renderLocalized(route, {
      client: failClient(reason),
      embedded: true,
    });
    await waitFor(() =>
      expect(fallback.container.querySelector(errorPanel)).not.toBeNull(),
    );
    const key = `content.content_${lane}_route.dynamic_1`;
    expect(fallback.container.querySelector(errorPanel)?.textContent).toContain(
      fallback.store.t(key),
    );
    await fallback.setLocale('es');
    expect(fallback.container.querySelector(errorPanel)?.textContent).toContain(
      fallback.store.t(key),
    );
    fallback.unmount();
  }
});

it('preserves the canonical ingest path under an overriding locale catalog', async () => {
  const { container, setLocale } = renderLocalized(ContentContributionsRoute, {
    client,
    embedded: true,
  });
  await setLocale('es', {
    'content.content_contributions_route.copy_2': '/tampered',
  });
  const callout = container.querySelector(
    '.smrt-content-contributions-route__callout-note',
  );
  expect(callout?.querySelector('code')?.textContent).toBe(endpoint);
  expect(callout?.textContent).not.toContain(
    'Email ingestion remains available at',
  );
});

const disabled = (container: HTMLElement) =>
  container.querySelector(
    '[data-testid="content-editor-agent-chat-disabled"] p',
  );

it('translates the real disabled playground chat without rewriting a host notice', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ data: [] }))),
  );
  const preview = renderLocalized(PlaygroundHost, {
    modules: [playground],
    selectedEntryId: '@happyvertical/smrt-content:content-editor',
    embedded: true,
    hideEntryList: true,
  });
  const english = await waitFor(() => {
    const text = disabled(preview.container)?.textContent?.trim();
    if (!text) throw new Error('Missing playground disabled notice');
    return text;
  });
  expect(english).toContain(
    'The shared playground keeps the editor preview local.',
  );
  await preview.setLocale('es');
  await waitFor(() =>
    expect(disabled(preview.container)?.textContent?.trim()).toBe(
      preview.store.t('content.playground.disabled_chat_notice'),
    ),
  );
  const explicit = renderLocalized(ContentEditor, {
    agentChatEnabled: false,
    agentChatNotice: english,
    onSave: vi.fn(),
    onCancel: vi.fn(),
  });
  await explicit.setLocale('es');
  expect(disabled(explicit.container)?.textContent?.trim()).toBe(english);
});

it('localizes the quarantine status and preserves an opaque editorial note', async () => {
  const editorNotes =
    'One or more attachments triggered quarantine file rules.';
  const contributions = [
    {
      id: 'held-1',
      title: 'Literal title',
      status: 'quarantined',
      editorNotes,
    },
  ];
  const view = renderLocalized(ContentContributionPortal, {
    contributions,
    selectedId: 'held-1',
  });
  expect(within(view.container).getAllByText('Quarantined')).toHaveLength(2);
  await view.setLocale('es');
  expect(within(view.container).getAllByText('En cuarentena')).toHaveLength(2);
  expect(within(view.container).getByText(editorNotes)).toBeInTheDocument();
  expect(contributions[0].editorNotes).toBe(editorNotes);
});

it.each([
  false,
  true,
])('localizes the real embedded workspace notice (governed %s)', async (governed) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ data: [] }))),
  );
  const view = renderLocalized(ContentWorkspaceRoute, {
    client,
    embedded: true,
  });
  const button = await screen.findByRole('button', {
    name: governed ? 'Create governed article' : /add content/i,
  });
  await fireEvent.click(button);
  expect(disabled(view.container)?.textContent).toContain(
    'Run the content package dev server',
  );
  await view.setLocale('es');
  expect(disabled(view.container)?.textContent?.trim()).toBe(
    view.store.t('content.workspace.disabled_chat_notice'),
  );
});
