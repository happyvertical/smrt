// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { fireEvent, within } from '@happyvertical/smrt-vitest/svelte';
import { type ComponentProps, flushSync } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  ContentEditorAssistantContextChange,
  ContentEditorAssistantRegistration,
} from '../../../content-editor-assistant.js';
import { messageCatalog } from '../../../i18n/catalog.js';
import { createFakeContentListQuery } from '../../components/__tests__/content-list-query-fixture.svelte.js';
import ContentAgentChat from '../../components/ContentAgentChat.svelte';
import ContentClaimAuditTool from '../../components/ContentClaimAuditTool.svelte';
import ContentContributionInbox from '../../components/ContentContributionInbox.svelte';
import ContentContributionPortal from '../../components/ContentContributionPortal.svelte';
import ContentCorrectionsTool from '../../components/ContentCorrectionsTool.svelte';
import ContentEditor from '../../components/ContentEditor.svelte';
import ContentGovernancePanel from '../../components/ContentGovernancePanel.svelte';
import ImageChooser from '../../components/ContentImageChooser.svelte';
import ContentList from '../../components/ContentList.svelte';
import PictureDrawer from '../../components/ContentPictureDrawer.svelte';
import ContentTransparencyReport from '../../components/ContentTransparencyReport.svelte';
import ContentTransparencyTool from '../../components/ContentTransparencyTool.svelte';
import GovernedContentEditor from '../../components/GovernedContentEditor.svelte';
import { renderLocalized } from './review-caption-fixtures.js';

vi.mock('@happyvertical/smrt-images/svelte', async () => ({
  ImageUploader: (
    await import('../../../../test-stubs/ImageUploaderStub.svelte')
  ).default,
}));

afterEach(() => vi.unstubAllGlobals());
function getActions(registration: ContentEditorAssistantRegistration | null) {
  if (!registration)
    throw new Error('Editor assistant context was not registered');
  return registration.actions;
}

const failKey = 'content.content_editor.dynamic_3';
const evidence = {
  supports: 'Respalda',
  contradicts: 'Contradice',
  unclear: 'No está claro',
  irrelevant: 'Irrelevante',
  invalid: 'Inválido',
};
const model = {
  id: 'saved-content',
  title: 'Literal Article',
  body: 'Saved article',
  type: 'article',
  status: 'draft',
  state: 'active',
  publish_date: '2026-05-18T09:30:00.000Z',
  referenceIds: [],
  assetIds: [],
};
const audit = {
  counts: {
    total: 2,
    supported: 0,
    unsupported: 0,
    contradicted: 0,
    needs_review: 0,
  },
  claims: [],
  warnings: [],
  generatedBy: 'fixture',
  resourceClaims: [0, 0.87].map((confidence, i) => ({
    id: `claim-${i}`,
    fact: { id: `fact-${i}`, textRefined: `Literal verified claim ${i}` },
    sourceKind: 'reference',
    sourceId: 'source-id',
    sourceTitle: 'Literal source',
    status: 'supports',
    confidence,
    evidence: [{ id: `evidence-${i}` }],
  })),
};

