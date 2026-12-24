import type {
  AssistantMessage,
  AssistantTransport,
} from '@happyvertical/smrt-chat/svelte';
import { createDataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import type { DictationSpeechSource } from '@happyvertical/smrt-ui/forms';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OnboardingAssistant from '../OnboardingAssistant.svelte';

const KEY = 'smrt-assistant:speak-replies';
const local = { lang: 'en-US', localService: true, default: true };
const network = { lang: 'en-US', localService: false, default: true };

function stubSpeech(voices: object[]) {
  const spoken: string[] = [];
  const synthesis = Object.assign(new EventTarget(), {
    getVoices: vi.fn(() => voices),
    speak: vi.fn((utterance: { text: string }) => {
      spoken.push(utterance.text);
    }),
    cancel: vi.fn(),
  });
  const created = vi.fn();
  vi.stubGlobal('speechSynthesis', synthesis);
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      constructor(readonly text: string) {
        created(text);
      }
    },
  );
  return { synthesis, spoken, created };
}

function message(
  id: string,
  role: AssistantMessage['role'],
  content: string,
): AssistantMessage {
  return {
    id,
    threadId: 't1',
    role,
    content,
    createdAt: new Date(0).toISOString(),
  };
}

function transport(answer: () => Promise<string>): AssistantTransport {
  let sent = 0;
  return {
    async listThreads() {
      return [{ id: 't1', title: 'Stock', isResolved: false, messageCount: 1 }];
    },
    async loadMessages() {
      return [message('old', 'assistant', 'An earlier reply')];
    },
    async sendMessage(input) {
      sent += 1;
      return {
        inProgress: false,
        userMessage: message(`u${sent}`, 'user', input.content),
        assistantMessage: message(`a${sent}`, 'assistant', await answer()),
      };
    },
  } as AssistantTransport;
}

async function open(
  options: {
    answer?: () => Promise<string>;
    dictation?: () => DictationSpeechSource;
  } = {},
) {
  const props = {
    transport: transport(
      options.answer ?? (async () => 'You have **3** left.'),
    ),
    registry: createDataSurfaceRegistry(),
    contextMode: 'server' as const,
    messageFormat: 'markdown' as const,
    speakReplies: true,
    dictation: options.dictation ?? null,
  };
  const view = render(OnboardingAssistant, { props });
  const thread = await screen.findByRole('button', { name: /Stock/ });
  return {
    view,
    props,
    async start() {
      await fireEvent.click(thread);
      await screen.findByText('An earlier reply');
    },
    async ask(text = 'How many?') {
      const box = screen.getByRole('textbox');
      await fireEvent.input(box, { target: { value: text } });
      await fireEvent.keyDown(box, { key: 'Enter' });
    },
  };
}

