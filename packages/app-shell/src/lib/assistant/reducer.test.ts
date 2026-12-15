import { describe, expect, it } from 'vitest';
import { result } from '../../test/report-fixtures.ts';
import type { TurnEvent } from './events.ts';
import {
  type Action,
  announcement,
  collapseFailures,
  type DockState,
  foldsReply,
  groupTurns,
  type Item,
  initialState,
  newestReplyId,
  reduce,
  stepLabel,
  stopNote,
  toolLabel,
  workingStep,
} from './reducer.ts';

const run = (actions: Action[], from: DockState = initialState) =>
  actions.reduce(reduce, from);
const ev = (event: TurnEvent): Action => ({ type: 'event', event });

describe('dock reducer', () => {
  it('streams a reply into one item and closes it on done', () => {
    const s = run([
      { type: 'send', text: 'hi' },
      ev({ type: 'thread', threadId: 't1' }),
      ev({ type: 'text', delta: 'Hel' }),
      ev({ type: 'text', delta: 'lo' }),
    ]);
    expect(s.running).toBe(true);
    expect(s.threadId).toBe('t1');
    expect(s.items.map((i) => i.kind)).toEqual(['user', 'assistant']);
    expect(s.items[1]).toMatchObject({ text: 'Hello', streaming: true });
    const done = reduce(s, ev({ type: 'done', stop: 'complete' }));
    expect(done.running).toBe(false);
    expect(done.items[1]).toMatchObject({ streaming: false });
  });

  it('shows tool chips that settle with the result', () => {
    const s = run([
      { type: 'send', text: 'add' },
      ev({ type: 'text', delta: 'Adding.' }),
      ev({ type: 'tool_call', id: 'c1', name: 'chore_create', args: '{}' }),
      ev({
        type: 'tool_result',
        id: 'c1',
        name: 'chore_create',
        ok: true,
        summary: 'created',
      }),
      ev({ type: 'text', delta: 'Done.' }),
    ]);
    expect(s.items.map((i) => i.kind)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
    ]);
    expect(s.items[1]).toMatchObject({ streaming: false });
    expect(s.items[2]).toMatchObject({ state: 'ok', summary: 'created' });
  });

  it('adds an approval card, tracks busy, and settles on the decision event', () => {
    let s = run([
      { type: 'send', text: 'remove' },
      ev({ type: 'tool_call', id: 'c1', name: 'chore_delete', args: '{}' }),
      ev({
        type: 'approval_required',
        id: 'c1',
        name: 'chore_delete',
        approvalId: 'ap1',
        summary: 'Delete Chore x',
        preview: { a: 1 },
      }),
    ]);
    const card = () => s.items.find((i) => i.kind === 'approval');
    expect(card()).toMatchObject({
      state: 'pending',
      busy: false,
      detached: false,
    });
    s = reduce(s, { type: 'approval_busy', approvalId: 'ap1', busy: true });
    expect(card()).toMatchObject({ busy: true });
    s = reduce(s, {
      type: 'approval_result',
      approvalId: 'ap1',
      state: null,
      message: 'already decided',
    });
    expect(card()).toMatchObject({
      busy: false,
      state: 'pending',
      message: 'already decided',
    });
    s = reduce(
      s,
      ev({
        type: 'approval_decided',
        id: 'c1',
        approvalId: 'ap1',
        status: 'approved',
      }),
    );
    expect(card()).toMatchObject({ state: 'approved', busy: false });
    // idempotent: the click's own answer and the stream event agree
    s = reduce(s, {
      type: 'approval_result',
      approvalId: 'ap1',
      state: 'approved',
      message: '',
    });
    expect(card()).toMatchObject({ state: 'approved' });
  });

  it('adds waiting approvals from earlier turns once, as detached cards', () => {
    const a = { id: 'ap9', summary: 'Remove field', preview: null };
    let s = reduce(initialState, { type: 'pending_approvals', approvals: [a] });
    s = reduce(s, { type: 'pending_approvals', approvals: [a] });
    expect(s.items.filter((i) => i.kind === 'approval')).toHaveLength(1);
    expect(s.items[0]).toMatchObject({ detached: true, state: 'pending' });
  });

  it('keeps the fix an error offers ("Sign in again") on its note', () => {
    const s = run([
      { type: 'send', text: 'x' },
      ev({
        type: 'error',
        code: 'chatgpt_session_revoked',
        message: 'Your ChatGPT sign-in is no longer valid.',
        action: { label: 'Sign in again', href: '/settings/assistant#chatgpt' },
      }),
    ]);
    expect(s.items.at(-1)).toMatchObject({
      kind: 'note',
      tone: 'error',
      action: { label: 'Sign in again', href: '/settings/assistant#chatgpt' },
    });
  });

  it('turns stream errors into notes and loads stored threads', () => {
    let s = run([
      { type: 'send', text: 'x' },
      ev({ type: 'error', code: 'model_error', message: 'Try again.' }),
    ]);
    expect(s.items.at(-1)).toMatchObject({
      kind: 'note',
      tone: 'error',
      text: 'Try again.',
    });
    s = reduce(s, {
      type: 'loaded',
      threadId: 't9',
      messages: [
        { id: '1', seq: 1, role: 'user', content: 'hi' },
        {
          id: '2',
          seq: 2,
          role: 'tool',
          content: '',
          tool: { id: 'c', name: 'app_describe', ok: false, summary: 'no' },
        },
        { id: '3', seq: 3, role: 'assistant', content: 'hello' },
      ],
    });
    expect(s.threadId).toBe('t9');
    expect(s.items.map((i) => i.kind)).toEqual(['user', 'tool', 'assistant']);
    expect(s.items[1]).toMatchObject({ state: 'error' });
  });

  it('tracks availability and drops the optimistic message on unavailable', () => {
    let s = reduce(initialState, {
      type: 'status',
      status: {
        configured: false,
        code: 'assistant_not_configured',
        message: 'Needs a key',
      },
    });
    expect(s).toMatchObject({
      availability: 'unavailable',
      unavailableMessage: 'Needs a key',
    });
    s = reduce(initialState, { type: 'send', text: 'hi' });
    s = reduce(s, { type: 'unavailable', message: 'no key' });
    expect(s.items).toEqual([]);
    expect(s.running).toBe(false);
    s = reduce(s, { type: 'status', status: { configured: true } });
    expect(s.availability).toBe('ready');
  });

  it('carries the engine caption and the link that fixes an unavailable assistant', () => {
    let s = reduce(initialState, {
      type: 'status',
      status: {
        configured: false,
        engine: 'claude-code',
        engineLabel: 'Claude Code',
        code: 'agent_cli_signed_out',
        message: 'Claude Code is not signed in.',
        action: { label: 'Set up the assistant', href: '/welcome' },
      },
    });
    expect(s).toMatchObject({
      availability: 'unavailable',
      // An engine that cannot answer is not "in use".
      engineLabel: '',
      unavailableAction: { href: '/welcome' },
    });
    s = reduce(s, { type: 'reset' });
    expect(s.unavailableAction).toMatchObject({ href: '/welcome' });
    s = reduce(s, {
      type: 'status',
      status: { configured: true, engineLabel: 'Claude Code' },
    });
    expect(s).toMatchObject({ availability: 'ready', unavailableAction: null });
    expect(s.engineLabel).toBe('Claude Code');
  });

  it('labels tools and stops plainly', () => {
    expect(toolLabel('app_addfield')).toBe('Addfield');
    expect(toolLabel('chore_create')).toBe('Chore create');
    expect(stopNote('complete')).toBe('');
    expect(stopNote('waiting')).toContain('Nothing has changed');
    expect(stopNote('max_steps')).toContain('stopped');
  });
});