it('localizes evidence captions and confidence while preserving audit payloads and diagnostic origin', async () => {
  let respond = () => Response.json({ message: failKey }, { status: 422 });
  const request = vi.fn(async (_input: string, _init: RequestInit) =>
    respond(),
  );
  vi.stubGlobal('fetch', request);
  let registration: ContentEditorAssistantRegistration | null = null;
  const onAssistantContextChange: ContentEditorAssistantContextChange = (
    value,
  ) => {
    registration = value;
  };
  const view = renderLocalized(ContentEditor, {
    content: model,
    contentId: model.id,
    mode: 'full',
    factAudit: audit,
    hideChat: true,
    onSave: vi.fn(),
    onCancel: vi.fn(),
    assistantFieldAllowList: { textFields: ['publish_date'] },
    onAssistantContextChange,
  });
  await view.setLocale('es');
  const [first, second] = view.container.querySelectorAll<HTMLDetailsElement>(
    'details.smrt-content-editor__resource-claim',
  );
  first.open = second.open = true;
  const captions = [
    ...first.querySelectorAll(
      '.smrt-content-editor__resource-claim-actions button',
    ),
  ].map((node) => node.textContent?.trim());
  const select = view.container.querySelector<HTMLSelectElement>(
    '.smrt-content-editor__evidence-bulk-toolbar select',
  );
  assert(select, 'Evidence status select');
  expect(
    [...select.options].map((option) => [
      option.value,
      option.textContent?.trim(),
    ]),
  ).toEqual(
    Object.keys(evidence).map((s) => [s, view.store.t(`content.token.${s}`)]),
  );
  expect(captions).toEqual(
    Object.keys(evidence).map((s) => view.store.t(`content.token.${s}`)),
  );
  const percentage = new Intl.NumberFormat('es', {
    style: 'percent',
    maximumFractionDigits: 0,
  });
  expect(first.textContent).toContain(percentage.format(0));
  expect(second.textContent).toContain(percentage.format(0.87));
  const remoteAction = first.querySelectorAll<HTMLButtonElement>(
    '.smrt-content-editor__resource-claim-actions button',
  )[4];
  remoteAction.click();
  const error = () =>
    view.container
      .querySelector('.smrt-content-editor__evidence-message--error')
      ?.textContent?.trim();
  await vi.waitFor(() => expect(error()).toBe(failKey));
  await view.setLocale('en');
  expect(error()).toBe(failKey);
  await view.setLocale('es');
  const evidenceRequest = request.mock.calls.at(-1);
  assert(evidenceRequest, 'Evidence status request');
  expect(JSON.parse(String(evidenceRequest[1].body))).toEqual({
    status: 'invalid',
    evidenceIds: ['evidence-0'],
  });
  respond = () => new Response('', { status: 422, statusText: '' });
  remoteAction.click();
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  await vi.waitFor(() =>
    expect(error()).toBe('No se pudo actualizar el estado de las evidencias.'),
  );
  await view.setLocale('en');
  expect(error()).toBe('Failed to update evidence status.');

  const publishDate = view.container.querySelector<HTMLInputElement>(
    'input[name="publish_date"]',
  );
  assert(publishDate, 'Publish date field');
  const old = publishDate.value;
  getActions(registration).applyFieldUpdates({
    publish_date: '2026-06-19T12:44',
  });
  await view.setLocale('es');
  expect(
    view.container.querySelector('.smrt-content-editor__undo-banner')
      ?.textContent,
  ).toContain(view.store.t('content.content_editor.publish_date'));
  expect(publishDate.value).toBe('2026-06-19T12:44');
  const undo =
    view.container.querySelector<HTMLButtonElement>('.undo-banner__btn');
  assert(undo, 'Undo button');
  undo.click();
  await vi.waitFor(() => expect(publishDate.value).toBe(old));
});

it('groups picture positions while preserving the chooser index and insertion order', async () => {
  const pictures = Array.from({ length: 1000 }, (_, i) => ({
    id: `picture-${i}`,
    title: `Literal picture ${i}`,
    previewUrl: `/fixture/${i}.png`,
  }));
  const onSelect = vi.fn();
  const body = pictures
    .map((pic) => `![${pic.title}](${pic.previewUrl})`)
    .join('\n\n');
  const chooser = renderLocalized(ImageChooser, {
    body,
    format: 'markdown',
    selectedIndex: 999,
    onSelect,
  });
  expect(
    chooser.container
      .querySelector('.chooser-preview span')
      ?.textContent?.trim(),
  ).toBe('1,000 / 1,000');
  const previewButton =
    chooser.container.querySelector<HTMLButtonElement>('.chooser-preview');
  assert(previewButton, 'Chooser preview button');
  previewButton.click();
  expect(onSelect).toHaveBeenCalledWith(999);
  const onInsert =
    vi.fn<NonNullable<ComponentProps<typeof PictureDrawer>['onInsert']>>();
  const drawer = renderLocalized(PictureDrawer, { pictures, onInsert });
  const tiles = [
    ...drawer.container.querySelectorAll<HTMLButtonElement>(
      '.smrt-content-picture-drawer__picture-pick',
    ),
  ].reverse();
  expect(tiles).toHaveLength(1000);
  for (const tile of tiles) tile.click();
  await vi.waitFor(() =>
    expect(
      tiles
        .at(-1)
        ?.querySelector('[data-smrt-part="badge"]')
        ?.textContent?.trim(),
    ).toBe('1,000'),
  );
  const insert = [
    ...drawer.container.querySelectorAll<HTMLButtonElement>('button'),
  ].find((node) => node.textContent?.includes('Insert 1,000 pictures'));
  assert(insert, 'Insert selected pictures button');
  insert.click();
  expect(onInsert.mock.calls[0][0].map((pic) => pic.id)).toEqual(
    [...pictures].reverse().map((pic) => pic.id),
  );
});

