// @vitest-environment jsdom
import {
  expectNoA11yViolations,
  render,
  screen,
  userEvent,
} from '@happyvertical/smrt-vitest/svelte';
import { describe, expect, it, vi } from 'vitest';
import { ProjectQuestionsClientError } from '../client.js';
import ProjectQuestionCard from '../ProjectQuestionCard.svelte';
import ProjectQuestionList from '../ProjectQuestionList.svelte';
import ProjectQuestionReviewModal from '../ProjectQuestionReviewModal.svelte';
import ProjectQuestionStepper from '../ProjectQuestionStepper.svelte';
import ProjectWaitingList from '../ProjectWaitingList.svelte';
import type {
  ProjectQuestionRecord,
  ProjectQuestionsClient,
  ProjectQuestionsHost,
} from '../types.js';

function question(
  id: string,
  over: Partial<ProjectQuestionRecord> = {},
): ProjectQuestionRecord {
  return {
    id,
    target: { type: '@acme/app:Asset', id: 'asset-1' },
    prompt: `Prompt ${id}`,
    status: 'open',
    revision: 1,
    options: [
      { id: 'recommended', label: `Do ${id}`, recommended: true },
      { id: 'other', label: 'Other' },
    ],
    selectedOptionId: '',
    answer: '',
    answerMedia: null,
    owner: null,
    askedBy: { type: 'agent', id: 'agent-1' },
    visibility: 'internal',
    contextReferences: [],
    askedAt: '2026-01-02T03:04:05.000Z',
    answeredAt: null,
    waiting: {
      urgency: 'urgent',
      brief: `Brief ${id}`,
      link: '',
      recommendation: `Recommend ${id}`,
      spend: null,
    },
    effect: null,
    ...over,
  };
}

const answeredCopy = (record: ProjectQuestionRecord) => ({
  ...record,
  status: 'answered' as const,
  revision: record.revision + 1,
  answer: 'Done',
});

function fakeClient(items: ProjectQuestionRecord[]) {
  const one = (id: string) => items.find((item) => item.id === id)!;
  return {
    ask: vi.fn(),
    count: vi.fn(),
    get: vi.fn(async ({ questionId }) => ({ question: one(questionId) })),
    list: vi.fn(async () => ({ items, total: items.length })),
    answer: vi.fn(async ({ questionId }) => ({
      question: answeredCopy(one(questionId)),
      replay: false,
    })),
    retryEffect: vi.fn(async ({ questionId }) => ({
      question: { ...answeredCopy(one(questionId)), effect: null },
    })),
    dismiss: vi.fn(async ({ questionId }) => ({
      question: {
        ...one(questionId),
        status: 'dismissed' as const,
        revision: 2,
      },
    })),
    reopen: vi.fn(async ({ questionId }) => ({
      question: { ...one(questionId), status: 'open' as const, revision: 3 },
    })),
    assign: vi.fn(async ({ questionId, owner }) => ({
      question: { ...one(questionId), owner, revision: 2 },
    })),
    history: vi.fn(async () => ({
      entries: [
        {
          action: 'created',
          actor: { type: 'agent' as const, id: 'agent-1' },
          fromStatus: '',
          toStatus: 'open',
          revision: 1,
          note: '<script>note</script>',
          value: '',
          selectedOptionId: '',
          media: null,
          fromOwner: null,
          toOwner: null,
          at: '2026-01-02T03:04:05.000Z',
        },
      ],
    })),
  } satisfies Record<keyof ProjectQuestionsClient, unknown>;
}

const hostOf = (
  client: ReturnType<typeof fakeClient>,
  extra: Partial<ProjectQuestionsHost> = {},
): ProjectQuestionsHost => ({
  client: client as unknown as ProjectQuestionsClient,
  ...extra,
});

const button = (name: string | RegExp) => screen.getByRole('button', { name });