describe('announcement', () => {
  it('never repeats the reply text', () => {
    let state = reduce(initialState, { type: 'send', text: 'hi' });
    expect(announcement(state)).toBe('The assistant is working.');
    state = reduce(state, {
      type: 'event',
      event: { type: 'text', delta: 'I added two example chores.' },
    });
    state = reduce(state, { type: 'ended' });
    expect(announcement(state)).toBe('The assistant replied.');
    expect(announcement(state)).not.toContain('chores');
    expect(announcement(initialState)).toBe('');
  });
});

describe('tool copy metadata', () => {
  it('preserves the copy on streamed and reopened tool results', () => {
    const state = run([
      ev({ type: 'tool_call', id: 'one', name: 'app_removefield', args: '{}' }),
      ev({
        type: 'tool_result',
        id: 'one',
        name: 'app_removefield',
        ok: true,
        summary: 'Removed field',
        copy: 'draft',
      }),
    ]);
    expect(state.items[0]).toMatchObject({ kind: 'tool', copy: 'draft' });
    const reopened = reduce(initialState, {
      type: 'loaded',
      threadId: 'thread',
      messages: [
        {
          id: 'one',
          seq: 1,
          role: 'tool',
          content: '',
          tool: {
            id: 'one',
            name: 'chore_create',
            ok: true,
            summary: 'Created',
            copy: 'live',
          },
        },
      ],
    });
    expect(reopened.items[0]).toMatchObject({ kind: 'tool', copy: 'live' });
  });

  it('uses plain words for tool labels', () => {
    for (const n of ['app_describe', 'app_runreport', 'app_history'])
      expect(toolLabel(n)).not.toMatch(/^(Describe|Run report|History)$/);
    expect(toolLabel('app_describe')).toBe('Looking at your app');
  });

  it('shows a working step from send until done', () => {
    let s = reduce(initialState, { type: 'send', text: 'hi' });
    expect(workingStep(s)).toBe('Thinking');
    s = reduce(
      s,
      ev({ type: 'tool_call', id: '1', name: 'app_describe', args: '{}' }),
    );
    expect(workingStep(s)).toBe('Looking at your app');
    s = reduce(s, ev({ type: 'text', delta: 'ok' }));
    expect(workingStep(s)).toBe('Writing a reply');
    s = reduce(s, ev({ type: 'done', stop: 'complete' }));
    expect(workingStep(s)).toBe('');
  });

  it('collapses consecutive failed retries into one card', () => {
    const fail = (id: string): Action[] => [
      ev({ type: 'tool_call', id, name: 'app_runreport', args: '{}' }),
      ev({
        type: 'tool_result',
        id,
        name: 'app_runreport',
        ok: false,
        summary: 'x',
      }),
    ];
    const s = run([
      { type: 'send', text: 'go' },
      ...fail('1'),
      ...fail('2'),
      ...fail('3'),
    ]);
    const view = collapseFailures(s.items);
    expect(view.map((i) => i.kind)).toEqual(['user', 'tool']);
    expect(view[1]).toMatchObject({ state: 'error', failures: 3 });
    const mixed = collapseFailures([
      ...s.items,
      { kind: 'tool', id: 'z', name: 'a', state: 'ok', summary: '' },
    ]);
    expect(mixed).toHaveLength(3);
  });

  it('keeps the plain reason on failed cards and drops unsafe text', () => {
    const fail = (id: string, summary: string): Action[] => [
      ev({ type: 'tool_call', id, name: 'app_runreport', args: '{}' }),
      ev({
        type: 'tool_result',
        id,
        name: 'app_runreport',
        ok: false,
        summary,
      }),
    ];
    const plain = 'Give each report result a different name.';
    const s = run([
      { type: 'send', text: 'go' },
      ...fail('1', 'SELECT a FROM /tmp/x'),
      ...fail('2', plain),
    ]);
    expect(s.items.filter((i) => i.kind === 'tool')).toMatchObject([
      { summary: 'Could not complete this action' },
      { summary: plain },
    ]);
    expect(collapseFailures(s.items).at(-1)).toMatchObject({
      summary: plain,
      failures: 2,
    });
  });
});

