// @vitest-environment jsdom
/** Agents propose answers and outcomes; the person applies and submits (#6679). */
import {
  render,
  screen,
  userEvent,
  within,
} from '@happyvertical/smrt-vitest/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProjectInterview from '../../ProjectInterview.svelte';
import ProjectQuestionsAndDecisions from '../../ProjectQuestionsAndDecisions.svelte';
import type {
  ProjectDecisionView,
  ProjectQuestionView,
} from '../../project-governance-types.js';
import {
  type ProjectGovernanceWebMcp,
  resolveProposalForms,
} from '../../proposal-forms.js';

interface Tool {
  name: string;
  description: string;
  inputSchema: { properties: Record<string, { enum?: string[] }> };
  execute: (args: Record<string, unknown>) => Promise<string>;
}

const question = (
  id: string,
  extra: Partial<ProjectQuestionView> = {},
): ProjectQuestionView => ({
  id,
  prompt: `Prompt of ${id}?`,
  status: 'open',
  revision: 1,
  canResolve: true,
  options: [
    { id: 'weekly', label: 'Every week' },
    { id: 'monthly', label: 'Every month' },
  ],
  ...extra,
});
const decision = (
  id: string,
  extra: Partial<ProjectDecisionView> = {},
): ProjectDecisionView => ({
  id,
  question: `Decision of ${id}?`,
  status: 'open',
  revision: 4,
  canResolve: true,
  options: [
    { id: 'ship', label: 'Ship it' },
    { id: 'wait', label: 'Wait a week' },
  ],
  ...extra,
});
const webmcp: ProjectGovernanceWebMcp = {
  answer: { name: 'answer_question', description: 'Propose an answer.' },
  decide: { name: 'decide', description: 'Propose an outcome.' },
};

const live = new Map<string, Tool>();
beforeEach(() => {
  live.clear();
  Object.assign(document, {
    modelContext: {
      async registerTool(tool: Tool, options?: { signal?: AbortSignal }) {
        live.set(tool.name, tool);
        options?.signal?.addEventListener('abort', () => {
          if (live.get(tool.name) === tool) live.delete(tool.name);
        });
      },
    },
  });
});
afterEach(() => {
  Reflect.deleteProperty(document, 'modelContext');
});

/** The registered tool, once every control it needs has joined. */
async function toolWith(name: string, ...controls: string[]): Promise<Tool> {
  await vi.waitFor(() =>
    expect(
      Object.keys(live.get(name)?.inputSchema.properties ?? {}).sort(),
    ).toEqual([...controls].sort()),
  );
  return live.get(name) as Tool;
}

/** A click jsdom marks as the person's own; a script cannot do this. */
async function clickAsPerson(target: HTMLElement): Promise<void> {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  const implementation = Object.getOwnPropertySymbols(event).find(
    (symbol) => symbol.description === 'impl',
  );
  if (!implementation) throw new Error('missing JSDOM event internals');
  window.addEventListener(
    'click',
    (dispatched) => {
      (dispatched as Event & Record<symbol, { isTrusted: boolean }>)[
        implementation
      ].isTrusted = true;
    },
    { capture: true, once: true },
  );
  target.dispatchEvent(event);
  await vi.waitFor(() => expect(target.isConnected).toBe(false));
}

const applyAll = (scope: HTMLElement) =>
  clickAsPerson(
    within(scope).getByRole('button', { name: 'Apply valid changes' }),
  );

const article = (id: string) => document.getElementById(id) as HTMLElement;
const checked = (scope: HTMLElement) =>
  within(scope)
    .getAllByRole<HTMLInputElement>('radio')
    .filter((radio) => radio.checked)
    .map((radio) => radio.value);