it('dispatches the exact review kind before an earlier authored matching label in both locales', async () => {
  const review = vi.fn();
  const requirements = [
    {
      kind: 'custom',
      policyKey: 'editorial',
      label: 'Editorial safety audit',
      blocking: false,
      acceptedStatuses: ['passed'],
      missing: true,
      executed: false,
      satisfied: false,
      latestReviewId: null,
      latestStatus: null,
      latestSummary: null,
    },
    {
      kind: 'safety',
      policyKey: 'house-safety',
      label: 'House check',
      blocking: false,
      acceptedStatuses: ['passed'],
      missing: true,
      executed: false,
      satisfied: false,
      latestReviewId: null,
      latestStatus: null,
      latestSummary: null,
    },
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/reviews') && init?.method === 'POST') {
        review(JSON.parse(String(init.body)));
        return Response.json({
          data: {
            id: `review-result-${review.mock.calls.length}`,
            kind: 'custom',
            status: 'passed',
            summary: 'Literal review',
          },
        });
      }
      if (url.endsWith('/saved-content/governance'))
        return Response.json({
          data: {
            isGoverned: true,
            reviewProfiles: [
              {
                profileKey: 'publication',
                ready: true,
                complete: false,
                requirements,
              },
            ],
            reviewPolicies: [],
            publicationProfileKey: 'publication',
          },
        });
      if (url.endsWith('/facts')) return Response.json({ data: { facts: [] } });
      if (url.endsWith('/fact-audit')) return Response.json({ data: audit });
      if (url.endsWith('/governance'))
        return Response.json({
          data: {
            effective: { profiles: [], policies: [], assignments: [] },
            persisted: { profiles: [], policies: [], assignments: [] },
          },
        });
      return Response.json({ data: [] });
    }),
  );
  let registration: ContentEditorAssistantRegistration | null = null;
  const onAssistantContextChange: ContentEditorAssistantContextChange = (
    value,
  ) => {
    registration = value;
  };
  const view = renderLocalized(GovernedContentEditor, {
    content: model,
    contentId: model.id,
    hideChat: true,
    onSave: vi.fn(),
    onCancel: vi.fn(),
    onAssistantContextChange,
  });
  await vi.waitFor(() =>
    expect(view.container.textContent).toContain('Editorial safety audit'),
  );
  getActions(registration).triggerReview?.('safety');
  await vi.waitFor(() =>
    expect(review).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'safety', policyKey: 'house-safety' }),
    ),
  );
  await view.setLocale('es');
  getActions(registration).triggerReview?.('safety');
  await vi.waitFor(() => expect(review).toHaveBeenCalledTimes(2));
  expect(review.mock.calls[1][0]).toMatchObject({
    kind: 'safety',
    policyKey: 'house-safety',
  });
  getActions(registration).triggerReview?.('house-safety');
  await vi.waitFor(() => expect(review).toHaveBeenCalledTimes(3));
  expect(review.mock.calls[2][0]).toMatchObject({
    kind: 'safety',
    policyKey: 'house-safety',
  });
});

