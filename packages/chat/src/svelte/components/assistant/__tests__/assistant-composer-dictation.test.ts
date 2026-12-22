// @vitest-environment jsdom
/**
 * Speaking into the assistant composer (smrt-ui `Dictation` over a mocked
 * speech source; real speech recognition cannot run headless): a named
 * microphone button, press-and-hold on the message box, heard words at the
 * cursor, and Send / Escape stopping it. No source means no microphone.
 */

import type {
  DictationSpeechResult,
  DictationSpeechSource,
} from '@happyvertical/smrt-ui/forms';
import { DictationError } from '@happyvertical/smrt-ui/forms';
import {
  fireEvent,
  render,
  screen,
  userEvent,
} from '@happyvertical/smrt-vitest/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../../../i18n/catalog.js';
import AssistantChoiceCards from '../AssistantChoiceCards.svelte';
import AssistantComposer from '../AssistantComposer.svelte';
import LocalizationFixture from './LocalizationFixture.svelte';

/** The composer as the desktop app shows it in `locale`. */
function renderIn(locale: string, viewProps: Record<string, unknown>) {
  return render(LocalizationFixture, {
    props: {
      view: AssistantComposer,
      viewProps,
      snapshot: {
        locale,
        messages: Object.fromEntries(
          messageCatalog.messages
            .filter((row) => row.locale === locale)
            .map((row) => [row.key, row.template]),
        ),
      },
    },
  });
}

function mockSpeech() {
  const results = new Set<(r: DictationSpeechResult) => void>();
  const ends = new Set<() => void>();
  const source: DictationSpeechSource = {
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {
      for (const cb of ends) cb();
    }),
    onResult: (cb) => {
      results.add(cb);
      return () => results.delete(cb);
    },
    onError: () => () => {},
    onEnd: (cb) => {
      ends.add(cb);
      return () => ends.delete(cb);
    },
  };
  return {
    source,
    say(text: string) {
      for (const cb of results) cb({ text, isFinal: true });
    },
  };
}

function pointerEvent(type: string, init: Record<string, unknown> = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, {
    isPrimary: true,
    pointerId: 3,
    pointerType: 'touch',
    button: 0,
    clientX: 20,
    clientY: 20,
    ...init,
  });
  return event;
}

