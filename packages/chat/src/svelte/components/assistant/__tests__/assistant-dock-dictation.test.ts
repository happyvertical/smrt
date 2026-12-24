// @vitest-environment jsdom
/**
 * The dock stays mounted while its panel is closed and while conversations
 * change, so it has to end dictation itself: a microphone must never stay on
 * out of sight, and words spoken in one conversation must not land in another.
 */
import { createDataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AssistantTransport } from '../assistant-transport.js';
import type { AssistantDockController } from '../create-assistant-dock-controller.svelte.js';
import Fixture from './DictationDockFixture.svelte';

const track = { stop: vi.fn() };

async function act(change: () => unknown) {
  await change();
  await tick();
}

function stubMicrophone() {
  track.stop.mockClear();
  vi.stubGlobal(
    'MediaRecorder',
    class extends EventTarget {
      static isTypeSupported = () => true;
      state = 'inactive';
      mimeType = 'audio/webm';
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.dispatchEvent(
          Object.assign(new Event('dataavailable'), {
            data: new Blob(['opus']),
          }),
        );
        this.dispatchEvent(new Event('stop'));
      }
    },
  );
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })) },
  });
}

const thread = (id: string) => ({
  id,
  title: id,
  isResolved: false,
  messageCount: 1,
});

async function dock(loadBeta: Promise<void> = Promise.resolve()) {
  stubMicrophone();
  const transport: AssistantTransport = {
    listThreads: async () => [thread('Alpha'), thread('Beta')],
    loadMessages: async (id) => {
      if (id === 'Beta') await loadBeta;
      return [];
    },
    sendMessage: vi.fn(),
  };
  const answers: Array<(text: string) => void> = [];
  const signals: AbortSignal[] = [];
  let controller!: AssistantDockController;
  const dockProps = {
    transport,
    registry: createDataSurfaceRegistry(),
    contextMode: 'server' as const,
    oncontroller: (next: AssistantDockController) => (controller = next),
    transcribe: (_audio: Blob, options: { signal?: AbortSignal }) => {
      if (options.signal) signals.push(options.signal);
      return new Promise<string>((resolve) => answers.push(resolve));
    },
  };
  const { component } = render(Fixture, { props: { dock: dockProps } });
  await vi.waitFor(() => expect(controller.threads).toHaveLength(2));
  await act(() => controller.openThread('Alpha'));
  return {
    answers,
    signals,
    controller,
    set: (next: { visible?: boolean; currentHref?: string }) =>
      act(() => component.set(next)),
    box: () => screen.getByLabelText('Message') as HTMLTextAreaElement,
    async listen() {
      await userEvent.click(
        screen.getByRole('button', { name: 'Speak instead of typing' }),
      );
      await screen.findByText(/Listening/);
    },
    async writeDown() {
      await userEvent.click(
        screen.getByRole('button', { name: 'Stop listening' }),
      );
      await vi.waitFor(() => expect(answers).toHaveLength(1));
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('AssistantDock ends dictation', () => {
  it('when its panel closes, and says so when it opens again', async () => {
    const view = await dock();
    await view.listen();
    await view.set({ visible: false });
    expect(track.stop).toHaveBeenCalled();
    await view.set({ visible: true });
    expect(
      screen.getByText(/Recording was stopped because you left/),
    ).toBeVisible();
    expect(view.answers).toHaveLength(0);
  });

  it('when the app shows another page', async () => {
    const view = await dock();
    await view.listen();
    await view.set({ currentHref: '/two' });
    expect(track.stop).toHaveBeenCalled();
    expect(view.answers).toHaveLength(0);
  });

  it('when the conversation changes while recording', async () => {
    const view = await dock();
    await view.listen();
    await act(() => view.controller.openThread('Beta'));
    expect(track.stop).toHaveBeenCalled();
    expect(view.answers).toHaveLength(0);
  });

  it('and drops words of the first conversation that arrive in the second', async () => {
    const view = await dock();
    await view.listen();
    await view.writeDown();
    await act(() => view.controller.openThread('Beta'));
    expect(view.signals[0].aborted).toBe(true);
    await act(() => view.answers[0]('for Alpha only'));
    expect(view.box()).toHaveValue('');
  });

  it('as soon as another conversation is picked, not once it has loaded', async () => {
    let loaded!: () => void;
    const view = await dock(new Promise<void>((resolve) => (loaded = resolve)));
    await view.listen();
    await userEvent.click(screen.getByText('Beta'));
    expect(track.stop).toHaveBeenCalled();
    loaded();
  });

  it('but goes on when nothing changed', async () => {
    const view = await dock();
    await view.listen();
    await view.set({ visible: true, currentHref: '/one' });
    await view.writeDown();
    await act(() => view.answers[0]('for Alpha'));
    expect(view.box()).toHaveValue('for Alpha');
  });
});