it('formats the restored predicate in both list captions without changing the query', async () => {
  const query = createFakeContentListQuery();
  const view = renderLocalized(ContentList, {
    query: { bind: () => query.binding },
    urlState: { params: 'status.notEquals=draft' },
  });

  const caption = (text: string) => {
    const selected = view.container.querySelector<HTMLSelectElement>(
      'select:has(option:checked:disabled)',
    );
    expect(selected?.selectedOptions[0]?.textContent?.trim()).toBe(text);
    expect(
      view.container.querySelector('.smrt-content-list__state-notice')
        ?.textContent,
    ).toContain(text);
  };
  caption('Does not equal Draft');
  await view.setLocale('es');
  caption('No es igual a Borrador');
  const filter = query.requests.at(-1)?.filter;
  expect(JSON.stringify(filter)).toContain('"draft"');
  expect(JSON.stringify(filter)).toContain('"ne"');
  await view.setLocale('en');
  caption('Does not equal Draft');
});

it.each([
  {
    name: 'a scalar exclusion',
    params: 'status.notEquals=draft',
    operator: 'ne',
    value: 'draft',
    englishCaption: 'Does not equal Draft',
    spanishCaption: 'No es igual a Borrador',
    malformedCaption: 'No es igual a Borrador',
  },
  {
    name: 'a list containing a custom status',
    params: 'status.in=draft,custom-status',
    operator: 'in',
    value: ['draft', 'custom-status'],
    englishCaption: 'Is one of Draft and custom-status',
    spanishCaption: 'Es uno de estos valores: Borrador y custom-status',
    malformedCaption: 'Es uno de estos valores: Borrador, custom-status',
  },
  {
    name: 'a valueless comparison',
    params: 'status.isNull=1',
    operator: 'eq',
    value: null,
    englishCaption: 'Is null',
    spanishCaption: 'Es nulo',
    malformedCaption: 'Es nulo',
  },
])('keeps $name visible with a malformed host locale', async (testCase) => {
  const query = createFakeContentListQuery();
  const view = renderLocalized(ContentList, {
    query: { bind: () => query.binding },
    urlState: { params: testCase.params },
  });
  const assertCaption = (text: string) => {
    const select = view.container.querySelector<HTMLSelectElement>(
      'select:has(option:checked:disabled)',
    );
    expect(select?.selectedOptions[0]?.textContent?.trim()).toBe(text);
    expect(
      view.container.querySelector('.smrt-content-list__state-notice')
        ?.textContent,
    ).toContain(text);
  };
  assertCaption(testCase.englishCaption);
  await view.setLocale('es');
  assertCaption(testCase.spanishCaption);

  const predicate = {
    kind: 'condition',
    field: 'status',
    operator: testCase.operator,
    value: testCase.value,
  };
  expect(query.requests.at(-1)?.filter).toEqual(predicate);
  const requestCount = query.requests.length;
  const messages = Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === 'es')
      .map(({ key, template }) => [key, template]),
  );
  flushSync(() => {
    view.store.snapshot = { locale: 'zz-ZZ', messages };
  });
  const unknownCaption = Array.isArray(testCase.value)
    ? view.store.t('content.content_list.filter_operator_in', {
        value: new Intl.ListFormat('zz-ZZ').format([
          'Borrador',
          'custom-status',
        ]),
      })
    : testCase.spanishCaption;
  assertCaption(unknownCaption);

  flushSync(() => {
    view.store.snapshot = { locale: 'es_ES', messages };
  });
  assertCaption(testCase.malformedCaption);
  expect(query.requests).toHaveLength(requestCount);
  expect(query.requests.at(-1)?.filter).toEqual(predicate);
});

it('keeps host list errors literal', async () => {
  const view = renderLocalized(ContentList, { error: 'draft' });
  await view.setLocale('es');
  expect(
    view.container
      .querySelector('.smrt-content-list__state-panel-detail')
      ?.textContent?.trim(),
  ).toBe('draft');
});