describe('the changes block', () => {
  it('a turn that made changes ends in one block item, after the reply text', () => {
    const s = run([
      { type: 'send', text: 'add a field' },
      ev({ type: 'text', delta: 'Done.' }),
      ev({ type: 'changes_block' }),
      ev({ type: 'done', stop: 'complete' }),
    ]);
    expect(s.items.map((i) => i.kind)).toEqual([
      'user',
      'assistant',
      'changes',
    ]);
    expect(s.items[1]).toMatchObject({ streaming: false });
  });

  it('a reopened thread brings the block back from the stored marker', () => {
    const s = run([
      {
        type: 'loaded',
        threadId: 't',
        messages: [
          { id: '1', seq: 1, role: 'user', content: 'x' },
          { id: '2', seq: 2, role: 'assistant', content: '', block: 'changes' },
        ],
      },
    ]);
    expect(s.items.map((i) => i.kind)).toEqual(['user', 'changes']);
  });
});

describe('folding long replies (#5395)', () => {
  const long = Array.from({ length: 9 }, (_, i) => `Line ${i}`).join('\n');
  it('folds only a reply taller than about seven lines', () => {
    expect(foldsReply('Short answer.')).toBe(false);
    expect(foldsReply(long)).toBe(true);
    expect(foldsReply('word '.repeat(120))).toBe(true);
  });
  it('names the newest assistant reply, which never folds', () => {
    const items: Item[] = [
      { kind: 'assistant', id: 'a', text: long, streaming: false },
      { kind: 'user', id: 'u', text: 'and?' },
      { kind: 'assistant', id: 'b', text: long, streaming: false },
      { kind: 'note', id: 'n', tone: 'info', text: 'Stopped.' },
    ];
    expect(newestReplyId(items)).toBe('b');
    expect(newestReplyId([])).toBeUndefined();
  });
});

