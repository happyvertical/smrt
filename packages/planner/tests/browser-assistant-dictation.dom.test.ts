import { createDataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import type { DictationSpeechSource } from '@happyvertical/smrt-ui/forms';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { aiState } from '../src/lib/ai/instance.ts';
import { DATA_SOURCE_KEY } from '../src/lib/data/context.ts';
import { createPlannerDataSource } from '../src/lib/data/planner-source.ts';
import Fixture from './browser-assistant-dictation.fixture.svelte';

let app: ReturnType<typeof mount> | undefined;
let target: HTMLElement;

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target?.remove();
  vi.restoreAllMocks();
  aiState.session.transport.reset();
});

const button = (name: string) =>
  [...target.querySelectorAll('button')].find(
    (node) =>
      node.getAttribute('aria-label') === name ||
      node.textContent?.trim() === name,
  );

/** The dock listening on one page; `go` opens another page beside it. */
async function listening(handsFree: boolean) {
  aiState.dismissFirstRun();
  aiState.useChat(
    { message: async () => '{"reply":"ok","add":[],"remove":[]}' },
    'Test',
  );
  const source = {
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    onResult: () => () => {},
    onError: () => () => {},
    onEnd: () => () => {},
  } satisfies DictationSpeechSource;
  vi.spyOn(aiState.voice, 'dictation', 'get').mockReturnValue(() => source);
  vi.spyOn(aiState, 'handsFreeActive', 'get').mockReturnValue(handsFree);
  target = document.createElement('div');
  document.body.append(target);
  app = mount(Fixture, {
    target,
    context: new Map([[DATA_SOURCE_KEY, createPlannerDataSource()]]),
    props: { registry: createDataSurfaceRegistry() },
  });
  await vi.waitFor(() =>
    expect(button('Speak instead of typing')).toBeDefined(),
  );
  await vi.waitFor(() => {
    button('Speak instead of typing')?.click();
    flushSync();
    expect(button('Stop listening')).toBeDefined();
  });
  await vi.waitFor(() => expect(source.start).toHaveBeenCalled());
  return {
    go(page: string) {
      button(page)?.click();
      flushSync();
    },
  };
}

describe('dictation in the planner while the page beside it changes', () => {
  it('ends when another page opens', async () => {
    const { go } = await listening(false);
    go('Same page');
    expect(button('Stop listening')).toBeDefined();
    go('Other page');
    expect(button('Stop listening')).toBeUndefined();
  });

  it('goes on in hands-free mode, which was turned on to work that way', async () => {
    const { go } = await listening(true);
    go('Other page');
    expect(button('Stop listening')).toBeDefined();
  });
});