it.each([
  'grid',
  'detailed',
  'compact',
])('uses the generic type caption in the %s list and keeps the input type', async (defaultViewMode) => {
  const onEdit = vi.fn();
  const view = renderLocalized(ContentList, {
    contents: [
      { id: 'missing', title: 'Missing type' },
      { id: 'opaque', title: 'Host type', type: 'Safety' },
    ],
    defaultViewMode,
    onEdit,
  });
  await view.setLocale('es');
  const typeLabels = view.container.querySelectorAll(
    '.smrt-content-list__type-pill',
  );
  expect([...typeLabels].map((label) => label.textContent?.trim())).toEqual([
    'Contenido',
    'Contenido',
  ]);
  const editButtons = within(view.container).getAllByRole('button', {
    name: 'Editar',
  });
  await fireEvent.click(editButtons[1]);
  expect(onEdit).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'Safety' }),
  );
});

it.each([
  ['', 'Contenido sin título'],
  ['Untitled content', 'Untitled content'],
])('updates the open delete confirmation for title %j', async (title, spanishTitle) => {
  const onDelete = vi.fn();
  const content = { id: 'delete-item', title };
  const view = renderLocalized(ContentList, { contents: [content], onDelete });
  await fireEvent.click(
    within(view.container).getByRole('button', { name: 'Delete' }),
  );
  const dialog = document.querySelector(
    '[data-smrt-component="ConfirmDialog"]',
  );
  expect(
    dialog?.querySelector('.smrt-confirm-dialog__message')?.textContent,
  ).toContain('Untitled content');
  await view.setLocale('es');
  expect(
    dialog?.querySelector('.smrt-confirm-dialog__message')?.textContent,
  ).toContain(spanishTitle);
  const confirm = dialog?.querySelector('[data-smrt-part="confirm"]');
  assert(confirm, 'Confirm delete button');
  await fireEvent.click(confirm);
  expect(onDelete).toHaveBeenCalledWith(content);
});

it('shows a localized send failure while an established chat stays open', async () => {
  const pending = Promise.withResolvers<Response>();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        session: {
          id: 'session-1',
          status: 'active',
          participantProfileId: 'profile-1',
        },
        threads: [{ id: 'thread-1', title: 'Host topic' }],
      }),
    )
    .mockResolvedValueOnce(Response.json({ messages: [] }))
    .mockReturnValueOnce(pending.promise);
  vi.stubGlobal('fetch', fetch);

  const view = renderLocalized(ContentAgentChat, { contentId: 'content-1' });
  await vi.waitFor(() =>
    expect(view.container.querySelector('textarea')).not.toBeNull(),
  );
  const input = view.container.querySelector('textarea');
  assert(input, 'Chat message input');
  await fireEvent.input(input, { target: { value: 'Send this text' } });
  const form = input.closest('form');
  assert(form, 'Chat composer form');
  await fireEvent.submit(form);
  await vi.waitFor(() =>
    expect(view.container.textContent).toContain('Send this text'),
  );
  pending.resolve(new Response(null, { status: 503 }));
  await vi.waitFor(() =>
    expect(within(view.container).getByRole('alert').textContent).toContain(
      'Failed to send message.',
    ),
  );
  expect(view.container.textContent).not.toContain('Send this text');
  expect(view.container.querySelector('textarea')).toBe(input);
  await view.setLocale('es');
  expect(within(view.container).getByRole('alert').textContent).toContain(
    'No se pudo enviar el mensaje.',
  );
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(JSON.parse(String(fetch.mock.calls[2][1].body))).toMatchObject({
    content: 'Send this text',
    sessionId: 'session-1',
  });
});

