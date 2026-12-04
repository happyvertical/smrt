import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { messageCatalog as educationCatalog } from '../../../../education/src/i18n/catalog.js';
import { messageCatalog } from '../../i18n/catalog.js';
import type { ProposalCatalogEntry } from '../../proposal-dto.js';
import type { ItemReviewView, ReviewAction } from '../../review-dto.js';
import { argumentFields } from '../argument-fields.js';
import { IntakeInbox, IntakeReview } from '../index.js';
import { displayEntries } from '../view-utils.js';
import InboxLocaleHarness from './locale-harness.svelte';
import WorkspaceLocaleHarness from './r27-workspace-harness.svelte';
import { entry, host, view } from './review-fixtures.js';
import ReviewLocaleHarness from './review-locale-harness.svelte';

afterEach(cleanup);
const HANDLER = 'teamworks:vendor-bill.record';
function catalogEntry(
  extra: Partial<ProposalCatalogEntry> = {},
): ProposalCatalogEntry {
  return {
    id: HANDLER,
    version: '1',
    description: 'Record a vendor bill',
    kind: 'operation',
    capability: null,
    argsSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['vendorId', 'total'],
      properties: {
        vendorId: { type: 'string' },
        memo: { type: 'string', title: 'Memo' },
        total: { type: 'integer', title: 'Total (cents)' },
        paid: { type: 'boolean', title: 'Paid' },
        dueOn: { type: 'string', format: 'date', title: 'Due' },
        currency: { type: 'string', enum: ['CAD', 'USD'], title: 'Currency' },
        lines: { type: 'array', items: { type: 'object' } },
      },
    },
    references: { vendorId: { kind: 'candidate', model: 'Vendor' } },
    operation: { model: 'Bill', action: 'create', version: '1' },
    ...extra,
  };
}
function action(extra: Partial<ReviewAction> = {}): ReviewAction {
  return {
    review: {
      actionId: 'action',
      proposalId: 'proposal',
      revision: 2,
      reviewVersion: 4,
      bindingHash: 'binding',
      display: { Vendor: 'Acme Supply', Total: '$12.50', Lines: 2 } as never,
      state: 'waiting_review',
    },
    args: { vendorId: 'vendor-uuid', total: 1250, currency: 'CAD' },
    handlerId: HANDLER,
    handlerVersion: '1',
    ...extra,
  };
}
function reviewView(
  options: { label?: string; schema?: boolean; act?: ReviewAction } = {},
): ItemReviewView {
  const current = view('item', 'waiting');
  const handler =
    options.schema === false
      ? catalogEntry({ argsSchema: {}, references: {} })
      : catalogEntry();
  current.catalog = [
    { ...handler, ...(options.label ? { label: options.label } : {}) },
  ];
  current.generation!.offered = [
    {
      handler,
      candidates: [
        {
          key: 'vendor-key',
          model: 'Vendor',
          id: 'vendor-uuid',
          revision: '1',
          label: 'Acme Supply',
        },
      ],
    },
  ];
  current.generation!.suggestions = [
    {
      handlerId: HANDLER,
      handlerVersion: '1',
      args: { vendorId: 'vendor-uuid', total: 1250 },
      evidence: [],
      alternatives: [],
      missingFields: [],
      explanation: 'A vendor bill.',
      disposition: 'ready_for_review',
    },
  ];
  current.reviews.actions = [options.act ?? action()];
  return current;
}
const advanced = () =>
  screen.getByRole('textbox', {
    name: 'Exact arguments (JSON)',
  }) as HTMLTextAreaElement;

describe('handler display labels (#4503)', () => {
  it('draws the catalog label in the proposal heading, the action heading and the start select', async () => {
    const callbacks = host(() => reviewView({ label: 'Record vendor bill' }), {
      startAction: vi.fn(async () => {}),
    });
    render(IntakeReview, { host: callbacks, itemId: 'item' });
    expect(
      await screen.findAllByRole('heading', { name: 'Record vendor bill' }),
    ).toHaveLength(2);
    expect(screen.queryByRole('heading', { name: HANDLER })).toBeNull();
    expect(
      screen.getByRole('option', { name: 'Record vendor bill' }),
    ).toBeTruthy();
  });
  it('falls back to the handler id', async () => {
    render(IntakeReview, { host: host(() => reviewView()), itemId: 'item' });
    expect(
      await screen.findAllByRole('heading', { name: HANDLER }),
    ).toHaveLength(2);
  });
});

