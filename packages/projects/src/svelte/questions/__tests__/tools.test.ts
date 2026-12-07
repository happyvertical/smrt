// @vitest-environment jsdom
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_QUESTION_OPERATIONS } from '../../../questions/operations.js';
import {
  createProjectQuestionBadgeSource,
  PROJECT_QUESTION_BADGE_COUNTS,
} from '../badges.js';
import ProjectQuestionList from '../ProjectQuestionList.svelte';
import ProjectQuestionTools from '../ProjectQuestionTools.svelte';
import type { ProjectQuestionsClient, ProjectQuestionsHost } from '../types.js';
import ProviderHarness from './tools-provider.harness.svelte';

type Tool = {
  name: string;
  execute(args: Record<string, unknown>): Promise<string>;
};
const registry = new Map<string, Tool>();

beforeEach(() => {
  registry.clear();
  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: {
      registerTool: async (tool: Tool, options?: { signal?: AbortSignal }) => {
        expect(registry.has(tool.name)).toBe(false);
        registry.set(tool.name, tool);
        options?.signal?.addEventListener('abort', () =>
          registry.delete(tool.name),
        );
      },
    },
  });
});
afterEach(() => {
  Reflect.deleteProperty(document, 'modelContext');
});

const dismissed = { id: 'q1', status: 'dismissed', revision: 2 };
const fakeClient = () => ({
  list: vi.fn(async () => ({ items: [], total: 0 })),
  count: vi.fn(async () => ({ questions: 4, waiting: 2 })),
  dismiss: vi.fn(async () => ({ question: dismissed })),
});
const hostFor = (
  client: ReturnType<typeof fakeClient>,
  over: Partial<ProjectQuestionsHost> = {},
): ProjectQuestionsHost => ({
  client: client as unknown as ProjectQuestionsClient,
  ...over,
});
const names = PROJECT_QUESTION_OPERATIONS.map((entry) => entry.tool).sort();
const registered = () => [...registry.keys()].sort();
const dismiss = { questionId: 'q1', expectedRevision: 1, note: 'No longer' };

describe('ProjectQuestionTools', () => {
  it('registers each operation once however many screens are mounted', async () => {
    const host = hostFor(fakeClient());
    const first = render(ProjectQuestionTools, { host });
    const second = render(ProjectQuestionTools, { host });
    await vi.waitFor(() => expect(registered()).toEqual(names));
    first.unmount();
    // The screen still mounted takes over.
    await vi.waitFor(() => expect(registered()).toEqual(names));
    second.unmount();
    await vi.waitFor(() => expect(registered()).toEqual([]));
  });

  it('registers nothing when the host turns agent tools off', async () => {
    const view = render(ProjectQuestionTools, {
      host: hostFor(fakeClient(), { agentTools: false }),
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(registered()).toEqual([]);
    view.unmount();
  });

  it("narrows to the Provider's `webmcp.effects` policy", async () => {
    const view = render(ProviderHarness, {
      host: hostFor(fakeClient()),
      webmcp: { effects: ['read'] },
    });
    const reads = PROJECT_QUESTION_OPERATIONS.filter(
      (entry) => entry.effect === 'read',
    )
      .map((entry) => entry.tool)
      .sort();
    await vi.waitFor(() => expect(registered()).toEqual(reads));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(registered()).toEqual(reads);
    view.unmount();
  });

  // `webmcp={false}` turns off the Provider's generated UI tools, not a
  // component's own; `agentTools: false` is the switch for these.
  it('still registers under a Provider with `webmcp={false}`', async () => {
    const view = render(ProviderHarness, {
      host: hostFor(fakeClient()),
      webmcp: false,
    });
    await vi.waitFor(() => expect(registered()).toEqual(names));
    view.unmount();
  });

  it('runs a read at once and a write only after the person allows it', async () => {
    const client = fakeClient();
    const onchange = vi.fn();
    const view = render(ProjectQuestionTools, {
      host: hostFor(client, { onchange }),
    });
    await vi.waitFor(() => expect(registered()).toEqual(names));
    await registry.get('project_questions_count')!.execute({});
    expect(screen.queryByRole('alertdialog')).toBeNull();

    const tool = registry.get('project_questions_dismiss')!;
    const user = userEvent.setup();
    const refused = tool.execute(dismiss);
    refused.catch(() => {});
    await user.click(
      await screen.findByRole('button', { name: 'Do not allow' }),
    );
    await expect(refused).rejects.toMatchObject({ code: 'forbidden' });
    expect(client.dismiss).not.toHaveBeenCalled();

    const allowed = tool.execute(dismiss);
    await user.click(await screen.findByRole('button', { name: 'Allow' }));
    expect(JSON.parse(await allowed)).toEqual({ question: dismissed });
    expect(client.dismiss).toHaveBeenCalledWith(dismiss);
    expect(onchange).toHaveBeenCalledWith(dismissed, 'dismiss');
    view.unmount();
  });

  it('refuses a write still waiting when the screen goes away', async () => {
    const client = fakeClient();
    const view = render(ProjectQuestionTools, { host: hostFor(client) });
    await vi.waitFor(() => expect(registered()).toEqual(names));
    const pending = registry.get('project_questions_dismiss')!.execute(dismiss);
    pending.catch(() => {});
    await screen.findByRole('button', { name: 'Allow' });
    view.unmount();
    await expect(pending).rejects.toMatchObject({ code: 'forbidden' });
    expect(client.dismiss).not.toHaveBeenCalled();
  });

  it('is registered by the questions page, which reloads after an agent write', async () => {
    const client = fakeClient();
    const view = render(ProjectQuestionList, {
      host: hostFor(client, { confirmToolWrite: () => true }),
    });
    await vi.waitFor(() => expect(registered()).toEqual(names));
    await screen.findByText('No questions to show');
    expect(client.list).toHaveBeenCalledTimes(1);
    expect(client.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'pending' }),
    );
    await registry.get('project_questions_dismiss')!.execute(dismiss);
    await vi.waitFor(() => expect(client.list).toHaveBeenCalledTimes(2));
    await userEvent
      .setup()
      .selectOptions(
        screen.getByRole('combobox', { name: 'Show' }),
        'answered',
      );
    await vi.waitFor(() =>
      expect(client.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'answered' }),
      ),
    );
    view.unmount();
  });
});

describe('project question badge source', () => {
  it("answers the recipe's counts from the count operation", async () => {
    const client = fakeClient();
    const source = createProjectQuestionBadgeSource(
      () => client as unknown as ProjectQuestionsClient,
    );
    expect(await source.load(['other.count'])).toEqual({});
    expect(client.count).not.toHaveBeenCalled();
    const { questions, waiting } = PROJECT_QUESTION_BADGE_COUNTS;
    expect(await source.load([waiting])).toEqual({
      [questions]: 4,
      [waiting]: 2,
    });
    const listener = vi.fn();
    const stop = source.subscribe(listener);
    source.refresh();
    stop();
    source.refresh();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