const speakSwitch = () =>
  screen.queryByRole('switch', { name: 'Speak replies' });

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('speaking replies aloud', () => {
  it('reads the first reply of a new conversation even when it finishes opening late', async () => {
    localStorage.setItem(KEY, '1');
    const speech = stubSpeech([local]);
    let loaded: () => void = () => {};
    let answered: () => void = () => {};
    const base = transport(
      () =>
        new Promise((resolve) => {
          answered = () => resolve('You have **3** left.');
        }),
    );
    const { props } = await open();
    const view = render(OnboardingAssistant, {
      props: {
        ...props,
        transport: {
          ...base,
          createThread: async () => ({
            id: 't2',
            title: 'New',
            isResolved: false,
            messageCount: 0,
          }),
          loadMessages: async (threadId: string) => {
            return threadId === 't2' ? [] : base.loadMessages(threadId);
          },
          workflowRun: async (threadId: string) => {
            if (threadId === 't2')
              await new Promise<void>((resolve) => {
                loaded = resolve;
              });
            return null;
          },
        } as AssistantTransport,
      },
    });
    const scope = within(view.container);
    await scope.findByText('An earlier reply');
    await fireEvent.click(
      scope.getByRole('button', { name: /New conversation/ }),
    );
    await waitFor(() =>
      expect(scope.queryByText('An earlier reply')).toBeNull(),
    );
    const box = scope.getByRole('textbox');
    await waitFor(() => expect(box).toBeEnabled());
    await fireEvent.input(box, { target: { value: 'How many?' } });
    await fireEvent.keyDown(box, { key: 'Enter' });
    loaded();
    await new Promise((resolve) => setTimeout(resolve));
    answered();
    await waitFor(() => expect(speech.spoken).toEqual(['You have 3 left.']));
  });

  it('opens the latest conversation without asking for one first', async () => {
    stubSpeech([local]);
    await open();
    expect(await screen.findByText('An earlier reply')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toBeEnabled();
  });

  it('makes no sound and starts no recogniser on page load, even when it was left on', async () => {
    localStorage.setItem(KEY, '1');
    const speech = stubSpeech([local]);
    const recognition = vi.fn();
    vi.stubGlobal('SpeechRecognition', recognition);
    vi.stubGlobal('webkitSpeechRecognition', recognition);
    const assistant = await open();
    window.dispatchEvent(new Event('focus'));
    // Offered without a click, from the voices alone.
    expect(speakSwitch()).toBeChecked();
    expect(speech.synthesis.speak).not.toHaveBeenCalled();
    expect(speech.synthesis.cancel).not.toHaveBeenCalled();
    expect(recognition).not.toHaveBeenCalled();
    await assistant.start();
    expect(speech.spoken).toEqual([]);
  });

  it('is off until turned on, then reads only new replies and is remembered', async () => {
    const speech = stubSpeech([local]);
    const assistant = await open();
    await assistant.start();
    expect(speakSwitch()).not.toBeChecked();
    await assistant.ask();
    await screen.findByText('3');
    expect(speech.synthesis.speak).not.toHaveBeenCalled();

    await fireEvent.click(speakSwitch()!);
    expect(localStorage.getItem(KEY)).toBe('1');
    await assistant.ask();
    await waitFor(() => expect(speech.spoken).toEqual(['You have 3 left.']));
  });

  it('offers nothing when only network voices exist', async () => {
    localStorage.setItem(KEY, '1');
    const speech = stubSpeech([network]);
    const assistant = await open();
    await assistant.start();
    expect(speech.synthesis.getVoices).toHaveBeenCalled();
    expect(speakSwitch()).toBeNull();
    await assistant.ask();
    await screen.findByText('3');
    expect(speech.synthesis.speak).not.toHaveBeenCalled();
  });

  it('offers nothing when the browser cannot speak', async () => {
    vi.stubGlobal('speechSynthesis', undefined);
    const assistant = await open();
    await assistant.start();
    expect(speakSwitch()).toBeNull();
  });

  describe('stops', () => {
    async function speaking(dictation?: () => DictationSpeechSource) {
      localStorage.setItem(KEY, '1');
      const speech = stubSpeech([local]);
      const assistant = await open({ dictation });
      await assistant.start();
      await assistant.ask();
      await screen.findByRole('button', { name: 'Stop speaking' });
      expect(speech.synthesis.cancel).not.toHaveBeenCalled();
      return { speech, assistant };
    }
    async function stopped(speech: ReturnType<typeof stubSpeech>) {
      expect(speech.synthesis.cancel).toHaveBeenCalledOnce();
      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: 'Stop speaking' }),
        ).toBeNull(),
      );
    }

    it('when asked to', async () => {
      const { speech } = await speaking();
      await fireEvent.click(
        screen.getByRole('button', { name: 'Stop speaking' }),
      );
      await stopped(speech);
      expect(speakSwitch()).toBeChecked();
    });

    it('when the person types', async () => {
      const { speech } = await speaking();
      await fireEvent.input(screen.getByRole('textbox'), {
        target: { value: 'a' },
      });
      await stopped(speech);
    });

    it('when the person starts dictating', async () => {
      const source: DictationSpeechSource = {
        start: vi.fn(async () => {}),
        stop: vi.fn(async () => {}),
        onResult: () => () => {},
        onError: () => () => {},
        onEnd: () => () => {},
      };
      const { speech } = await speaking(() => source);
      await fireEvent.click(
        screen.getByRole('button', { name: 'Speak instead of typing' }),
      );
      await stopped(speech);
    });

    it('when the person starts recording for this computer to write down', async () => {
      const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
      vi.stubGlobal(
        'MediaRecorder',
        class extends EventTarget {
          static isTypeSupported = () => true;
          state = 'inactive';
          start() {}
        },
      );
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia },
      });
      const { speech, assistant } = await speaking();
      await assistant.view.rerender({
        ...assistant.props,
        transcribe: async () => '',
      });
      expect(getUserMedia).not.toHaveBeenCalled();
      await fireEvent.click(
        screen.getByRole('button', { name: 'Speak instead of typing' }),
      );
      await stopped(speech);
      Reflect.deleteProperty(navigator, 'mediaDevices');
    });

    it('when the assistant closes', async () => {
      const { speech, assistant } = await speaking();
      await assistant.view.rerender({ ...assistant.props, visible: false });
      await stopped(speech);
    });

    it('when it is turned off', async () => {
      const { speech } = await speaking();
      await fireEvent.click(speakSwitch()!);
      await stopped(speech);
      expect(localStorage.getItem(KEY)).toBe('0');
    });

    it('when the page goes away', async () => {
      const { speech } = await speaking();
      window.dispatchEvent(new Event('pagehide'));
      await stopped(speech);
    });
  });

  it('stops the last reply when a message is sent, and drops one after closing', async () => {
    localStorage.setItem(KEY, '1');
    const speech = stubSpeech([local]);
    let finish: (text: string) => void = () => {};
    const assistant = await open({
      answer: () => new Promise((resolve) => (finish = resolve)),
    });
    await assistant.start();
    await assistant.ask();
    finish('First');
    await waitFor(() => expect(speech.spoken).toEqual(['First']));
    await fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Shift' });
    expect(speech.synthesis.cancel).not.toHaveBeenCalled();
    await assistant.ask('And now?');
    expect(speech.synthesis.cancel).toHaveBeenCalledOnce();
    await assistant.view.rerender({ ...assistant.props, visible: false });
    finish('Second');
    await screen.findByText('Second');
    expect(speech.spoken).toEqual(['First']);
  });
});

describe('speech files macOS would have to download', () => {
  it('asks in one sentence, downloads only on the press, and says how it goes', async () => {
    const assistant = await open();
    await assistant.start();
    const download = vi.fn();
    const show = (state: 'needed' | 'downloading' | 'failed') =>
      assistant.view.rerender({
        ...assistant.props,
        dictationSetup: { state, language: 'Spanish', download },
      });
    await show('needed');
    expect(
      screen.getByText(
        /macOS first needs to download its speech files for Spanish/,
      ),
    ).toHaveAttribute('role', 'status');
    expect(
      screen.queryByRole('button', { name: 'Speak instead of typing' }),
    ).toBeNull();
    expect(download).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(download).toHaveBeenCalledOnce();
    await show('downloading');
    expect(screen.getByText(/The microphone appears here/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
    await show('failed');
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(download).toHaveBeenCalledTimes(2);
  });
});