describe('state labels (#4503)', () => {
  it('draws review states and generation outcomes through i18n keys, raw only when unknown', async () => {
    render(IntakeReview, { host: host(() => reviewView()), itemId: 'item' });
    expect((await screen.findByTestId('review-state')).textContent).toBe(
      'State: Waiting for review',
    );
    expect(screen.getByTestId('generation-outcome').textContent).toBe(
      'Suggestions ready',
    );
    cleanup();
    const odd = action();
    odd.review.state = 'some_new_state';
    render(IntakeReview, {
      host: host(() => reviewView({ act: odd })),
      itemId: 'item',
    });
    expect((await screen.findByTestId('review-state')).textContent).toBe(
      'State: some_new_state',
    );
  });
});

describe('arguments as fields (#4503)', () => {
  it('derives fields from supported top-level schema properties', () => {
    expect(
      argumentFields(catalogEntry().argsSchema, catalogEntry().references),
    ).toEqual([
      {
        name: 'vendorId',
        title: 'vendorId',
        required: true,
        kind: 'candidate',
        model: 'Vendor',
      },
      { name: 'memo', title: 'Memo', required: false, kind: 'text' },
      {
        name: 'total',
        title: 'Total (cents)',
        required: true,
        kind: 'integer',
      },
      { name: 'paid', title: 'Paid', required: false, kind: 'boolean' },
      { name: 'dueOn', title: 'Due', required: false, kind: 'date' },
      {
        name: 'currency',
        title: 'Currency',
        required: false,
        kind: 'enum',
        options: ['CAD', 'USD'],
      },
    ]);
    expect(
      argumentFields({
        properties: {
          at: { type: ['string', 'null'], format: 'date-time' },
          rate: { type: 'number', minimum: 0 },
        },
      }),
    ).toEqual([
      { name: 'at', title: 'at', required: false, kind: 'date-time' },
      {
        name: 'rate',
        title: 'rate',
        required: false,
        kind: 'number',
        minimum: 0,
      },
    ]);
    expect(argumentFields({})).toEqual([]);
  });
  it('edits the arguments through fields, keeps JSON under a collapsed Advanced, and labels references', async () => {
    const callbacks = host(() => reviewView());
    render(IntakeReview, { host: callbacks, itemId: 'item' });
    const fields = await screen.findByTestId('argument-fields');
    const details = screen.getByTestId(
      'advanced-arguments',
    ) as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(within(details).getByRole('textbox')).toBe(advanced());
    // The reference shows the candidate's label, not its UUID.
    expect(
      (
        within(fields).getByRole('combobox', {
          name: 'vendorId *',
        }) as HTMLInputElement
      ).value,
    ).toBe('Acme Supply');
    const total = within(fields).getByRole('spinbutton', {
      name: 'Total (cents) *',
    }) as HTMLInputElement;
    expect(total.value).toBe('1250');
    await fireEvent.input(total, { target: { value: '1300' } });
    await fireEvent.input(
      within(fields).getByRole('textbox', { name: 'Memo' }),
      {
        target: { value: 'March' },
      },
    );
    await fireEvent.click(
      within(fields).getByRole('checkbox', { name: 'Paid' }),
    );
    await fireEvent.input(within(fields).getByLabelText('Due'), {
      target: { value: '2026-11-30' },
    });
    await fireEvent.change(
      within(fields).getByRole('combobox', { name: 'Currency' }),
      {
        target: { value: 'USD' },
      },
    );
    await waitFor(() =>
      expect(JSON.parse(advanced().value)).toEqual({
        vendorId: 'vendor-uuid',
        total: 1300,
        currency: 'USD',
        memo: 'March',
        paid: true,
        dueOn: '2026-11-30',
      }),
    );
    // Edited arguments need a new review, sent as corrected arguments.
    await fireEvent.click(
      screen.getByRole('button', { name: 'Save edits for new review' }),
    );
    await waitFor(() =>
      expect(callbacks.decide).toHaveBeenCalledWith(
        expect.objectContaining({
          decision: 'correct',
          correctedArgs: expect.objectContaining({ total: 1300, paid: true }),
        }),
      ),
    );
  });
  it('searches a reference field and stores the chosen id', async () => {
    const callbacks = host(() => reviewView());
    vi.mocked(callbacks.candidates).mockResolvedValue({
      items: [
        {
          key: 'k2',
          model: 'Vendor',
          id: 'other-uuid',
          revision: '1',
          label: 'Bolt Hardware',
        },
        {
          key: 'k3',
          model: 'Customer',
          id: 'customer-uuid',
          revision: '1',
          label: 'Not a vendor',
        },
      ],
      truncated: false,
    });
    render(IntakeReview, { host: callbacks, itemId: 'item' });
    const vendor = (await screen.findByRole('combobox', {
      name: 'vendorId *',
    })) as HTMLInputElement;
    await fireEvent.input(vendor, { target: { value: 'Bol' } });
    await waitFor(() =>
      expect(callbacks.candidates).toHaveBeenCalledWith({
        itemId: 'item',
        handlerId: HANDLER,
        handlerVersion: '1',
        query: 'Bol',
      }),
    );
    expect(screen.queryByRole('option', { name: 'Not a vendor' })).toBeNull();
    await fireEvent.click(
      await screen.findByRole('option', { name: 'Bolt Hardware' }),
    );
    await waitFor(() =>
      expect(JSON.parse(advanced().value).vendorId).toBe('other-uuid'),
    );
    expect(vendor.value).toBe('Bolt Hardware');
  });
  it('keeps the plain JSON textarea when the schema declares no fields', async () => {
    render(IntakeReview, {
      host: host(() => reviewView({ schema: false })),
      itemId: 'item',
    });
    await screen.findByRole('textbox', { name: 'Exact arguments (JSON)' });
    expect(screen.queryByTestId('argument-fields')).toBeNull();
    expect(screen.queryByTestId('advanced-arguments')).toBeNull();
  });
});