describe('quiet steps per turn (#5395)', () => {
  const tool = (
    id: string,
    name: string,
    ok: boolean,
    summary: string,
  ): Action[] => [
    ev({ type: 'tool_call', id, name, args: '{}' }),
    ev({ type: 'tool_result', id, name, ok, summary }),
  ];
  it("folds a turn's tools into one steps view before the reply, with at most two phrases", () => {
    const s = run([
      { type: 'send', text: 'hi' },
      ...tool('1', 'app_describe', true, 'Checked the app structure'),
      ...tool('2', 'app_a', true, 'Looked up 40 orders'),
      ...tool('3', 'app_b', true, 'Made a report'),
      ev({ type: 'text', delta: 'Done.' }),
      ev({ type: 'done', stop: 'complete' }),
    ]);
    const view = groupTurns(s);
    expect(view.map((i) => i.kind)).toEqual(['user', 'steps', 'assistant']);
    expect(view[1]).toMatchObject({
      line: 'Checked the app structure · Looked up 40 orders and 1 more',
      failed: false,
      live: false,
      retry: 'hi',
    });
  });
  it('a turn whose last step failed is red; while running the line is the step in progress', () => {
    const failed = run([
      { type: 'send', text: 'hi' },
      ...tool(
        '1',
        'app_runreport',
        false,
        'That took too long and was stopped.',
      ),
      ev({ type: 'done', stop: 'complete' }),
    ]);
    expect(groupTurns(failed)[1]).toMatchObject({
      failed: true,
      line: "Something didn't work",
    });
    const live = run([
      { type: 'send', text: 'hi' },
      ev({ type: 'tool_call', id: '1', name: 'app_describe', args: '{}' }),
    ]);
    expect(groupTurns(live)[1]).toMatchObject({
      live: true,
      failed: false,
      line: 'Looking at your app…',
    });
  });
  it("a report view carries the owner's request, so the table can show the columns asked for (#5608)", () => {
    const s = run([
      { type: 'send', text: 'Top customers, with their email' },
      ev({ type: 'tool_call', id: 'r', name: 'app_runreport', args: '{}' }),
      ev({
        type: 'tool_result',
        id: 'r',
        name: 'app_runreport',
        ok: true,
        summary: 'Ran Sales',
        report: { result, href: '/reports/sales' },
      }),
      ev({ type: 'text', delta: 'Here.' }),
      ev({ type: 'done', stop: 'complete' }),
    ]);
    expect(groupTurns(s).find((i) => i.kind === 'report')).toMatchObject({
      asked: 'Top customers, with their email',
    });
  });
  it('unknown tools show no internal name', () => {
    const s = run([
      { type: 'send', text: 'hi' },
      ev({ type: 'tool_call', id: '1', name: 'dog_list', args: '{}' }),
      ev({
        type: 'tool_result',
        id: '1',
        name: 'dog_list',
        ok: true,
        summary: '',
      }),
      ev({ type: 'text', delta: 'Here.' }),
    ]);
    expect(stepLabel('dog_list')).toBe('Working on it');
    const steps = groupTurns(s)[1];
    expect(JSON.stringify(steps)).not.toMatch(/dog_list|Dog list/);
  });
});