describe('ProjectWaitingList', () => {
  it('keeps the server order and accepts a recommendation in one click', async () => {
    const items = [
      question('b', {
        waiting: {
          urgency: 'urgent',
          brief: 'Brief b',
          link: '',
          recommendation: 'Recommend b',
          spend: {
            amountMinor: 1250,
            currency: 'CAD',
            recurring: true,
            unblocks: 'rendering',
          },
        },
      }),
      question('a'),
    ];
    const client = fakeClient(items);
    const onchange = vi.fn();
    const { container } = render(ProjectWaitingList, {
      props: { host: hostOf(client, { onchange }) },
    });
    await screen.findByText('Prompt b');
    expect(
      [...container.querySelectorAll('li[data-question-id]')].map((node) =>
        node.getAttribute('data-question-id'),
      ),
    ).toEqual(['b', 'a']);
    expect(client.list).toHaveBeenCalledWith({
      status: 'pending',
      waitingOnly: true,
      limit: 25,
      offset: 0,
    });
    expect(container.textContent).toContain('12.50');
    await expectNoA11yViolations(container);

    await userEvent.click(button('Accept: Do b'));
    expect(client.answer).toHaveBeenCalledWith({
      questionId: 'b',
      expectedRevision: 1,
      selectedOptionId: 'recommended',
      requestKey: expect.any(String),
    });
    expect(onchange).toHaveBeenCalledWith(expect.anything(), 'answer');
    await vi.waitFor(() => expect(screen.queryByText('Prompt b')).toBeNull());
  });

  it('keeps an item whose follow-up failed and offers to run it again', async () => {
    const client = fakeClient([question('a')]);
    client.answer.mockResolvedValueOnce({
      question: {
        ...answeredCopy(question('a')),
        effect: {
          id: 'e',
          status: 'failed',
          running: false,
          attempts: 1,
          selectedOptionId: 'recommended',
          lastError: 'secret detail',
          completedAt: null,
        },
      },
      replay: false,
    } as never);
    const { container } = render(ProjectWaitingList, {
      props: { host: hostOf(client) },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Accept: Do a' }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Run follow-up again' }),
    );
    expect(client.retryEffect).toHaveBeenCalledWith({ questionId: 'a' });
    expect(container.textContent).not.toContain('secret detail');
  });

  it('reloads after a conflict and reports a refusal', async () => {
    const client = fakeClient([question('a')]);
    client.answer.mockRejectedValueOnce(
      new ProjectQuestionsClientError('conflict', 'stale', 409),
    );
    render(ProjectWaitingList, { props: { host: hostOf(client) } });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Accept: Do a' }),
    );
    await screen.findByText(/This question changed/);
    expect(client.list).toHaveBeenCalledTimes(2);
  });

  it('shows an empty state, and says when no host is set', async () => {
    render(ProjectWaitingList, { props: { host: hostOf(fakeClient([])) } });
    await screen.findByText('Nothing is waiting on you');
    render(ProjectWaitingList);
    await screen.findByText('Questions are not set up for this application.');
  });
});

describe('ProjectQuestionList', () => {
  it('skips nothing when loading more after a card was answered', async () => {
    const client = fakeClient([question('a')]);
    client.list.mockResolvedValueOnce({ items: [question('a')], total: 3 });
    client.list.mockResolvedValueOnce({ items: [question('b')], total: 2 });
    render(ProjectQuestionList, {
      props: { host: hostOf(client), pageSize: 1 },
    });
    await screen.findByText('Prompt a');
    await userEvent.click(screen.getByLabelText(/Do a/));
    await userEvent.click(button('Save answer'));
    await userEvent.click(button('Load more'));
    expect(client.list).toHaveBeenLastCalledWith({
      status: 'pending',
      limit: 1,
      offset: 0,
    });
    await screen.findByText('Prompt b');
  });
});