describe('effects view (#4503)', () => {
  it('flattens the framework display shape to the handler preview fields', () => {
    expect(
      displayEntries({
        preview: { Vendor: 'Acme', Lines: 2 },
        dependencies: [],
      }),
    ).toEqual([
      ['Vendor', 'Acme'],
      ['Lines', '2'],
    ]);
    expect(
      displayEntries({
        step: { preview: { Vendor: 'Acme' }, dependencies: [{ field: 'x' }] },
        plan: { Steps: '2' },
      }),
    ).toEqual([
      ['Vendor', 'Acme'],
      ['dependencies', '[{"field":"x"}]'],
      ['plan', '{"Steps":"2"}'],
    ]);
    // A preview field named like framework metadata keeps its name; the
    // metadata row is qualified so the rendered list keys stay unique.
    expect(
      displayEntries({
        step: { preview: { plan: 'Monthly' }, dependencies: [] },
        plan: { Steps: '2' },
      }),
    ).toEqual([
      ['plan', 'Monthly'],
      ['metadata.plan', '{"Steps":"2"}'],
    ]);
    expect(
      displayEntries({
        preview: { dependencies: 'none' },
        dependencies: [{ field: 'x' }],
      }).map(([name]) => name),
    ).toEqual(['dependencies', 'metadata.dependencies']);
    expect(displayEntries({})).toEqual([]);
    expect(displayEntries(undefined)).toEqual([]);
  });
  it('draws display as a definition list', async () => {
    render(IntakeReview, { host: host(() => reviewView()), itemId: 'item' });
    const list = await screen.findByTestId('effects');
    expect(list.tagName).toBe('DL');
    expect(
      [...list.querySelectorAll('dt')].map((node) => node.textContent),
    ).toEqual(['Vendor', 'Total', 'Lines']);
    expect(
      [...list.querySelectorAll('dd')].map((node) => node.textContent),
    ).toEqual(['Acme Supply', '$12.50', '2']);
  });
});

