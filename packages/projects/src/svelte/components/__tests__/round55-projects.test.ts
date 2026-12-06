// @vitest-environment jsdom

import { screen, userEvent, within } from '@happyvertical/smrt-vitest/svelte';
import { type Component, flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../../i18n/catalog.js';
import {
  parseContextReferences,
  serializeContextReferences,
} from '../../../models/project-governance-validation.js';
import type { ProjectContextReference } from '../../../project-governance-types.js';
import DevelopmentBoard from '../../DevelopmentBoard.svelte';
import DevelopmentRequestDetail from '../../DevelopmentRequestDetail.svelte';
import PreviewApprovalPanel from '../../PreviewApprovalPanel.svelte';
import ProjectBoard from '../../ProjectBoard.svelte';
import ProjectInterview from '../../ProjectInterview.svelte';
import ProjectQuestionsAndDecisions from '../../ProjectQuestionsAndDecisions.svelte';
import DevelopmentRequestForm from '../DevelopmentRequestForm.svelte';
import DevelopmentRequestList from '../DevelopmentRequestList.svelte';
import Fixture from './Round55LocaleFixture.svelte';

function snapshot(locale: 'en' | 'es', overrides?: Record<string, string>) {
  return {
    locale,
    messages: {
      ...Object.fromEntries(
        messageCatalog.messages
          .filter((message) => message.locale === locale)
          .map(({ key, template }) => [key, template]),
      ),
      ...overrides,
    },
  };
}

const mounted: ReturnType<typeof mount>[] = [];
afterEach(async () => {
  for (const instance of mounted.splice(0)) await unmount(instance);
  document.body.replaceChildren();
});

function localized<Props extends Record<string, unknown>>(
  component: Component<Props>,
  props: Props,
) {
  const container = document.createElement('div');
  document.body.append(container);
  const instance = mount(Fixture<Props>, {
    target: container,
    props: { component, props, snapshot: snapshot('en') },
  });
  mounted.push(instance);
  flushSync();
  return {
    container,
    switchLocale(locale: 'en' | 'es', overrides?: Record<string, string>) {
      instance.switchSnapshot(snapshot(locale, overrides));
      flushSync();
    },
    updateProps(next: Props) {
      instance.updateProps(next);
      flushSync();
    },
  };
}

it('shows the canonical stale preview badge without decision controls', () => {
  const ondecide = vi.fn();
  const preview = {
    id: 'approval-1',
    previewId: 'provider-preview-1',
    previewUrl: 'https://preview.invalid/original',
    status: 'pending',
  };
  const view = localized(PreviewApprovalPanel, { preview, ondecide });
  expect(screen.getByRole('button', { name: 'Approve preview' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Reject' })).toBeVisible();
  view.updateProps({ preview: { ...preview, status: 'stale' }, ondecide });
  expect(screen.getByText('Stale', { selector: 'strong' })).toBeVisible();
  view.switchLocale('es');
  expect(
    screen.getByText('Desactualizada', { selector: 'strong' }),
  ).toBeVisible();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(screen.getByRole('link')).toHaveAttribute('href', preview.previewUrl);
  view.switchLocale('en');
  expect(screen.getByText('Stale', { selector: 'strong' })).toBeVisible();
  expect(ondecide).not.toHaveBeenCalled();
});

it('localizes the three SDK board kinds and sends the original selected item', async () => {
  const onselect = vi.fn();
  const onmove = vi.fn();
  const onrefresh = vi.fn();
  const providerKind = 'projects.ui.value_ci';
  const items = (
    ['Issue', 'DraftIssue', 'PullRequest', providerKind] as const
  ).map((type, index) => ({
    type: type as 'Issue' | 'DraftIssue' | 'PullRequest',
    id: `item-${index}`,
    contentId: `content-${index}`,
    title: `Author’s title ${index}`,
    assignees: ['Original author'],
    status: 'ci',
    fields: { key: 'projects.ui.value_ci' },
  }));
  const view = localized(ProjectBoard, {
    projectId: 'provider-board',
    statuses: [{ id: 'lane-1', name: 'ci', order: 0 }],
    items,
    onselect,
    onmove,
    onrefresh,
  });
  const captions = () =>
    [...view.container.querySelectorAll('button small:first-of-type')].map(
      (caption) => caption.textContent?.trim(),
    );

  expect(captions()).toEqual([
    'Issue',
    'Draft issue',
    'Pull request',
    providerKind,
  ]);
  view.switchLocale('es');
  expect(captions()).toEqual([
    'Incidencia',
    'Borrador de incidencia',
    'Solicitud de incorporación de cambios',
    providerKind,
  ]);
  expect(
    view.container
      .querySelector('.smrt-board__lane')
      ?.getAttribute('aria-label'),
  ).toMatch(/^ci,/);
  for (const item of items) {
    await userEvent.click(
      screen.getByRole('button', { name: new RegExp(item.title) }),
    );
    expect(onselect).toHaveBeenLastCalledWith(item);
  }
  view.switchLocale('en');
  expect(captions()).toEqual([
    'Issue',
    'Draft issue',
    'Pull request',
    providerKind,
  ]);
  expect(onmove).not.toHaveBeenCalled();
  expect(onrefresh).not.toHaveBeenCalled();
});

it('keeps provider request status distinct from stock delivery event and lifecycle captions', () => {
  const request = {
    id: 'r',
    title: 'Original requester title',
    description: 'Original requester message',
    type: 'approval',
    status: 'planned',
    deliveryStatus: 'ci' as string | undefined,
  };
  const events = [
    { id: 'ci1', type: 'ci', sequence: 1, occurredAt: '2026-07-11T12:00:00Z' },
    {
      id: 'ci2',
      type: 'ci',
      sequence: 2,
      occurredAt: '2026-07-11T12:00:00Z',
      label: 'projects.ui.value_ci',
    },
    {
      id: 'other',
      type: 'triaged',
      sequence: 3,
      occurredAt: '2026-07-11T12:00:00Z',
    },
  ];
  const view = localized(DevelopmentRequestDetail, { request, events });
  const statuses = () =>
    [
      ...view.container.querySelectorAll(
        'article > header strong, article > dl dd',
      ),
    ].map((element) => element.textContent);
  expect(statuses()).toEqual(['ci', 'ci']);
  expect(screen.getByText('approval')).toBeVisible();
  expect(screen.getByText('Continuous integration')).toBeVisible();
  view.switchLocale('es');
  expect(statuses()).toEqual(['ci', 'ci']);
  expect(screen.getByText('Integración continua')).toBeVisible();
  expect(screen.getByText('projects.ui.value_ci')).toBeVisible();
  expect(screen.getByText('triaged')).toBeVisible();
  expect(screen.getByText(request.title)).toBeVisible();

  view.updateProps({
    request: { ...request, deliveryStatus: 'planned' },
    events,
  });
  expect(statuses()).toEqual(['planned', 'planned']);
  view.updateProps({ request: { ...request, deliveryStatus: '' }, events });
  expect(statuses()).toEqual(['Desconocido', 'Desconocido']);
  view.updateProps({
    request: { ...request, deliveryStatus: undefined },
    events,
  });
  expect(statuses()).toEqual(['Planificado', 'Planificado']);
});

it('keeps cross-field board columns, request kinds and origins literal', async () => {
  const onselect = vi.fn();
  const extension = {
    id: 'r-ext',
    title: 'Original extension title',
    description: 'Extension description',
    type: 'preview',
    status: 'planned' as const,
    deliveryStatus: 'ci',
  };
  const stock = {
    id: 'r-stock',
    title: 'Stock request',
    description: 'Stock description',
    type: 'support',
    status: 'planned' as const,
  };
  const board = localized(DevelopmentBoard, {
    columns: ['ci', 'planned'],
    requests: [extension, stock],
    onselect,
  });
  const list = localized(DevelopmentRequestList, {
    requests: [
      { ...extension, requesterId: 'requester', origin: 'agent' },
      { ...stock, requesterId: 'requester', origin: 'managed-app' },
    ],
  });
  board.switchLocale('es');
  list.switchLocale('es');
  const lanes = [...board.container.querySelectorAll('.smrt-board__lane')].map(
    (lane) => lane.getAttribute('aria-label'),
  );
  expect(lanes[0]).toMatch(/^ci,/);
  expect(lanes[1]).toMatch(/^Planificado,/);
  expect(within(board.container).getByText('preview')).toBeVisible();
  expect(within(board.container).getByText('Soporte')).toBeVisible();
  expect(within(list.container).getByText('preview')).toBeVisible();
  expect(within(list.container).getByText('agent')).toBeVisible();
  expect(
    within(list.container).getByText('Aplicación gestionada'),
  ).toBeVisible();
  await userEvent.click(
    within(board.container).getByRole('button', {
      name: /Original extension title/,
    }),
  );
  expect(onselect).toHaveBeenCalledExactlyOnceWith(extension);
});

it('renders a request description once and preserves author text in Spanish', () => {
  const request = {
    requesterId: 'requester',
    type: 'support',
    status: 'planned',
  } as const;
  const view = localized(DevelopmentRequestList, {
    requests: [
      {
        ...request,
        id: 'titled',
        title: 'Host title',
        description: 'Host body',
      },
      { ...request, id: 'legacy', description: 'Legacy body' },
      { ...request, id: 'cleared', title: null, description: 'Cleared body' },
      {
        ...request,
        id: 'empty',
        title: '',
        description: 'Empty-title body',
        status: 'withdrawn',
      },
    ],
  });
  view.switchLocale('es');
  expect(screen.getByRole('heading', { name: 'Host title' })).toBeVisible();
  expect(screen.getByText('Host body', { selector: 'p' })).toBeVisible();
  for (const body of ['Legacy body', 'Cleared body', 'Empty-title body']) {
    expect(screen.getByRole('heading', { name: body })).toBeVisible();
    expect(screen.getAllByText(body)).toHaveLength(1);
  }
  expect(screen.getAllByText('Soporte')).toHaveLength(4);
  expect(screen.getAllByText('Planificado')).toHaveLength(3);
  expect(screen.getByText('Retirada')).toBeVisible();
});

it('localizes the optional request title and submits the trimmed author text', async () => {
  const onsubmit = vi.fn();
  const form = localized(DevelopmentRequestForm, { onsubmit });
  form.switchLocale('es');
  const title = screen.getByLabelText('Título (opcional)');
  expect(title).not.toBeRequired();
  await userEvent.type(title, '  Author title  ');
  await userEvent.type(screen.getByLabelText('Descripción'), 'Author body');
  await userEvent.click(
    screen.getByRole('button', { name: 'Enviar solicitud' }),
  );
  expect(onsubmit).toHaveBeenCalledExactlyOnceWith({
    type: 'feature',
    title: 'Author title',
    description: 'Author body',
    evidence: [],
    visibility: 'requester',
    origin: 'managed-app',
    discussion: '',
  });
});

it.each([
  false,
  true,
])('keeps governance DOM identity for colliding labels and repeated wire pairs (%s)', (repeat) => {
  const raw: ProjectContextReference[] = [
    { kind: 'spec', ref: 'a:b/x', label: 'First literal' },
    { kind: 'cookbook', ref: 'a:b/x', label: 'projects.ui.value_spec' },
  ];
  if (repeat) raw.push({ ...raw[0], label: 'Third literal' }, { ...raw[0] });
  const contextReferences = parseContextReferences(
    serializeContextReferences(raw),
  );
  expect(contextReferences).toEqual(raw);
  const view = localized(ProjectQuestionsAndDecisions, {
    questions: [
      {
        id: 'q1',
        status: 'open' as const,
        prompt: 'Original question',
        revision: 5,
        contextReferences,
      },
    ],
    decisions: [
      {
        id: 'd1',
        status: 'open' as const,
        question: 'Original decision',
        revision: 7,
        contextReferences,
      },
    ],
  });
  const rows = () => [
    ...view.container.querySelectorAll('article ul[aria-label] > li'),
  ];
  const initial = rows();
  expect(initial).toHaveLength(raw.length * 2);
  view.switchLocale('es', {
    'projects.ui.value_spec': 'Misma etiqueta',
    'projects.ui.value_cookbook': 'Misma etiqueta',
  });
  expect(rows().map((row) => row.querySelector('small')?.textContent)).toEqual(
    Array(raw.length * 2).fill('Misma etiqueta'),
  );
  expect(rows().map((row) => row.firstChild?.textContent?.trim())).toEqual(
    [...raw, ...raw].map(({ label }) => label),
  );
  rows().forEach((row, index) => {
    expect(row).toBe(initial[index]);
  });
  view.switchLocale('en');
  rows().forEach((row, index) => {
    expect(row).toBe(initial[index]);
  });
});

it.each([
  'decision',
  'mixed',
  'question',
] as const)('counts skipped %s records using the actual review controls', async (kind) => {
  const questions =
    kind === 'decision'
      ? []
      : [
          {
            id: 'q',
            prompt: 'Original question',
            status: 'open' as const,
            revision: 5,
            canResolve: true,
          },
        ];
  const decisions =
    kind === 'question'
      ? []
      : [
          {
            id: 'd',
            question: 'Original decision',
            options: [{ id: 'host-choice', label: 'Original choice {raw}' }],
            status: 'open' as const,
            revision: 7,
            canResolve: true,
          },
        ];
  const onanswer = vi.fn();
  const ondecide = vi.fn();
  const onadvance = vi.fn();
  const view = localized(ProjectInterview, {
    questions,
    decisions,
    onanswer,
    ondecide,
    onadvance,
  });
  const count = questions.length + decisions.length;
  for (let index = 0; index < count; index++) {
    await userEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
  }
  expect(
    screen.getByText(
      count === 1
        ? '1 skipped item still needs your input.'
        : '2 skipped items still need your input.',
    ),
  ).toBeVisible();
  expect(onadvance).toHaveBeenLastCalledWith({
    index: count,
    total: count,
    id: null,
    kind: null,
    reason: 'skip',
  });
  view.switchLocale('es');
  expect(
    screen.getByText(
      count === 1
        ? 'Queda 1 elemento omitido por completar.'
        : 'Quedan 2 elementos omitidos por completar.',
    ),
  ).toBeVisible();
  await userEvent.click(
    screen.getByRole('button', { name: 'Revisar elementos omitidos' }),
  );
  expect(
    screen.getByRole('heading', {
      name: kind === 'decision' ? 'Original decision' : 'Original question',
    }),
  ).toHaveFocus();
  expect(onadvance).toHaveBeenLastCalledWith({
    index: 0,
    total: count,
    id: kind === 'decision' ? 'd' : 'q',
    kind: kind === 'decision' ? 'decision' : 'question',
    reason: 'review',
  });
  expect(onanswer).not.toHaveBeenCalled();
  expect(ondecide).not.toHaveBeenCalled();

  if (kind === 'decision') {
    await userEvent.click(
      screen.getByRole('radio', { name: 'Original choice {raw}' }),
    );
    await userEvent.type(
      screen.getByLabelText('¿Algo que añadir? (opcional)'),
      'Original rationale',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Guardar y continuar' }),
    );
    expect(ondecide).toHaveBeenCalledExactlyOnceWith({
      id: 'd',
      outcome: 'host-choice',
      rationale: 'Original rationale',
      expectedRevision: 7,
    });
  }
});