describe.each([
  ProjectQuestionList,
  ProjectWaitingList,
])('Question paging', (List) => {
  it('accounts for reassigning a card out of the owner filter', async () => {
    const currentOwner = { type: 'user' as const, id: 'u1' };
    const first = question('a', { owner: currentOwner });
    const second = question('b', { owner: currentOwner });
    const third = question('c', { owner: currentOwner });
    const client = fakeClient([first, second]);
    client.list.mockResolvedValueOnce({ items: [first, second], total: 3 });
    client.list.mockResolvedValueOnce({ items: [third], total: 2 });
    render(List, {
      props: {
        host: hostOf(client, {
          owners: [{ type: 'user', id: 'u2', label: 'Sam' }],
        }),
        owner: currentOwner,
        pageSize: 2,
      },
    });
    await screen.findByText('Prompt a');
    if (List === ProjectWaitingList) {
      await userEvent.click(
        screen.getAllByRole('button', { name: 'Show details' })[0],
      );
    }
    await userEvent.selectOptions(
      screen.getAllByLabelText('Assign to')[0],
      'user:u2',
    );
    await userEvent.click(screen.getAllByRole('button', { name: 'Assign' })[0]);
    await userEvent.click(button('Load more'));
    expect(client.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: 1 }),
    );
    await screen.findByText('Prompt c');
  });

  it.each([
    'answer first',
    'page first',
  ] as const)('retries an in-flight next page when %s resolves', async (order) => {
    const first = question('a');
    const second = question('b');
    const third = question('c');
    const fourth = question('d');
    const client = fakeClient([first, second]);
    const stale = Promise.withResolvers<{
      items: ProjectQuestionRecord[];
      total: number;
    }>();
    const answer = Promise.withResolvers<{
      question: ReturnType<typeof answeredCopy>;
      replay: boolean;
    }>();
    if (order === 'page first')
      client.answer.mockReturnValueOnce(answer.promise);
    client.list.mockResolvedValueOnce({ items: [first, second], total: 4 });
    client.list.mockReturnValueOnce(stale.promise);
    client.list.mockResolvedValueOnce({ items: [third], total: 3 });
    render(List, { props: { host: hostOf(client), pageSize: 2 } });
    await screen.findByText('Prompt a');
    await userEvent.click(button('Load more'));
    expect(client.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: 2 }),
    );
    if (List === ProjectQuestionList) {
      await userEvent.click(screen.getByLabelText(/Do a/));
      await userEvent.click(
        screen.getAllByRole('button', { name: 'Save answer' })[0],
      );
    } else {
      await userEvent.click(button('Accept: Do a'));
    }
    stale.resolve({ items: [fourth], total: 3 });
    if (order === 'page first') {
      await stale.promise;
      expect(screen.queryByText('Prompt d')).toBeNull();
      answer.resolve({ question: answeredCopy(first), replay: false });
    }
    await screen.findByText('Prompt c');
    expect(client.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: 1 }),
    );
    expect(screen.queryByText('Prompt d')).toBeNull();
  });
});