it('formats selected contribution details and retains authored type captions', async () => {
  const timestamp = '2026-11-20T10:24:35.000Z';
  const item = {
    id: 'first',
    title: 'Literal contribution',
    createdAt: '2025-03-17T17:20:00.000Z',
    updatedAt: timestamp,
    revisionCount: 12345,
  };
  const props = { contributions: [item], selectedId: item.id };
  const portal = renderLocalized(ContentContributionPortal, props);
  const inbox = renderLocalized(ContentContributionInbox, {
    contributions: [{ ...item, contributionTypeKey: 'content.token.draft' }],
    selectedId: item.id,
  });
  await portal.setLocale('es');
  await inbox.setLocale('es');
  const values = (target: HTMLElement) =>
    Array.from(target.querySelectorAll('dd'), (node) =>
      node.textContent?.trim(),
    );
  const expectedTimestamp = new Intl.DateTimeFormat('es', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).format(new Date(timestamp));
  const expectedCount = new Intl.NumberFormat('es').format(12345);
  expect(values(portal.container)).toEqual([
    'no disponible',
    expectedCount,
    expectedTimestamp,
  ]);
  expect(values(inbox.container)).toEqual(
    expect.arrayContaining(['content.token.draft', expectedCount]),
  );
  await portal.setLocale('en');
  expect(values(portal.container)).toEqual(
    expect.arrayContaining(['n/a', '12,345']),
  );
});

it('renders known transparency and correction captions and preserves fact and claim text', async () => {
  const claimTexts = ['Council raised the levy.', 'The park opened in June.'];
  const claims = claimTexts.map((textRefined, i) => ({
    id: `claim-${i}`,
    supportStatus: 'unsupported',
    claimQuote: textRefined,
    fact: { id: `fact-${i}`, textRefined },
    evidence: [],
    matchedFacts: [],
  }));
  const facts = [
    {
      id: 'fact-1',
      textRefined: 'Literal relationship evidence',
      relationship: 'referenced_in',
    },
    {
      id: 'fact-2',
      textRefined: 'Literal custom relationship',
      relationship: 'content.token.draft',
    },
  ];
  const transparency = {
    snapshotKind: 'preview',
    generation: {},
    factsUsed: facts,
    linkedFacts: facts,
    otherExtractedFacts: [],
    references: [],
    reviews: [],
    reviewProfiles: [],
    corrections: [],
    versionHistory: [],
  };
  const corrections = [
    {
      id: 'known',
      correctionType: 'fact',
      status: 'published',
      summary: 'Literal correction',
    },
    {
      id: 'custom',
      correctionType: 'retraction',
      status: 'published',
      summary: 'Literal other correction',
    },
  ];
  const recheck = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/fact-audit/claims/recheck')) {
        recheck(JSON.parse(String(init?.body)));
        return Response.json({ data: { ...audit, claims } });
      }
      if (url.endsWith('/transparency/preview'))
        return Response.json({ data: transparency });
      if (url.endsWith('/transparency')) return Response.json({ data: null });
      if (url.endsWith('/fact-audit'))
        return Response.json({ data: { ...audit, claims } });
      if (url.endsWith('/corrections'))
        return Response.json({ data: corrections });
      if (url.includes('/facts'))
        return Response.json({ data: { facts: [], factLinks: [] } });
      if (url.endsWith('/saved-content/governance')) {
        return Response.json({
          data: {
            isGoverned: true,
            transparencyEnabled: true,
            reviewProfiles: [],
          },
        });
      }
      return Response.json({ data: [] });
    }),
  );
  const props = { contentId: model.id };
  const panel = renderLocalized(ContentGovernancePanel, props);
  const transparencyTool = renderLocalized(ContentTransparencyTool, props);
  const report = renderLocalized(ContentTransparencyReport, { transparency });
  const correctionsTool = renderLocalized(ContentCorrectionsTool, props);
  const auditTool = renderLocalized(ContentClaimAuditTool, props);
  for (const view of [
    panel,
    transparencyTool,
    report,
    correctionsTool,
    auditTool,
  ]) {
    await view.setLocale('es');
  }

  for (const view of [panel, transparencyTool, report]) {
    await vi.waitFor(() =>
      expect(view.container.textContent).toContain('Vista previa'),
    );
    expect(view.container.textContent).toContain(
      view.store.t('content.token.referenced_in'),
    );
    expect(view.container.textContent).toContain('content.token.draft');
  }
  for (const view of [panel, correctionsTool]) {
    await vi.waitFor(() =>
      expect(within(view.container).getByText('Hecho')).toBeDefined(),
    );
    expect(within(view.container).getByText('retraction')).toBeDefined();
    expect(view.container.textContent).toContain('Literal correction');
  }
  for (const [index, view] of [panel, auditTool].entries()) {
    await vi.waitFor(() =>
      expect(view.container.textContent).toContain(claimTexts[0]),
    );
    for (const details of view.container.querySelectorAll('details'))
      details.open = true;
    for (const name of claimTexts) {
      await vi.waitFor(() =>
        expect(
          within(view.container).getByRole('checkbox', { name }),
        ).not.toBeNull(),
      );
    }
    const controls = within(view.container);
    await fireEvent.click(
      controls.getByRole('checkbox', { name: claimTexts[index] }),
    );
    await fireEvent.click(
      controls.getByRole('button', {
        name: view.store.t('content.interface.recheck_selected', { count: 1 }),
      }),
    );
    await vi.waitFor(() =>
      expect(recheck).toHaveBeenNthCalledWith(index + 1, {
        claimFactIds: [claims[index].id],
      }),
    );
  }
});