describe('one reply per turn (#5395)', () => {
  const tool = (
    id: string,
    name: string,
    summary = 'Completed this action',
  ): Action[] => [
    ev({ type: 'tool_call', id, name, args: '{}' }),
    ev({ type: 'tool_result', id, name, ok: true, summary }),
  ];
  const chunks = run([
    { type: 'send', text: 'add people' },
    ev({ type: 'text', delta: "I'll look at the app first." }),
    ...tool('1', 'app_describe', 'Checked the app structure'),
    ev({ type: 'text', delta: 'Enabling the people model.' }),
    ...tool('2', 'app_a', 'enable profiles'),
    ev({ type: 'text', delta: 'Profiles already have names.' }),
    ...tool('3', 'app_b', 'Made a report'),
    ev({ type: 'text', delta: 'All set: your people are in.' }),
    ev({ type: 'done', stop: 'complete' }),
  ]);

  it('renders one reply, the final text; earlier chunks join the steps list in order', () => {
    const view = groupTurns(chunks);
    expect(view.map((i) => i.kind)).toEqual(['user', 'steps', 'assistant']);
    expect(view[2]).toMatchObject({ text: 'All set: your people are in.' });
    const steps = view[1] as Extract<(typeof view)[number], { kind: 'steps' }>;
    expect(steps.rows.map((r) => [r.narration ?? false, r.label])).toEqual([
      [true, "I'll look at the app first."],
      [false, 'Checked the app structure'],
      [true, 'Enabling the people model.'],
      [false, 'Set up profiles'],
      [true, 'Profiles already have names.'],
      [false, 'Made a report'],
    ]);
    // Narration is not a step: the line counts tool phrases only, in sentence case.
    expect(steps.line).toBe(
      'Checked the app structure · set up profiles and 1 more',
    );
  });

  it('a stored thread of separate assistant messages folds the same way', () => {
    const reopened = reduce(initialState, {
      type: 'loaded',
      threadId: 't',
      messages: [
        { id: '1', seq: 1, role: 'user', content: 'go' },
        { id: '2', seq: 2, role: 'assistant', content: 'Looking.' },
        {
          id: '3',
          seq: 3,
          role: 'tool',
          content: '',
          tool: {
            id: '3',
            name: 'app_describe',
            ok: true,
            summary: 'Checked the app structure',
          },
        },
        { id: '4', seq: 4, role: 'assistant', content: 'Done.' },
      ],
    });
    expect(groupTurns(reopened).map((i) => i.kind)).toEqual([
      'user',
      'steps',
      'assistant',
    ]);
  });

  it('a turn without tools keeps every reply, and an earlier turn is untouched', () => {
    const s = run([
      { type: 'send', text: 'hi' },
      ev({ type: 'text', delta: 'One.' }),
      ev({ type: 'changes_block' }),
      ev({ type: 'text', delta: 'Two.' }),
    ]);
    expect(groupTurns(s).filter((i) => i.kind === 'assistant')).toHaveLength(2);
    const two = reduce(chunks, { type: 'send', text: 'again' });
    expect(groupTurns(two).filter((i) => i.kind === 'assistant')).toHaveLength(
      1,
    );
  });

  it('the fold applies to the one long final reply of an older turn', () => {
    expect(foldsReply('line\n'.repeat(9))).toBe(true);
  });
});

describe('plain-words record steps (#5395)', () => {
  const write = (id: string, name: string): Action[] => [
    ev({ type: 'tool_call', id, name, args: '{}' }),
    ev({
      type: 'tool_result',
      id,
      name,
      ok: true,
      summary: 'Completed this action',
    }),
  ];
  const s = run([
    { type: 'send', text: 'add data' },
    ...[1, 2, 3, 4].flatMap((n) => write(`c${n}`, 'customer_create')),
    ...Array.from({ length: 10 }, (_, n) =>
      write(`o${n}`, 'order_create'),
    ).flat(),
    ev({ type: 'text', delta: 'Done.' }),
    ev({ type: 'done', stop: 'complete' }),
  ]);

  it('groups repeats under the model label, with no per-row done', () => {
    const steps = groupTurns(s)[1] as Extract<
      ReturnType<typeof groupTurns>[number],
      { kind: 'steps' }
    >;
    expect(steps.rows.map((r) => r.label)).toEqual([
      'Added 4 customers',
      'Added 10 orders',
    ]);
    expect(steps.line).toBe('Added 4 customers · added 10 orders');
  });

  it('uses the app model label (Profile) and singular for one', () => {
    const one = run([
      { type: 'send', text: 'x' },
      ...write('p1', 'customer_create'),
      ...write('p2', 'customer_create'),
      ...write('p3', 'order_update'),
      ev({ type: 'text', delta: 'ok' }),
      ev({ type: 'done', stop: 'complete' }),
    ]);
    const steps = groupTurns(one, {
      models: {
        customer: { label: 'Profile', fields: {} },
        order: { label: 'Categories', fields: {} },
      },
    })[1] as Extract<ReturnType<typeof groupTurns>[number], { kind: 'steps' }>;
    expect(steps.line).toBe('Added 2 profiles · updated 1 category');
  });

  it('keeps failed record steps and sentence-cases other lines', () => {
    const bad = run([
      { type: 'send', text: 'x' },
      ev({ type: 'tool_call', id: 'f', name: 'customer_create', args: '{}' }),
      ev({
        type: 'tool_result',
        id: 'f',
        name: 'customer_create',
        ok: false,
        summary: 'A required value was missing.',
      }),
      ev({ type: 'done', stop: 'complete' }),
    ]);
    const steps = groupTurns(bad)[1] as Extract<
      ReturnType<typeof groupTurns>[number],
      { kind: 'steps' }
    >;
    expect(steps.failed).toBe(true);
    expect(steps.rows[0].label).toBe('A required value was missing.');
  });
});