describe('feedback state (#4503)', () => {
  it('presses the loaded judgment and supersedes it on a second judgment', async () => {
    const judged = reviewView({
      act: action({
        feedback: {
          id: 'feedback-1',
          judgment: 'correct',
          recordedAt: '2026-10-30T00:00:00.000Z',
        },
      }),
    });
    const callbacks = host(() => judged, {
      feedback: vi.fn(async () => ({
        id: 'feedback-2',
        digest: 'd',
        kind: 'interpretation' as const,
      })),
    });
    render(IntakeReview, { host: callbacks, itemId: 'item' });
    const correct = await screen.findByRole('button', { name: 'Correct' });
    const incorrect = screen.getByRole('button', { name: 'Incorrect' });
    expect(correct.getAttribute('aria-pressed')).toBe('true');
    expect(incorrect.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByTestId('feedback-sent')).toBeNull();
    await fireEvent.click(incorrect);
    await waitFor(() =>
      expect(callbacks.feedback).toHaveBeenCalledWith(
        expect.objectContaining({
          judgment: 'incorrect',
          supersedesId: 'feedback-1',
        }),
      ),
    );
    expect((await screen.findByTestId('feedback-sent')).textContent).toBe(
      'Feedback sent.',
    );
  });
  it('without loaded state, the sent judgment is pressed and the receipt is superseded next', async () => {
    const callbacks = host(() => reviewView(), {
      feedback: vi.fn(async () => ({
        id: 'receipt-1',
        digest: 'd',
        kind: 'interpretation' as const,
      })),
    });
    render(IntakeReview, { host: callbacks, itemId: 'item' });
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Correct' }),
    );
    await screen.findByTestId('feedback-sent');
    expect(
      screen
        .getByRole('button', { name: 'Correct' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(vi.mocked(callbacks.feedback!).mock.calls[0][0]).not.toHaveProperty(
      'supersedesId',
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Incorrect' }));
    await waitFor(() =>
      expect(vi.mocked(callbacks.feedback!).mock.calls[1][0]).toMatchObject({
        judgment: 'incorrect',
        supersedesId: 'receipt-1',
      }),
    );
  });
});

describe('confidence (#4503)', () => {
  it('draws nothing when the provider reports no confidence', async () => {
    render(IntakeReview, { host: host(() => reviewView()), itemId: 'item' });
    await screen.findByTestId('generation-outcome');
    expect(screen.queryByText('Confidence unavailable')).toBeNull();
    expect(screen.queryByText(/Reported confidence/)).toBeNull();
  });
});

describe('assignee picker (#4503)', () => {
  it('searches the host and assigns the chosen id; free text without the callback', async () => {
    const assignees = vi.fn(async (query: string) => [
      { id: 'user-7', label: `Pat ${query}`.trim() },
    ]);
    const callbacks = host(view, {
      list: vi.fn(async () => ({ items: [entry('a')] })),
      assignees,
    });
    render(IntakeInbox, { host: callbacks });
    const picker = (await screen.findByRole('combobox', {
      name: 'Assignee: Row a',
    })) as HTMLInputElement;
    expect(
      screen.queryByRole('textbox', { name: 'Assignee ID: Row a' }),
    ).toBeNull();
    await fireEvent.input(picker, { target: { value: 'Ro' } });
    await waitFor(() => expect(assignees).toHaveBeenCalledWith('Ro'));
    await fireEvent.click(
      await screen.findByRole('option', { name: 'Pat Ro' }),
    );
    expect(picker.value).toBe('Pat Ro');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Save assignment' }),
    );
    await waitFor(() =>
      expect(callbacks.assign).toHaveBeenCalledWith(
        expect.objectContaining({ itemId: 'a', assigneeId: 'user-7' }),
      ),
    );
    cleanup();
    render(IntakeInbox, {
      host: host(view, { list: vi.fn(async () => ({ items: [entry('a')] })) }),
    });
    expect(
      await screen.findByRole('textbox', { name: 'Assignee ID: Row a' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('combobox', { name: 'Assignee: Row a' }),
    ).toBeNull();
  });
});

it('projects explicit reviewer handler and candidate hints live without rewriting canonical candidates', async () => {
  const current = reviewView();
  Object.assign(current.catalog![0], {
    labelKey: 'stock.handler.label',
    descriptionKey: 'stock.handler.description',
    candidateLabelKey: 'stock.handler.candidate',
  });
  const rawCandidate = current.generation!.offered[0].candidates[0];
  const rawLabel = rawCandidate.label;
  const messages = (locale: string) => ({
    locale,
    messages:
      locale === 'es'
        ? {
            'stock.handler.label': 'Extraer preguntas',
            'stock.handler.description': 'Revisar las preguntas extraídas.',
            'stock.handler.candidate': 'Intento capturado actual',
          }
        : {
            'stock.handler.label': 'Extract questions',
            'stock.handler.description': 'Review extracted questions.',
            'stock.handler.candidate': 'Current captured attempt',
          },
  });
  const store = createI18nContext(messages('es'));
  render(ReviewLocaleHarness, { store, host: host(() => current) });
  expect(
    (await screen.findAllByRole('heading', { name: 'Extraer preguntas' }))
      .length,
  ).toBeGreaterThan(0);
  expect(
    screen.getAllByDisplayValue('Intento capturado actual').length,
  ).toBeGreaterThan(0);
  store.snapshot = messages('en');
  await tick();
  expect(
    screen.getAllByRole('heading', { name: 'Extract questions' }).length,
  ).toBeGreaterThan(0);
  expect(
    screen.getAllByDisplayValue('Current captured attempt').length,
  ).toBeGreaterThan(0);
  expect(rawCandidate.label).toBe(rawLabel);
  expect(rawCandidate.key).toBe('vendor-key');
  expect(rawCandidate.id).toBe('vendor-uuid');
});

function r27Snapshot(locale: 'en' | 'es') {
  return {
    locale,
    messages: {
      ...Object.fromEntries(
        messageCatalog.messages
          .filter((message) => message.locale === locale)
          .map(({ key, template }) => [key, template]),
      ),
      'fixture.vendor':
        locale === 'es' ? 'Proveedor autorizado' : 'Authorized vendor',
      'fixture.untrusted': 'UNTRUSTED GENERATED CAPTION',
    },
  };
}

describe('round 27 localization regressions', () => {
  it.each([
    'matching',
    'mismatched',
    'absent',
    'missing-message',
  ])('projects needs_review field captions with %s reviewer presentation', async (binding) => {
    const current = reviewView();
    current.reviews.actions = [];
    const suggestion = current.generation!.suggestions[0];
    suggestion.disposition = 'needs_review';
    suggestion.args = { ...suggestion.args, memo: 'Literal draft' };
    const handler = current.generation!.offered[0].handler;
    handler.candidateLabelKey = 'fixture.untrusted';
    current.catalog =
      binding === 'absent'
        ? []
        : [
            catalogEntry({
              version: binding === 'mismatched' ? '2' : '1',
              candidateLabelKey:
                binding === 'missing-message'
                  ? 'fixture.missing'
                  : 'fixture.vendor',
            }),
          ];
    const store = createI18nContext(r27Snapshot('en'));
    const candidate = current.generation!.offered[0].candidates[0];
    const second = {
      ...candidate,
      key: 'other-key',
      id: 'other-uuid',
      label: 'Other vendor',
    };
    const callbacks = host(() => current, {
      candidates: vi.fn(async () => ({ items: [second], truncated: false })),
    });
    render(ReviewLocaleHarness, { store, host: callbacks });
    const field = await screen.findByRole('combobox', { name: 'vendorId *' });
    expect(field).toHaveProperty(
      'value',
      binding === 'matching' ? 'Authorized vendor' : 'Acme Supply',
    );
    store.snapshot = r27Snapshot('es');
    await tick();
    expect(field).toHaveProperty(
      'value',
      binding === 'matching' ? 'Proveedor autorizado' : 'Acme Supply',
    );
    await fireEvent.input(field, { target: { value: 'Other' } });
    await fireEvent.click(
      await screen.findByRole('option', {
        name: binding === 'matching' ? 'Proveedor autorizado' : 'Other vendor',
      }),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Preparar revisión' }),
    );
    expect(callbacks.preview).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        attemptId: 'generation-attempt',
        index: 0,
        args: { vendorId: 'other-uuid', total: 1250, memo: 'Literal draft' },
      }),
    );
    expect(candidate).toMatchObject({
      id: 'vendor-uuid',
      label: 'Acme Supply',
    });
    expect(handler.candidateLabelKey).toBe('fixture.untrusted');
  });

  it('projects a trusted caption through the standalone needs_review picker and keeps its selected ID', async () => {
    const current = reviewView({ schema: false });
    current.reviews.actions = [];
    const suggestion = current.generation!.suggestions[0];
    suggestion.disposition = 'needs_review';
    const handler = current.generation!.offered[0].handler;
    handler.references = { vendorId: { kind: 'candidate', model: 'Vendor' } };
    current.catalog![0].candidateLabelKey = 'fixture.vendor';
    const candidate = {
      ...current.generation!.offered[0].candidates[0],
      id: 'selected-uuid',
    };
    const callbacks = host(() => current, {
      candidates: vi.fn(async () => ({ items: [candidate], truncated: false })),
    });
    const store = createI18nContext(r27Snapshot('en'));
    render(ReviewLocaleHarness, { store, host: callbacks });
    await fireEvent.change(
      await screen.findByRole('combobox', { name: 'Argument field' }),
      { target: { value: 'vendorId' } },
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Search destinations' }),
    );
    await screen.findByText('Authorized vendor');
    store.snapshot = r27Snapshot('es');
    await tick();
    expect(screen.getByText('Proveedor autorizado')).toBeTruthy();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Elegir destino' }),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Preparar revisión' }),
    );
    expect(callbacks.preview).toHaveBeenCalledWith(
      expect.objectContaining({
        args: { vendorId: 'selected-uuid', total: 1250 },
      }),
    );
  });

  it('localizes the owned list and review fallback while preserving identical-looking authored text', async () => {
    const initial = Object.assign(entry('abcdefgh-item'), {
      label: 'Intake abcdefgh',
      labelFallback: { kind: 'intake' as const, shortId: 'abcdefgh' },
    });
    const authored = {
      ...entry('abcdefgh-authored'),
      label: 'Intake abcdefgh',
    };
    const store = createI18nContext(r27Snapshot('es'));
    const callbacks = host(() => ({ ...view('item'), entry: initial }), {
      list: vi.fn(async () => ({ items: [initial, authored] })),
    });
    render(InboxLocaleHarness, { store, host: callbacks });
    expect(
      await screen.findByRole('heading', { name: 'Entrada abcdefgh' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: 'Intake abcdefgh' }),
    ).toBeTruthy();
    expect(initial.label).toBe('Intake abcdefgh');
    cleanup();
    render(ReviewLocaleHarness, { store, host: callbacks });
    expect(
      await screen.findByRole('heading', { name: 'Entrada abcdefgh' }),
    ).toBeTruthy();
  });

  it('localizes owned warnings while keeping unknown provider warning text literal', async () => {
    const current = reviewView();
    current.generation!.warnings = [
      'candidate_set_truncated',
      'source_incomplete',
      'provider: future-category',
    ];
    const store = createI18nContext(r27Snapshot('es'));
    render(ReviewLocaleHarness, { store, host: host(() => current) });
    expect(
      await screen.findByText('Se limitó la lista de destinos posibles.'),
    ).toBeTruthy();
    expect(screen.getByText('La fuente está incompleta.')).toBeTruthy();
    expect(screen.getByText('provider: future-category')).toBeTruthy();
    expect(current.generation!.warnings[0]).toBe('candidate_set_truncated');
  });

  it('keeps one settled announcement reactive, with current language and canonical follow counts', async () => {
    const pending = view('item', 'processing');
    const settled = view('item', 'unresolved');
    settled.generation!.outcome = 'provider_error';
    const second = view('another', 'unresolved');
    second.instruction = {
      current: null,
      applied: null,
      stale: false,
      failure: 'timeout',
    };
    const loadingSecond = view('another', 'processing');
    const calls = new Map<string, number>();
    const callbacks = host(() => pending, {
      list: vi.fn(async () => ({
        items: [pending.entry, loadingSecond.entry],
      })),
      load: vi.fn(async (id) => {
        const count = (calls.get(id) ?? 0) + 1;
        calls.set(id, count);
        if (id === 'another') return count === 1 ? loadingSecond : second;
        return count < 3 ? pending : settled;
      }),
    });
    const store = createI18nContext(r27Snapshot('en'));
    render(WorkspaceLocaleHarness, { store, host: callbacks });
    const region = await screen.findByTestId('background-update');
    await waitFor(() =>
      expect(region.textContent).toBe(
        'Row item: Failed: Interpretation failed',
      ),
    );
    expect(region.getAttribute('role')).toBe('status');
    expect(screen.getByText('Failed: The operation timed out')).toBeTruthy();
    const reads = vi.mocked(callbacks.load).mock.calls.length;
    store.snapshot = r27Snapshot('es');
    await tick();
    expect(region.textContent).toBe(
      'Row item: Fallido: La interpretación falló',
    );
    expect(
      screen.getByText('Fallido: Se agotó el tiempo de espera'),
    ).toBeTruthy();
    expect(callbacks.load).toHaveBeenCalledTimes(reads);
    expect(callbacks.preview).not.toHaveBeenCalled();
    expect(callbacks.decide).not.toHaveBeenCalled();
  });

  it('retranslates a completed follow announcement and its stock label without replaying the read', async () => {
    const itemId = 'abcdefgh-item';
    const pending = view(itemId, 'processing');
    const settled = reviewView();
    settled.entry = entry(itemId);
    pending.entry.label = 'Intake abcdefgh';
    pending.entry.labelFallback = { kind: 'intake', shortId: 'abcdefgh' };
    settled.entry.label = 'Literal detail caption';
    settled.reviews.actions = [];
    let reads = 0;
    const callbacks = host(() => pending, {
      load: vi.fn(async () => (++reads === 1 ? pending : settled)),
    });
    const store = createI18nContext(r27Snapshot('en'));
    render(WorkspaceLocaleHarness, { store, host: callbacks });
    const region = await screen.findByTestId('background-update');
    await waitFor(() =>
      expect(region.textContent).toBe('Intake abcdefgh: Ready to review'),
    );
    store.snapshot = r27Snapshot('es');
    await tick();
    expect(region.textContent).toBe('Entrada abcdefgh: Listo para revisar');
    expect(
      screen.getByRole('heading', { name: 'Entrada abcdefgh' }),
    ).toBeTruthy();
    expect(callbacks.load).toHaveBeenCalledTimes(2);
    expect(callbacks.list).toHaveBeenCalledOnce();
    expect(callbacks.preview).not.toHaveBeenCalled();
    expect(callbacks.decide).not.toHaveBeenCalled();
  });

  it('names framework effect headings separately from colliding handler keys', async () => {
    const current = reviewView();
    const saved = current.reviews.actions[0];
    saved.review.display = {
      step: {
        preview: { plan: 'Literal plan', dependencies: 'Literal dependencies' },
        dependencies: [{ field: 'host' }],
      },
      plan: { Steps: 2 },
    };
    const store = createI18nContext(r27Snapshot('es'));
    render(ReviewLocaleHarness, { store, host: host(() => current) });
    const list = await screen.findByTestId('effects');
    expect(
      [...list.querySelectorAll('dt')].map((el) => el.textContent),
    ).toEqual(['plan', 'dependencies', 'Dependencias', 'Plan']);
    expect(
      [...list.querySelectorAll('dd')].map((el) => el.textContent),
    ).toEqual([
      'Literal plan',
      'Literal dependencies',
      '[{"field":"host"}]',
      '{"Steps":2}',
    ]);
    expect(displayEntries(saved.review.display).map(([name]) => name)).toEqual([
      'plan',
      'dependencies',
      'metadata.dependencies',
      'metadata.plan',
    ]);
  });
});