describe('ProjectQuestionCard', () => {
  it('maps each control to one client operation', async () => {
    const record = question('a', { waiting: null });
    const client = fakeClient([record]);
    const host = hostOf(client, {
      owners: [{ type: 'user', id: 'u1', label: 'Sam' }],
    });
    const { container } = render(ProjectQuestionCard, {
      props: { question: record, host },
    });

    await userEvent.selectOptions(
      screen.getByLabelText('Assign to'),
      'user:u1',
    );
    await userEvent.click(button('Assign'));
    expect(client.assign).toHaveBeenCalledWith({
      questionId: 'a',
      expectedRevision: 1,
      owner: { type: 'user', id: 'u1' },
    });

    await userEvent.click(screen.getByText('History'));
    await screen.findByText('<script>note</script>');
    expect(client.history).toHaveBeenCalledWith({ questionId: 'a' });

    await userEvent.click(screen.getByText('Dismiss without answering'));
    expect(button('Dismiss')).toBeDisabled();
    await userEvent.type(
      screen.getByLabelText(/Reason for dismissing/),
      'obsolete',
    );
    await userEvent.click(button('Dismiss'));
    expect(client.dismiss).toHaveBeenCalledWith({
      questionId: 'a',
      expectedRevision: 2,
      note: 'obsolete',
    });

    await userEvent.click(
      await screen.findByRole('button', { name: 'Reopen' }),
    );
    expect(client.reopen).toHaveBeenCalledWith({
      questionId: 'a',
      expectedRevision: 2,
    });
    await expectNoA11yViolations(container);
  });

  it('requires words for Other and sends them', async () => {
    const client = fakeClient([question('a')]);
    render(ProjectQuestionCard, {
      props: { question: question('a'), host: hostOf(client) },
    });
    await userEvent.click(screen.getByLabelText('Other'));
    expect(button('Save answer')).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/^Answer/), 'My own way');
    await userEvent.click(button('Save answer'));
    expect(client.answer).toHaveBeenCalledWith({
      questionId: 'a',
      expectedRevision: 1,
      selectedOptionId: 'other',
      answer: 'My own way',
      requestKey: expect.any(String),
    });
  });

  it('renders hostile text inertly and never links hostile URLs', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const { container } = render(ProjectQuestionCard, {
      props: {
        question: question('a', {
          prompt: hostile,
          contextReferences: [
            { kind: 'url', ref: 'javascript:alert(1)', label: 'bad ref' },
          ],
          waiting: {
            urgency: 'low',
            brief: hostile,
            link: 'javascript:alert(1)',
            recommendation: hostile,
            spend: null,
          },
        }),
        host: hostOf(fakeClient([]), {
          describeTarget: () => ({ label: hostile, href: '//evil.test' }),
        }),
      },
    });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toContain(hostile);
  });

  it('loads media only from what the host resolver returns', async () => {
    const record = question('a', {
      options: [
        {
          id: 'one',
          label: 'One',
          media: { assetId: 'good', kind: 'image', mimeType: 'image/png' },
        },
        {
          id: 'two',
          label: 'Two',
          media: { assetId: 'evil', kind: 'image', mimeType: 'image/png' },
        },
      ],
    });
    const resolveMediaUrl = vi.fn(async (media: { assetId: string }) =>
      media.assetId === 'good' ? '/assets/good' : 'javascript:alert(1)',
    );
    const { container } = render(ProjectQuestionCard, {
      props: {
        question: record,
        host: hostOf(fakeClient([]), { resolveMediaUrl }),
      },
    });
    await vi.waitFor(() =>
      expect(container.querySelectorAll('[data-media-fallback]')).toHaveLength(
        1,
      ),
    );
    expect(
      [...container.querySelectorAll('img')].map((img) =>
        img.getAttribute('src'),
      ),
    ).toEqual(['/assets/good']);
    expect(container.innerHTML).not.toContain('javascript:');
  });

  it('requests no media without a resolver, and hides refused actions', async () => {
    const { container } = render(ProjectQuestionCard, {
      props: {
        question: question('a', {
          answerMedia: {
            assetId: 'x',
            kind: 'model',
            mimeType: 'model/gltf-binary',
          },
          status: 'answered',
        }),
        host: hostOf(fakeClient([]), { can: () => false }),
      },
    });
    await screen.findByText('Preview unavailable');
    expect(container.querySelector('canvas, img')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull();
    expect(screen.queryByText('History')).toBeNull();
  });
});

describe('one-at-a-time screens', () => {
  it('reviews, skips and returns to skipped questions', async () => {
    const client = fakeClient([question('a'), question('b')]);
    render(ProjectQuestionReviewModal, {
      props: { open: true, host: hostOf(client) },
    });
    await screen.findByText('Prompt a');
    expect(client.list).toHaveBeenCalledWith({ status: 'pending' });
    await userEvent.keyboard('s');
    await screen.findByText('Prompt b');
    await userEvent.click(button('Accept: Do b'));
    await screen.findByText('End of pass');
    await userEvent.click(button('Review skipped questions'));
    await screen.findByText('Prompt a');
  });

  it('steps through open questions on the home widget', async () => {
    const client = fakeClient([question('a'), question('b')]);
    render(ProjectQuestionStepper, {
      props: { host: hostOf(client), listHref: '/questions' },
    });
    await screen.findByText('Prompt a');
    expect(client.list).toHaveBeenCalledWith({ status: 'open', limit: 20 });
    await userEvent.click(button('Skip'));
    await screen.findByText('Prompt b');
    await userEvent.click(button('Previous'));
    await screen.findByText('Prompt a');
    await userEvent.click(button('Accept: Do a'));
    await screen.findByText('Prompt b');
    expect(screen.getByText('1 of 1')).toBeTruthy();
  });
});