describe('structural steps and plural labels (#5395)', () => {
  const def = {
    models: {
      order: {
        label: 'Orders',
        fields: { priority: { type: 'text' as const, label: 'Priority' } },
      },
    },
  };
  const step = (name: string, summary: string, id = '1'): Action[] => [
    ev({ type: 'tool_call', id, name, args: '{}' }),
    ev({ type: 'tool_result', id, name, ok: true, summary }),
  ];
  const lineOf = (actions: Action[], d = def) => {
    const s = run([
      { type: 'send', text: 'x' },
      ...actions,
      ev({ type: 'text', delta: 'ok' }),
      ev({ type: 'done', stop: 'complete' }),
    ]);
    return (groupTurns(s, d)[1] as { line: string; rows: { label: string }[] })
      .line;
  };

  it('a plural model label is never pluralised again', () => {
    const writes = Array.from({ length: 10 }, (_, n) =>
      step('order_create', 'Completed this action', `o${n}`),
    ).flat();
    expect(lineOf(writes)).toBe('Added 10 orders');
    expect(lineOf(step('order_create', 'Completed this action'))).toBe(
      'Added 1 order',
    );
  });

  it('a field add reads like the changes card, in plain words', () => {
    expect(lineOf(step('app_addfield', 'add order.priority'))).toBe(
      'Added a Priority field to orders',
    );
    expect(lineOf(step('app_addfield', 'add Order.priority'))).not.toMatch(
      /Order\.priority/,
    );
  });

  it('a recipe enable says what was set up, with no tool verb', () => {
    expect(
      lineOf([
        ...step('app_describe', 'Checked the app structure', 'a'),
        ...step('app_enable', 'enable profiles', 'b'),
        ...step('app_addfield', 'add order.priority', 'c'),
      ]),
    ).toBe('Checked the app structure · set up profiles and 1 more');
    expect(lineOf(step('app_enable', 'enable profiles'))).toBe(
      'Set up profiles',
    );
  });
});

it('settles matching calls out of order and ignores duplicated call and result frames', () => {
  const invoke = (id: string) =>
    ev({ type: 'tool_call', id, name: 'dog_list', args: '{}' });
  const result = (id: string, ok: boolean, summary: string) =>
    ev({ type: 'tool_result', id, name: 'dog_list', ok, summary });
  const state = run([
    { type: 'send', text: 'first' },
    invoke('one'),
    invoke('two'),
    invoke('one'),
    result('two', true, 'second'),
    result('one', false, 'first'),
    result('two', false, 'duplicate'),
    ev({ type: 'done', stop: 'complete' }),
    { type: 'send', text: 'second' },
    invoke('one'),
    result('one', true, 'retried'),
    ev({ type: 'done', stop: 'complete' }),
  ]);
  const tools = state.items.filter((item) => item.kind === 'tool');
  expect(tools.map(({ state }) => state)).toEqual(['error', 'ok', 'ok']);
  expect(new Set(tools.map(({ id }) => id)).size).toBe(3);
  expect(state.running).toBe(false);
});

it('puts the no-tool state before optional prose when reopening the thread', () => {
  const reopened = reduce(initialState, {
    type: 'loaded',
    threadId: 'fixture-thread',
    messages: [
      { id: '1', seq: 1, role: 'user', content: 'How do I create a record?' },
      {
        id: '2',
        seq: 2,
        role: 'assistant',
        content: 'Open the New form.',
        noAppTools: true,
      },
    ],
  });
  expect(reopened.items.map(({ kind }) => kind)).toEqual([
    'user',
    'note',
    'assistant',
  ]);
});