function educationReviewView({
  handlerId = '@happyvertical/smrt-education:review-submission',
  version = '1',
  reviewer = 'stock',
  title,
  actionName = 'create',
  candidateModel = '@happyvertical/smrt-education:Submission',
}: {
  handlerId?: string;
  version?: string;
  reviewer?: 'stock' | 'absent' | 'different-version' | 'unkeyed';
  title?: string;
  actionName?: string;
  candidateModel?: string;
} = {}) {
  const current = reviewView();
  const handler = catalogEntry({
    id: handlerId,
    version,
    labelKey: 'education.handlers.review_submission.label',
    candidateLabelKey: 'education.handlers.review_submission.current_attempt',
    operation: {
      model: '@happyvertical/smrt-education:Grade',
      action: actionName,
      version: '1',
    },
    argsSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['submissionId', 'score', 'feedback'],
      properties: {
        submissionId: {
          type: 'string',
          minLength: 1,
          maxLength: 64,
          ...(title === undefined ? {} : { title }),
        },
        score: { type: ['number', 'null'], minimum: 0, maximum: 1 },
        feedback: { type: 'string', maxLength: 10000 },
      },
    },
    references: { submissionId: { kind: 'candidate', model: candidateModel } },
  });
  current.reviews.actions = [];
  const generation = current.generation;
  if (!generation) throw new Error('Missing review generation fixture');
  current.catalog =
    reviewer === 'absent'
      ? []
      : [
          {
            ...handler,
            version: reviewer === 'different-version' ? 'other' : version,
            ...(reviewer === 'unkeyed'
              ? { labelKey: undefined, candidateLabelKey: undefined }
              : {}),
          },
        ];
  generation.offered = [
    {
      handler,
      candidates: [
        {
          key: 'captured-submission',
          model: candidateModel,
          id: 'captured-submission-id',
          revision: '1',
          label: 'Original candidate caption',
        },
      ],
    },
  ];
  generation.suggestions[0] = {
    ...generation.suggestions[0],
    handlerId,
    handlerVersion: version,
    disposition: 'needs_review',
    args: {
      submissionId: 'captured-submission-id',
      score: 0.5,
      feedback: 'Literal feedback',
    },
  };
  return { current, handler, candidate: generation.offered[0].candidates[0] };
}