describe('ProjectQuestionsAndDecisions', () => {
  it('offers nothing to agents by default', async () => {
    const { container } = render(ProjectQuestionsAndDecisions, {
      questions: [question('q1')],
      decisions: [decision('d1')],
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(live.size).toBe(0);
    expect(container.querySelector('[data-smrt-form-scope]')).toBeNull();
    expect(container.querySelector('fieldset[data-smrt-control]')).toBeNull();
  });

  it('proposes to one question of several; the person applies and submits', async () => {
    const onanswer = vi.fn();
    render(ProjectQuestionsAndDecisions, {
      questions: [question('q1'), question('q2')],
      onanswer,
      webmcp,
    });
    await toolWith('answer_question_q1', 'selectedOptionId', 'answer');
    const tool = await toolWith(
      'answer_question_q2',
      'selectedOptionId',
      'answer',
    );
    // Choices by id; no record text reaches the schema or the description.
    expect(tool.inputSchema.properties.selectedOptionId.enum).toEqual([
      'weekly',
      'monthly',
      'other',
    ]);
    expect(JSON.stringify(tool)).not.toMatch(/Every week|Prompt of/);

    await tool.execute({ selectedOptionId: 'other', answer: 'On demand' });
    const second = article('question-q2');
    await within(second).findByRole('button', { name: 'Apply valid changes' });
    // Proposed only: nothing is selected, filled in or sent.
    expect(checked(second)).toEqual([]);
    expect(
      within(second).getByRole('textbox', { name: 'Other answer' }),
    ).toHaveValue('');
    expect(
      within(article('question-q1')).queryByRole('button', { name: /Apply/ }),
    ).toBeNull();

    await applyAll(second);
    expect(checked(second)).toEqual(['other']);
    expect(
      within(second).getByRole('textbox', { name: 'Other answer' }),
    ).toHaveValue('On demand');
    expect(
      within(second).getByRole('textbox', { name: 'Other answer' }),
    ).toBeRequired();
    expect(checked(article('question-q1'))).toEqual([]);
    expect(onanswer).not.toHaveBeenCalled();

    await userEvent.click(
      within(second).getByRole('button', { name: 'Save answer' }),
    );
    expect(onanswer).toHaveBeenCalledTimes(1);
    expect(onanswer).toHaveBeenCalledWith({
      id: 'q2',
      answer: 'On demand',
      selectedOptionId: 'other',
      expectedRevision: 1,
    });
  });

  it('proposes an outcome and a rationale', async () => {
    const ondecide = vi.fn();
    render(ProjectQuestionsAndDecisions, {
      decisions: [decision('d1')],
      ondecide,
      webmcp,
    });
    const tool = await toolWith('decide_d1', 'outcome', 'rationale');
    await tool.execute({ outcome: 'wait', rationale: 'Tests are red.' });
    const form = article('decision-d1');
    await within(form).findByRole('button', { name: 'Apply valid changes' });
    await applyAll(form);
    expect(ondecide).not.toHaveBeenCalled();
    await userEvent.click(
      within(form).getByRole('button', { name: 'Record decision' }),
    );
    expect(ondecide).toHaveBeenCalledWith({
      id: 'd1',
      outcome: 'wait',
      rationale: 'Tests are red.',
      expectedRevision: 4,
    });
  });

  it('refuses a choice the page does not have', async () => {
    render(ProjectQuestionsAndDecisions, {
      questions: [question('q1')],
      webmcp,
    });
    const tool = await toolWith(
      'answer_question_q1',
      'selectedOptionId',
      'answer',
    );
    const result = JSON.parse(
      await tool.execute({ selectedOptionId: 'yearly' }),
    );
    expect(result).toMatchObject({ ok: false, staged: 0 });
    expect(screen.queryByRole('button', { name: /Apply/ })).toBeNull();
  });

  it('proposes a free-text answer and a free-text outcome', async () => {
    render(ProjectQuestionsAndDecisions, {
      questions: [question('q1', { options: undefined })],
      decisions: [decision('d1', { options: undefined })],
      webmcp,
    });
    await toolWith('answer_question_q1', 'answer');
    await toolWith('decide_d1', 'outcome', 'rationale');
  });

  it('leaves out a kind, or a record, the host did not offer', async () => {
    render(ProjectQuestionsAndDecisions, {
      questions: [
        question('q1'),
        question('q2'),
        question('q3', { canResolve: false }),
      ],
      decisions: [decision('d1')],
      webmcp: {
        answer: ({ id }: ProjectQuestionView) =>
          id === 'q1'
            ? undefined
            : { name: `reply_${id}`, description: 'Propose an answer.' },
      },
    });
    await toolWith('reply_q2', 'selectedOptionId', 'answer');
    expect([...live.keys()]).toEqual(['reply_q2']);
  });
});

describe('ProjectInterview', () => {
  it('proposes to the record on screen and lets the person submit it', async () => {
    const onanswer = vi.fn();
    render(ProjectInterview, {
      questions: [question('q1'), question('q2')],
      onanswer,
      webmcp,
    });
    const tool = await toolWith(
      'answer_question_q1',
      'selectedOptionId',
      'answer',
    );
    expect(live.size).toBe(1);
    await tool.execute({ selectedOptionId: 'monthly' });
    const apply = await screen.findByRole('button', { name: /^Apply/ });
    expect(checked(document.body)).toEqual([]);
    await clickAsPerson(apply);
    expect(checked(document.body)).toEqual(['monthly']);
    expect(onanswer).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Save and continue' }),
    );
    expect(onanswer).toHaveBeenCalledWith({
      id: 'q1',
      answer: 'Every month',
      selectedOptionId: 'monthly',
      expectedRevision: 1,
    });

    await userEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    await toolWith('answer_question_q2', 'selectedOptionId', 'answer');
    expect(live.has('answer_question_q1')).toBe(false);
  });

  it('proposes the outcome of a decision with choices', async () => {
    const ondecide = vi.fn();
    render(ProjectInterview, {
      decisions: [decision('d1')],
      ondecide,
      webmcp,
    });
    const tool = await toolWith('decide_d1', 'outcome', 'rationale');
    await tool.execute({ outcome: 'ship', rationale: 'Ready.' });
    await screen.findByRole('button', { name: 'Apply valid changes' });
    expect(checked(document.body)).toEqual([]);
    await applyAll(document.body);
    expect(checked(document.body)).toEqual(['ship']);
    expect(ondecide).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Save and continue' }),
    );
    expect(ondecide).toHaveBeenCalledWith({
      id: 'd1',
      outcome: 'ship',
      rationale: 'Ready.',
      expectedRevision: 4,
    });
  });
});