it('rerenders stock review completion and preserves an authored busy caption', async () => {
  const pending = Promise.withResolvers<Response>();
  const runReview = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        data: { id: 'first-review', kind: 'facts', status: 'passed' },
      }),
    )
    .mockReturnValueOnce(pending.promise);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/reviews') && init?.method === 'POST')
        return runReview();
      if (url.endsWith('/saved-content/governance')) {
        return Response.json({
          data: { isGoverned: true, reviewProfiles: [] },
        });
      }
      if (url.endsWith('/fact-audit')) return Response.json({ data: audit });
      if (url.includes('/facts'))
        return Response.json({ data: { facts: [], factLinks: [] } });
      return Response.json({ data: [] });
    }),
  );
  const view = renderLocalized(ContentGovernancePanel, {
    contentId: model.id,
    customReviewLabel: 'AP Style',
  });
  const button = (caption: string) =>
    [...view.container.querySelectorAll('button')].find(
      (node) => node.textContent?.trim() === caption,
    );
  await vi.waitFor(() =>
    expect(button('Run Facts Review')).not.toBeUndefined(),
  );
  const runFacts = button('Run Facts Review');
  assert(runFacts, 'Run Facts Review button');
  await fireEvent.click(runFacts);
  await vi.waitFor(() =>
    expect(view.container.textContent).toContain('Facts Review completed.'),
  );
  await view.setLocale('es');
  const stock = view.store.t('content.content_governance_panel.dynamic_14');
  expect(view.container.textContent).toContain(
    view.store.t('content.interface.action_completed', { action: stock }),
  );
  expect(view.container.textContent).not.toContain('Facts Review completed.');
  const custom = view.store.t('content.governance_panel.review_run', {
    action: 'AP Style',
  });
  const customSection = button(custom)?.closest('details');
  const instructions = customSection?.querySelector('textarea');
  expect(instructions).not.toBeNull();
  assert(instructions, 'Custom instructions field');
  await fireEvent.input(instructions, {
    target: { value: 'Check punctuation' },
  });
  const runCustom = button(custom);
  assert(runCustom, 'Run custom review button');
  await fireEvent.click(runCustom);
  expect(view.container.textContent).toContain(
    view.store.t('content.governance_panel.review_running', {
      action: 'AP Style',
    }),
  );
  pending.resolve(
    Response.json({
      data: { id: 'custom-review', kind: 'custom', status: 'passed' },
    }),
  );
  await vi.waitFor(() =>
    expect(view.container.textContent).toContain(
      view.store.t('content.interface.action_completed', {
        action: 'AP Style',
      }),
    ),
  );
});