function educationSnapshot(locale: 'en' | 'es', includeArgumentLabel = true) {
  const base = r27Snapshot(locale);
  return {
    ...base,
    messages: {
      ...base.messages,
      ...Object.fromEntries(
        educationCatalog.messages
          .filter(
            (message) =>
              message.locale === locale &&
              (includeArgumentLabel ||
                message.key !== 'education.fields.Grade.submissionId.label'),
          )
          .map(({ key, template }) => [key, template]),
      ),
    },
  };
}

describe('Education stock review submission caption', () => {
  it('names the required stock combobox and submits the exact selected ID across locales', async () => {
    const { current, handler, candidate } = educationReviewView();
    const offeredSchema = structuredClone(handler.argsSchema);
    const picked = {
      ...candidate,
      id: 'selected-submission-id',
      key: 'searched-submission',
    };
    const callbacks = host(() => current, {
      candidates: vi.fn(async () => ({ items: [picked], truncated: false })),
    });
    const store = createI18nContext(educationSnapshot('es'));
    render(ReviewLocaleHarness, { store, host: callbacks });
    const field = await screen.findByRole('combobox', {
      name: 'ID de la entrega *',
    });
    for (const [locale, caption] of [
      ['en', 'Submission ID *'],
      ['es', 'ID de la entrega *'],
      ['en', 'Submission ID *'],
      ['es', 'ID de la entrega *'],
    ] as const) {
      store.snapshot = educationSnapshot(locale);
      await tick();
      expect(screen.getByRole('combobox', { name: caption })).toBe(field);
      expect(screen.getByText(caption).tagName).toBe('LABEL');
    }
    const candidateKey = handler.candidateLabelKey;
    if (!candidateKey) throw new Error('Missing stock candidate metadata');
    expect(field).toHaveProperty('value', store.t(candidateKey));
    await fireEvent.input(field, { target: { value: 'Selected' } });
    await fireEvent.click(
      await screen.findByRole('option', { name: store.t(candidateKey) }),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Preparar revisión' }),
    );
    expect(callbacks.preview).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        attemptId: 'generation-attempt',
        index: 0,
        args: {
          submissionId: 'selected-submission-id',
          score: 0.5,
          feedback: 'Literal feedback',
        },
      }),
    );
    expect(handler.argsSchema).toEqual(offeredSchema);
    expect(candidate).toMatchObject({
      id: 'captured-submission-id',
      label: 'Original candidate caption',
    });
  });

  it.each([
    {
      name: 'an explicit custom title',
      inputs: { title: 'Submitted work reference' },
      caption: 'Submitted work reference *',
    },
    {
      name: 'a title identical to the English default',
      inputs: { title: 'Submission ID' },
      caption: 'Submission ID *',
    },
    {
      name: 'a deliberately supplied blank title',
      inputs: { title: ' ' },
      caption: 'submissionId *',
    },
    {
      name: 'a lookalike handler ID',
      inputs: {
        handlerId: '@happyvertical/smrt-education:review-submission-copy',
      },
      caption: 'submissionId *',
    },
    {
      name: 'a different handler version',
      inputs: { version: '2' },
      caption: 'submissionId *',
    },
    {
      name: 'an absent reviewer catalog entry',
      inputs: { reviewer: 'absent' },
      caption: 'submissionId *',
    },
    {
      name: 'a mismatched reviewer version',
      inputs: { reviewer: 'different-version' },
      caption: 'submissionId *',
    },
    {
      name: 'a reviewer entry without owning keys',
      inputs: { reviewer: 'unkeyed' },
      caption: 'submissionId *',
    },
    {
      name: 'a different operation',
      inputs: { actionName: 'update' },
      caption: 'submissionId *',
    },
    {
      name: 'a different candidate model',
      inputs: { candidateModel: '@happyvertical/smrt-education:Lesson' },
      caption: 'submissionId *',
    },
    {
      name: 'a missing locale message',
      inputs: {},
      caption: 'submissionId *',
      missingMessage: true,
    },
  ] as const)('preserves the existing field caption for $name', async ({
    inputs,
    caption,
    ...flags
  }) => {
    const { current } = educationReviewView(inputs);
    const store = createI18nContext(
      educationSnapshot('es', !('missingMessage' in flags)),
    );
    render(ReviewLocaleHarness, { store, host: host(() => current) });
    expect(await screen.findByRole('combobox', { name: caption })).toBeTruthy();
    expect(screen.getByText(caption).tagName).toBe('LABEL');
  });
});