describe('AssistantComposer dictation', () => {
  afterEach(() => vi.useRealTimers());

  it('tells the host dictation is starting before the source is opened', async () => {
    const { source } = mockSpeech();
    const order: string[] = [];
    render(AssistantComposer, {
      props: {
        onsend: vi.fn(),
        ondictationstart: () => order.push('start'),
        dictation: () => {
          order.push('source');
          return source;
        },
      },
    });
    expect(order).toEqual([]);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    expect(order).toEqual(['start', 'source']);
  });

  it('has no microphone without a speech source', () => {
    render(AssistantComposer, {
      props: { onsend: vi.fn(), onupload: vi.fn() },
    });
    expect(
      screen.queryByRole('button', { name: 'Speak instead of typing' }),
    ).toBeNull();
  });

  it('the microphone listens and puts heard words at the cursor; Send stops it', async () => {
    const speech = mockSpeech();
    const onsend = vi.fn().mockResolvedValue(undefined);
    render(AssistantComposer, {
      props: { onsend, onupload: vi.fn(), dictation: () => speech.source },
    });
    const field = screen.getByLabelText('Message') as HTMLTextAreaElement;
    await userEvent.type(field, 'Find a picture of');
    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    expect(
      await screen.findByRole('button', { name: 'Stop listening' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('Listening');

    speech.say('the arena');
    expect(field).toHaveValue('Find a picture of the arena');

    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onsend).toHaveBeenCalledWith('Find a picture of the arena', []);
    expect(speech.source.stop).toHaveBeenCalled();
  });

  it('keeps selected text and puts heard words after it', async () => {
    const speech = mockSpeech();
    render(AssistantComposer, {
      props: {
        onsend: vi.fn(),
        dictation: () => speech.source,
        value: 'Find the arena',
      },
    });
    const field = screen.getByLabelText('Message') as HTMLTextAreaElement;
    field.focus();
    field.setSelectionRange(0, field.value.length);
    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    await screen.findByRole('button', { name: 'Stop listening' });
    speech.say('and its car park');
    expect(field).toHaveValue('Find the arena and its car park');
  });

  it('Send waits for last words that come after the recogniser is told to stop', async () => {
    const speech = mockSpeech();
    const ends = new Set<() => void>();
    const source: DictationSpeechSource = {
      ...speech.source,
      stop: async () => {},
      onEnd: (cb) => {
        ends.add(cb);
        return () => ends.delete(cb);
      },
    };
    const onsend = vi.fn(async () => {});
    render(AssistantComposer, {
      props: { onsend, dictation: () => source, value: 'Find' },
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    await screen.findByRole('button', { name: 'Stop listening' });
    screen.getByLabelText('Message').focus();
    await userEvent.keyboard('{Enter}{Enter}');
    expect(onsend).not.toHaveBeenCalled();
    speech.say('the arena');
    for (const cb of ends) cb();
    await vi.waitFor(() =>
      expect(onsend).toHaveBeenCalledExactlyOnceWith('Find the arena', []),
    );
  });

  it('keeps the draft and says so when the last words cannot be written down', async () => {
    const errors = new Set<(error: Error) => void>();
    const { source } = mockSpeech();
    const onsend = vi.fn(async () => {});
    render(AssistantComposer, {
      props: {
        onsend,
        value: 'Find',
        dictation: () => ({
          ...source,
          stop: async () => {
            for (const cb of errors)
              cb(new DictationError('unavailable', 'model crashed'));
          },
          onError: (cb: (error: Error) => void) => {
            errors.add(cb);
            return () => errors.delete(cb);
          },
        }),
      },
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    await screen.findByRole('button', { name: 'Stop listening' });
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(onsend).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Message')).toHaveValue('Find');
    // They have seen it: the next Send sends what is there.
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onsend).toHaveBeenCalledExactlyOnceWith('Find', []);
  });

  it('sends the draft at once while the recogniser is still loading', async () => {
    const { source } = mockSpeech();
    const onsend = vi.fn(async () => {});
    render(AssistantComposer, {
      props: {
        onsend,
        value: 'Find',
        dictation: () => ({
          ...source,
          stopTimeoutMs: 90_000,
          start: () => new Promise<void>(() => {}),
          stop: () => new Promise<void>(() => {}),
          abort: () => {},
        }),
      },
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await vi.waitFor(() =>
      expect(onsend).toHaveBeenCalledExactlyOnceWith('Find', []),
    );
  });

  it('sends nothing when it is taken away in the middle of a send', async () => {
    const { source } = mockSpeech();
    const onsend = vi.fn(async () => {});
    const stopped: Array<() => void> = [];
    const { unmount } = render(AssistantComposer, {
      props: {
        onsend,
        value: 'Find',
        dictation: () => ({
          ...source,
          stop: () => new Promise<void>((resolve) => stopped.push(resolve)),
        }),
      },
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    await screen.findByRole('button', { name: 'Stop listening' });
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    unmount();
    for (const done of stopped) done();
    await new Promise((resolve) => setTimeout(resolve));
    expect(onsend).not.toHaveBeenCalled();
  });

  it('retires an interrupted source through the host provider and retries on a fresh one after no-speech', async () => {
    const makeSource = () => {
      const errors = new Set<(error: Error) => void>();
      const results = new Set<(r: DictationSpeechResult) => void>();
      const source: DictationSpeechSource = {
        start: vi.fn(async () => {}),
        stop: vi.fn(async () => {}),
        abort: vi.fn(async () => {}),
        onResult: (cb) => {
          results.add(cb);
          return () => results.delete(cb);
        },
        onError: (cb) => {
          errors.add(cb);
          return () => errors.delete(cb);
        },
        onEnd: () => () => {},
      };
      return {
        source,
        fail: (message: string) => {
          for (const cb of errors) cb(new Error(message));
        },
        say: (text: string) => {
          for (const cb of results) cb({ text, isFinal: true });
        },
      };
    };
    const first = makeSource();
    const second = makeSource();
    let cached = first.source;
    const invalidate = vi.fn((retired: DictationSpeechSource) => {
      if (retired === cached) cached = second.source;
    });
    render(AssistantComposer, {
      props: {
        onsend: vi.fn(),
        onupload: vi.fn(),
        dictation: Object.assign(() => cached, { invalidate }),
      },
    });
    const field = screen.getByLabelText('Message') as HTMLTextAreaElement;

    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    await vi.waitFor(() => expect(first.source.start).toHaveBeenCalledTimes(1));
    first.fail('no-speech');
    await vi.waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith(first.source),
    );
    expect(first.source.abort).toHaveBeenCalledOnce();

    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    await vi.waitFor(() =>
      expect(second.source.start).toHaveBeenCalledTimes(1),
    );
    first.say('stale words');
    second.say('fresh words');
    expect(field).toHaveValue('fresh words');
  });

  it('pressing and holding the message box starts listening; Escape stops', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const speech = mockSpeech();
    render(AssistantComposer, {
      props: {
        onsend: vi.fn(),
        onupload: vi.fn(),
        dictation: () => speech.source,
      },
    });
    const field = screen.getByLabelText('Message');
    field.dispatchEvent(pointerEvent('pointerdown'));
    vi.advanceTimersByTime(520);
    window.dispatchEvent(pointerEvent('pointerup'));
    await vi.waitFor(() => expect(speech.source.start).toHaveBeenCalled());
    expect(
      await screen.findByRole('button', { name: 'Stop listening' }),
    ).toBeInTheDocument();

    await fireEvent.keyDown(field, { key: 'Escape' });
    await vi.waitFor(() => expect(speech.source.stop).toHaveBeenCalled());
  });

  it('a short tap on the message box does not listen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const speech = mockSpeech();
    render(AssistantComposer, {
      props: {
        onsend: vi.fn(),
        onupload: vi.fn(),
        dictation: () => speech.source,
      },
    });
    const field = screen.getByLabelText('Message');
    field.dispatchEvent(pointerEvent('pointerdown'));
    vi.advanceTimersByTime(150);
    window.dispatchEvent(pointerEvent('pointerup'));
    vi.advanceTimersByTime(800);
    expect(speech.source.start).not.toHaveBeenCalled();
  });
});

describe('AssistantChoiceCards', () => {
  it('renders offered options and reports the pick and "None of these"', async () => {
    const onchoose = vi.fn();
    const ondismiss = vi.fn();
    render(AssistantChoiceCards, {
      props: {
        choices: [
          {
            id: 's1',
            sourceId: 'crop',
            title: 'Pick a shape',
            status: 'waiting',
            options: [
              { id: 'wide', label: 'Wide' },
              { id: 'square', label: 'Square' },
            ],
          },
        ] as never,
        onchoose,
        ondismiss,
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Square' }));
    expect(onchoose).toHaveBeenCalledWith('s1', 'square');
    await userEvent.click(
      screen.getByRole('button', { name: 'None of these' }),
    );
    expect(ondismiss).toHaveBeenCalledWith('s1');
  });
});

describe('AssistantComposer recording fallback', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubRecorder() {
    class FakeMediaRecorder extends EventTarget {
      static isTypeSupported = (type: string) =>
        type === 'audio/webm;codecs=opus';
      state = 'inactive';
      mimeType: string;
      constructor(_stream: unknown, options?: { mimeType?: string }) {
        super();
        this.mimeType = options?.mimeType ?? '';
      }
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.dispatchEvent(
          Object.assign(new Event('dataavailable'), {
            data: new Blob(['opus'], { type: this.mimeType }),
          }),
        );
        this.dispatchEvent(new Event('stop'));
      }
    }
    const track = { stop: vi.fn() };
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })),
      },
    });
    return track;
  }

  it('records with only `transcribe` (Firefox), writes it down, and puts the text in the box', async () => {
    const track = stubRecorder();
    let finish!: (text: string) => void;
    const transcribe = vi.fn(
      () => new Promise<string>((resolve) => (finish = resolve)),
    );
    render(AssistantComposer, {
      props: { onsend: vi.fn(), onupload: vi.fn(), transcribe },
    });
    const mic = screen.getByRole('button', { name: 'Speak instead of typing' });
    await userEvent.click(mic);
    await screen.findByText(/Listening/);

    await userEvent.click(
      screen.getByRole('button', { name: 'Stop listening' }),
    );
    await screen.findByText('Writing it down…');
    expect(track.stop).toHaveBeenCalled();
    expect(transcribe).toHaveBeenCalledWith(expect.any(Blob), {
      mimeType: 'audio/webm;codecs=opus',
      language: expect.any(String),
      durationMs: expect.any(Number),
      signal: expect.any(AbortSignal),
    });
    finish('Show me the arena');
    const box = screen.getByRole('textbox', { name: /message/i });
    await vi.waitFor(() =>
      expect((box as HTMLTextAreaElement).value).toBe('Show me the arena'),
    );
  });

  it.each([
    'en',
    'es',
  ])('opens the microphone in %s when there is only `transcribe`', async (locale) => {
    stubRecorder();
    const { container } = renderIn(locale, {
      onsend: vi.fn(),
      transcribe: async () => 'x',
    });
    const mic = container.querySelector('[data-dictation-state]') as Element;
    await userEvent.click(mic);
    await vi.waitFor(() =>
      expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalled(),
    );
    await vi.waitFor(() =>
      expect(mic).toHaveAttribute('data-dictation-state', 'listening'),
    );
  });

  it('shows recorded words for review when Send is pressed while recording', async () => {
    stubRecorder();
    const onsend = vi.fn(async () => {});
    render(AssistantComposer, {
      props: {
        onsend,
        transcribe: async () => 'three jars',
        value: 'Add',
      },
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    await screen.findByText(/Listening/);
    const box = screen.getByRole('textbox', { name: /message/i });
    box.focus();
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() =>
      expect((box as HTMLTextAreaElement).value).toBe('Add three jars'),
    );
    expect(onsend).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    expect(onsend).toHaveBeenCalledExactlyOnceWith('Add three jars', []);
  });

  describe('while the words are being written down', () => {
    async function writing(
      show: (props: Record<string, unknown>) => unknown = (props) =>
        render(AssistantComposer, { props }),
    ) {
      stubRecorder();
      const onsend = vi.fn(async () => {});
      let finish!: (text: string) => void;
      let signal: AbortSignal | undefined;
      show({
        onsend,
        value: 'Add',
        transcribe: (_audio: Blob, options: { signal?: AbortSignal }) => {
          signal = options.signal;
          return new Promise<string>((resolve) => (finish = resolve));
        },
      });
      const box = screen.getByRole('textbox') as HTMLTextAreaElement;
      await userEvent.click(
        document.querySelector('[data-dictation-state]') as Element,
      );
      await vi.waitFor(() =>
        expect(
          document.querySelector('[data-dictation-state="listening"]'),
        ).not.toBeNull(),
      );
      box.focus();
      await userEvent.keyboard('{Enter}');
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
      return { onsend, box, finish, aborted: () => signal?.aborted };
    }

    it('a second Enter waits, and says why', async () => {
      const { onsend, box, finish } = await writing();
      await userEvent.keyboard('{Enter}');
      expect(onsend).not.toHaveBeenCalled();
      expect(box).toHaveValue('Add');
      const send = screen.getByRole('button', { name: 'Send' });
      expect(send).toBeDisabled();
      expect(send).toHaveAccessibleDescription(
        'You can send once your words are written down.',
      );
      finish('three jars');
      await vi.waitFor(() => expect(box).toHaveValue('Add three jars'));
      expect(screen.queryByText(/You can send once/)).toBeNull();
      await userEvent.keyboard('{Enter}');
      expect(onsend).toHaveBeenCalledExactlyOnceWith('Add three jars', []);
    });

    it.each([
      [
        'the button',
        () =>
          userEvent.click(
            screen.getByRole('button', { name: 'Discard recording' }),
          ),
      ],
      ['Escape', () => userEvent.keyboard('{Escape}')],
    ])('%s gives up waiting and lets the typed text go', async (_, cancel) => {
      const { onsend, box, finish, aborted } = await writing();
      await cancel();
      expect(aborted()).toBe(true);
      expect(onsend).not.toHaveBeenCalled();
      expect(box).toHaveFocus();
      await userEvent.keyboard('{Enter}');
      expect(onsend).toHaveBeenCalledExactlyOnceWith('Add', []);
      finish('too late');
      await new Promise((resolve) => setTimeout(resolve));
      expect(box).toHaveValue('');
    });

    it('says why in Spanish', async () => {
      await writing((props) => renderIn('es', props));
      expect(
        screen.getByText('Podrás enviar cuando tus palabras estén escritas.'),
      ).toBeVisible();
      expect(
        screen.getByRole('button', { name: 'Descartar grabación' }),
      ).toBeEnabled();
    });
  });

  it('stops when a host hides it without saying so', async () => {
    const track = stubRecorder();
    let seen!: () => void;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: () => void) {
          seen = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const transcribe = vi.fn();
    const { container } = render(AssistantComposer, {
      props: { onsend: vi.fn(), transcribe },
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    await screen.findByText(/Listening/);
    const root = container.querySelector(
      '[data-smrt-component="AssistantComposer"]',
    ) as Element;
    const boxes = vi.spyOn(root, 'getClientRects');
    // Scrolled away: it still has a box.
    boxes.mockReturnValue([{}] as unknown as DOMRectList);
    seen();
    expect(track.stop).not.toHaveBeenCalled();
    boxes.mockReturnValue([] as unknown as DOMRectList);
    seen();
    expect(track.stop).toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('stops writing down when a host hides it without saying so', async () => {
    stubRecorder();
    let seen: (() => void) | undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: () => void) {
          seen = callback;
        }
        observe() {}
        disconnect() {
          seen = undefined;
        }
      },
    );
    let signal: AbortSignal | undefined;
    const { container } = render(AssistantComposer, {
      props: {
        onsend: vi.fn(),
        transcribe: (_audio: Blob, options: { signal?: AbortSignal }) => {
          signal = options.signal;
          return new Promise<string>(() => {});
        },
      },
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    await screen.findByText(/Listening/);
    await userEvent.click(
      screen.getByRole('button', { name: 'Stop listening' }),
    );
    await vi.waitFor(() => expect(signal).toBeDefined());
    const root = container.querySelector(
      '[data-smrt-component="AssistantComposer"]',
    ) as Element;
    vi.spyOn(root, 'getClientRects').mockReturnValue(
      [] as unknown as DOMRectList,
    );
    seen?.();
    expect(signal?.aborted).toBe(true);
  });

  it('does not send into another conversation when they switch mid-send', async () => {
    stubRecorder();
    const onsend = vi.fn();
    let stopped!: () => void;
    const source: DictationSpeechSource = {
      start: async () => {},
      stop: () => new Promise<void>((resolve) => (stopped = resolve)),
      onResult: () => () => {},
      onError: () => () => {},
      onEnd: () => () => {},
    };
    const { rerender } = render(AssistantComposer, {
      props: {
        onsend,
        value: 'For Alpha',
        dictation: () => source,
        dictationScope: 'Alpha',
      },
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    await screen.findByText(/Listening/);
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await rerender({ dictationScope: 'Beta' });
    stopped();
    await new Promise((resolve) => setTimeout(resolve));
    expect(onsend).not.toHaveBeenCalled();
  });

  it('keeps the stop button while recording, whatever the host offers by then', async () => {
    const track = stubRecorder();
    const props = {
      onsend: vi.fn(),
      transcribe: vi.fn(async () => 'x') as (() => Promise<string>) | null,
    };
    const { rerender } = render(AssistantComposer, { props });
    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    await screen.findByText(/Listening/);
    await rerender({ ...props, transcribe: null });
    await userEvent.click(
      screen.getByRole('button', { name: 'Stop listening' }),
    );
    expect(track.stop).toHaveBeenCalled();
  });

  it.each([
    ['NotAllowedError', /microphone is blocked.*privacy settings/i],
    ['NotFoundError', /Check that one is connected/],
  ])('says what to do about %s', async (name, message) => {
    stubRecorder();
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValue(
      Object.assign(new Error('no'), { name }),
    );
    const transcribe = vi.fn();
    render(AssistantComposer, { props: { onsend: vi.fn(), transcribe } });
    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(transcribe).not.toHaveBeenCalled();
  });

  it.each([
    ['', /Didn't hear anything/],
    ['language', /isn't available in this language/],
    ['not-transcribed', /Couldn't write that down/],
  ])('says so when the recording gives %o', async (kind, message) => {
    stubRecorder();
    render(AssistantComposer, {
      props: {
        onsend: vi.fn(),
        transcribe: async () => {
          if (kind) throw new DictationError(kind, 'raw detail');
          return '';
        },
      },
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    await screen.findByText(/Listening/);
    await userEvent.click(
      screen.getByRole('button', { name: 'Stop listening' }),
    );
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText(/raw detail/)).toBeNull();
  });
});

describe('AssistantComposer hands-free dictation', () => {
  /** A microphone that cuts speech into utterances; the test speaks. */
  function mockHandsFree() {
    let options:
      | {
          onUtterance(u: {
            pcm: Float32Array;
            sampleRate: number;
            durationMs: number;
            reason: 'silence' | 'max' | 'flush';
          }): void;
        }
      | undefined;
    const capture = {
      start: vi.fn(async () => {}),
      stop: vi.fn(),
      cancel: vi.fn(),
    };
    return {
      capture,
      factory: vi.fn((o: NonNullable<typeof options>) => {
        options = o;
        return capture;
      }),
      say() {
        options?.onUtterance({
          pcm: new Float32Array([0.1]),
          sampleRate: 16_000,
          durationMs: 800,
          reason: 'silence',
        });
      },
    };
  }

  it('keeps listening between sentences and puts each one at the cursor; the microphone button ends it', async () => {
    const speech = mockSpeech();
    const heard: string[] = ['add milk', 'and eggs'];
    const source: DictationSpeechSource = {
      ...speech.source,
      transcribePcm: vi.fn(async () => heard.shift() ?? ''),
    };
    const mic = mockHandsFree();
    render(AssistantComposer, {
      props: {
        onsend: vi.fn(),
        onupload: vi.fn(),
        dictation: () => source,
        dictationMode: 'hands-free',
        handsFreeCapture: mic.factory,
      },
    });
    const field = screen.getByLabelText('Message') as HTMLTextAreaElement;
    await userEvent.click(
      screen.getByRole('button', { name: 'Speak instead of typing' }),
    );
    const stop = await screen.findByRole('button', { name: 'Stop listening' });
    expect(stop).toHaveAttribute('data-dictation-mode', 'hands-free');
    expect(speech.source.start).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Listening');
    expect(screen.getByRole('status')).not.toHaveTextContent(/Just talk/);
    expect(stop).toHaveAttribute('title', expect.stringMatching(/Just talk/));

    mic.say();
    await vi.waitFor(() => expect(field.value).toBe('add milk'));
    mic.say();
    await vi.waitFor(() => expect(field.value).toBe('add milk and eggs'));
    // Still on after two sentences.
    expect(
      screen.getByRole('button', { name: 'Stop listening' }),
    ).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(stop);
    await vi.waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Speak instead of typing' }),
      ).toHaveAttribute('aria-pressed', 'false'),
    );
    expect(mic.capture.stop).toHaveBeenCalledTimes(1);
  });
});