describe('resolveProposalForms', () => {
  it('names each record of a shared form, and skips closed ones', () => {
    const forms = resolveProposalForms(
      webmcp,
      [question('a b'), question('done', { status: 'answered' })],
      [decision('d1')],
    );
    expect([...forms.keys()]).toEqual(['question:a b', 'decision:d1']);
    expect(forms.get('question:a b')).toEqual({
      name: 'answer_question_a_20_b',
      formId: 'answer_question-a b',
      description:
        'Propose an answer. The person reviews, applies and submits it.',
      subject: { type: 'project_question', id: 'a b' },
    });
  });

  it('tells apart forms a host gave one name, by record and not by order', () => {
    const same = () => ({
      name: 'reply',
      formId: 'reply-form',
      description: 'Propose.',
      subject: { type: 'thread', id: 't1' },
    });
    const all = [question('q1'), question('q2'), question('q3')];
    const names = (records: ProjectQuestionView[]) =>
      [
        ...resolveProposalForms({ answer: same, decide: same }, records, [
          decision('q1'),
        ]).values(),
      ].map(({ name, formId }) => `${name} ${formId}`);
    expect(names(all)).toEqual([
      'reply_question-q1 reply-form-question-q1',
      'reply_question-q2 reply-form-question-q2',
      'reply_question-q3 reply-form-question-q3',
      'reply_decision-q1 reply-form-decision-q1',
    ]);
    expect(names(all.slice(1))).toEqual(names(all).slice(1));
    // Answering the others does not rename the one that is left.
    expect(
      names([
        question('q1', { status: 'answered' }),
        question('q2', { status: 'answered' }),
        question('q3'),
      ]),
    ).toEqual(names(all).slice(2));
    expect(
      resolveProposalForms({ answer: same }, [all[0]], []).get('question:q1')
        ?.subject,
    ).toEqual({ type: 'thread', id: 't1' });
  });

  /** Checks that no two records share a name or a form id. */
  function distinct(
    records: ProjectQuestionView[],
    answer: (record: ProjectQuestionView) => { name: string; formId?: string },
  ) {
    const named = (list: ProjectQuestionView[]) =>
      resolveProposalForms(
        { answer: (one) => ({ description: 'Propose.', ...answer(one) }) },
        list,
        [],
      );
    const forms = named(records);
    expect(new Set([...forms.values()].map((form) => form.name)).size).toBe(
      forms.size,
    );
    expect(new Set([...forms.values()].map((form) => form.formId)).size).toBe(
      forms.size,
    );
    // The order of the records decides nothing.
    const reversed = named([...records].reverse());
    for (const [key, form] of forms) expect(reversed.get(key)).toEqual(form);
    return forms;
  }

  it("keeps a generated name off a third record's own", () => {
    const own: Record<string, string> = { q3: 'reply_question-q1' };
    const forms = distinct(
      [question('q1'), question('q2'), question('q3')],
      ({ id }) => ({ name: own[id] ?? 'reply' }),
    );
    expect(forms.size).toBe(3);
    const ids: Record<string, string> = { q3: 'f-question-q1' };
    expect(
      distinct([question('q1'), question('q2'), question('q3')], ({ id }) => ({
        name: `reply_${id}`,
        formId: ids[id] ?? 'f',
      })).size,
    ).toBe(3);
  });

  it('never passes a generated name to another record later', () => {
    const own: Record<string, string> = { q3: 'reply_question-q1' };
    const ids: Record<string, string> = { q3: 'f-question-q1' };
    const named = (...records: string[]) =>
      resolveProposalForms(
        {
          answer: ({ id }) => ({
            name: own[id] ?? 'reply',
            formId: ids[id] ?? 'f',
            description: 'Propose.',
          }),
        },
        records.map((id) => question(id)),
        [],
      );
    const all = named('q1', 'q2', 'q3');
    expect(all.get('question:q1')?.name).toBe('reply_question-q1');
    expect(all.get('question:q1')?.formId).toBe('f-question-q1');
    // Answered records can leave the list.
    for (const later of [named('q2', 'q3'), named('q3')]) {
      expect(later.get('question:q3')).toEqual(all.get('question:q3'));
    }
    // A host may still give a record its own generated name.
    own.q3 = 'reply_question-q3';
    expect(named('q3').get('question:q3')?.name).toBe('reply_question-q3');
  });

  it('tells apart ids that differ only in punctuation', () => {
    const ids = ['a.b', 'a b', 'a_b', 'a-b', 'a:b', 'a_2e_b'];
    const forms = resolveProposalForms(
      webmcp,
      ids.map((id) => question(id)),
      ids.map((id) => decision(id)),
    );
    const names = [...forms.values()].map(({ name }) => name);
    expect(new Set(names).size).toBe(12);
    expect(names.every((name) => /^[A-Za-z0-9_-]+$/.test(name))).toBe(true);
  });

  it('offers no form when nothing tells two records apart', () => {
    const names: Record<string, string> = {
      '1 question-2': 'r',
      other: 'r',
      '2': 'r_question-1_20',
      another: 'r_question-1_20',
    };
    const forms = distinct(
      Object.keys(names).map((id) => question(id)),
      ({ id }) => ({ name: names[id], formId: id }),
    );
    expect([...forms.keys()].sort()).toEqual([
      'question:another',
      'question:other',
    ]);
  });
});

describe('ProjectInterview steps', () => {
  it('never reuses a name for the next step', async () => {
    render(ProjectInterview, {
      questions: [question('q1'), question('q2')],
      webmcp: {
        answer: () => ({ name: 'reply', description: 'Propose an answer.' }),
      },
    });
    await toolWith('reply_question-q1', 'selectedOptionId', 'answer');
    await userEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    await toolWith('reply_question-q2', 'selectedOptionId', 'answer');
    expect(live.size).toBe(1);
  });
});
