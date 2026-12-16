import { fireEvent, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '../../../test-support/a11y';
import type { DictationAudioCaptureFactory } from '../audio-capture.js';
import type {
  DictationSpeechResult,
  DictationSpeechSource,
} from '../dictation.svelte.js';
import Input from '../Input.svelte';
import Textarea from '../Textarea.svelte';

function createMockSource() {
  const results = new Set<(result: DictationSpeechResult) => void>();
  const errors = new Set<(error: Error) => void>();
  const ends = new Set<() => void>();
  const starts = new Set<() => void>();

  const start = vi.fn(async () => {
    for (const cb of starts) cb();
  });
  const stop = vi.fn(async () => {
    for (const cb of ends) cb();
  });

  const source: DictationSpeechSource = {
    start,
    stop,
    onResult: (cb) => {
      results.add(cb);
      return () => results.delete(cb);
    },
    onError: (cb) => {
      errors.add(cb);
      return () => errors.delete(cb);
    },
    onStart: (cb) => {
      starts.add(cb);
      return () => starts.delete(cb);
    },
    onEnd: (cb) => {
      ends.add(cb);
      return () => ends.delete(cb);
    },
  };

  return {
    source,
    provider: () => source,
    start,
    stop,
    emitResult(text: string, isFinal: boolean) {
      for (const cb of results) cb({ text, isFinal });
    },
    emitError(error: Error) {
      for (const cb of errors) cb(error);
    },
    emitEnd() {
      for (const cb of ends) cb();
    },
  };
}

function createMockCapture(): DictationAudioCaptureFactory {
  return () => ({
    start: async () => {},
    stop: async () => ({
      audio: new Blob(['audio-bytes'], { type: 'audio/webm' }),
      mimeType: 'audio/webm',
      durationMs: 1200,
      reachedTimeLimit: false,
    }),
    cancel: () => {},
    onLimit: () => () => {},
  });
}

function pointerEvent(
  type: string,
  init: {
    clientX?: number;
    clientY?: number;
    pointerId?: number;
    pointerType?: string;
    button?: number;
    isPrimary?: boolean;
  } = {},
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    clientX: { value: init.clientX ?? 20 },
    clientY: { value: init.clientY ?? 20 },
    pointerId: { value: init.pointerId ?? 1 },
    pointerType: { value: init.pointerType ?? 'mouse' },
    button: { value: init.button ?? 0 },
    isPrimary: { value: init.isPrimary ?? true },
  });
  return event;
}

describe('Input and Textarea dictation support', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('opt-in default off', () => {
    it('renders bare <input> with no dictation UI when dictation is omitted', () => {
      const { container, component } = render(Input, {
        props: { 'aria-label': 'Title' },
      });
      const root = container.firstElementChild;
      expect(root?.tagName).toBe('INPUT');
      expect(root).toHaveAttribute('data-smrt-component', 'Input');
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(component.getDictation()).toBeNull();
    });

    it('renders bare <textarea> with no dictation UI when dictation is omitted', () => {
      const { container, component } = render(Textarea, {
        props: { 'aria-label': 'Notes' },
      });
      const root = container.firstElementChild;
      expect(root?.tagName).toBe('TEXTAREA');
      expect(root).toHaveAttribute('data-smrt-component', 'Textarea');
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(component.getDictation()).toBeNull();
    });
  });

  describe('dictation enabled rendering and accessibility', () => {
    it('renders Input with DictationButton + DictationStatus and passes axe', async () => {
      const { container, component } = render(Input, {
        props: { 'aria-label': 'Title', dictation: true },
      });
      const root = container.firstElementChild;
      expect(root?.tagName).toBe('DIV');
      expect(root).toHaveAttribute('data-smrt-component', 'Input');
      expect(
        container.querySelector('[data-smrt-part="input"]'),
      ).toBeInstanceOf(HTMLInputElement);
      expect(
        screen.getByRole('button', { name: 'Speak instead of typing' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('status')).toBeInTheDocument();
      expect(component.getDictation()).not.toBeNull();
      await expectNoA11yViolations(container);
    });

    it('renders Textarea with DictationButton + DictationStatus and passes axe', async () => {
      const { container, component } = render(Textarea, {
        props: { 'aria-label': 'Notes', dictation: true },
      });
      const root = container.firstElementChild;
      expect(root?.tagName).toBe('DIV');
      expect(root).toHaveAttribute('data-smrt-component', 'Textarea');
      expect(
        container.querySelector('[data-smrt-part="input"]'),
      ).toBeInstanceOf(HTMLTextAreaElement);
      expect(
        screen.getByRole('button', { name: 'Speak instead of typing' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('status')).toBeInTheDocument();
      expect(component.getDictation()).not.toBeNull();
      await expectNoA11yViolations(container);
    });

    it('respects showButton: false and showStatus: false', () => {
      render(Input, {
        props: {
          'aria-label': 'Title',
          dictation: { showButton: false, showStatus: false },
        },
      });
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });
  });

  describe('inserting transcribed text at caret', () => {
    it('inserts final speech into Input at caret and fires input event', async () => {
      const mock = createMockSource();
      const onInput = vi.fn();
      const onText = vi.fn();
      render(Input, {
        props: {
          'aria-label': 'Summary',
          value: 'Hello world',
          oninput: onInput,
          dictation: {
            source: mock.provider,
            beep: false,
            requestMicrophone: false,
            onText,
          },
        },
      });

      const input = screen.getByRole<HTMLInputElement>('textbox', {
        name: 'Summary',
      });
      input.focus();
      input.setSelectionRange(5, 5);

      await userEvent.click(
        screen.getByRole('button', { name: 'Speak instead of typing' }),
      );
      await vi.waitFor(() => expect(mock.start).toHaveBeenCalledTimes(1));

      mock.emitResult('kind', false);
      flushSync();
      expect(screen.getByRole('status')).toHaveTextContent('kind');

      mock.emitResult('kind', true);
      flushSync();

      expect(input.value).toBe('Hello kind world');
      expect(onInput).toHaveBeenCalled();
      expect(onText).toHaveBeenCalledWith('kind');
    });

    it('inserts final speech into Textarea and supports MediaRecorder transcribeUrl fallback', async () => {
      const fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ text: 'dictated from fallback' }),
      })) as unknown as typeof fetch;

      render(Textarea, {
        props: {
          'aria-label': 'Answer',
          dictation: {
            source: null,
            transcribeUrl: '/api/transcribe',
            transcribeHttpOptions: { fetch: fetchMock },
            capture: createMockCapture(),
            beep: false,
            requestMicrophone: false,
          },
        },
      });

      const textarea = screen.getByRole<HTMLTextAreaElement>('textbox', {
        name: 'Answer',
      });
      await userEvent.click(
        screen.getByRole('button', { name: 'Speak instead of typing' }),
      );
      await vi.waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Stop listening' }),
        ).toBeInTheDocument(),
      );

      await userEvent.click(
        screen.getByRole('button', { name: 'Stop listening' }),
      );
      await vi.waitFor(() =>
        expect(textarea.value).toBe('dictated from fallback'),
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('hold-to-speak (use:longPress)', () => {
    it('starts on hold and stops on release by default (release-to-stop)', async () => {
      vi.useFakeTimers();
      const mock = createMockSource();
      render(Textarea, {
        props: {
          'aria-label': 'Notes',
          dictation: {
            source: mock.provider,
            beep: false,
            requestMicrophone: false,
            longPressDelay: 400,
          },
        },
      });

      const textarea = screen.getByRole('textbox', { name: 'Notes' });
      textarea.dispatchEvent(
        pointerEvent('pointerdown', { clientX: 20, clientY: 20 }),
      );
      await vi.advanceTimersByTimeAsync(400);
      expect(mock.start).toHaveBeenCalledTimes(1);
      expect(mock.stop).not.toHaveBeenCalled();

      window.dispatchEvent(
        pointerEvent('pointerup', { clientX: 20, clientY: 20 }),
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(mock.stop).toHaveBeenCalledTimes(1);
    });

    it.each([
      false,
      true,
    ])('leaves a hold during stopping to the field (click and selection) with protectDraft=%s', async (protectDraft) => {
      vi.useFakeTimers();
      const mock = createMockSource();
      // The source never confirms the stop, so the session stays `stopping`.
      mock.stop.mockImplementation(async () => {});
      render(Input, {
        props: {
          'aria-label': 'Title',
          dictation: {
            source: mock.provider,
            beep: false,
            requestMicrophone: false,
            longPressDelay: 400,
            protectDraft,
          },
        },
      });
      const input = screen.getByRole('textbox', { name: 'Title' });
      const clicked = vi.fn();
      input.addEventListener('click', clicked);

      input.dispatchEvent(pointerEvent('pointerdown'));
      await vi.advanceTimersByTimeAsync(400);
      expect(mock.start).toHaveBeenCalledTimes(1);
      window.dispatchEvent(pointerEvent('pointerup'));
      await vi.advanceTimersByTimeAsync(0);
      expect(mock.stop).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(500);

      // Second hold while the first session is still stopping.
      input.dispatchEvent(pointerEvent('pointerdown'));
      await vi.advanceTimersByTimeAsync(400);
      window.dispatchEvent(pointerEvent('pointerup'));
      input.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(mock.start).toHaveBeenCalledTimes(1);
      expect(clicked).toHaveBeenCalledTimes(1);
    });

    it('cancels hold-to-speak when dragging beyond 10px move tolerance', async () => {
      vi.useFakeTimers();
      const mock = createMockSource();
      render(Input, {
        props: {
          'aria-label': 'Title',
          dictation: {
            source: mock.provider,
            beep: false,
            requestMicrophone: false,
            longPressDelay: 400,
          },
        },
      });

      const input = screen.getByRole('textbox', { name: 'Title' });
      input.dispatchEvent(
        pointerEvent('pointerdown', { clientX: 20, clientY: 20 }),
      );
      window.dispatchEvent(
        pointerEvent('pointermove', { clientX: 35, clientY: 20 }),
      );
      vi.advanceTimersByTime(500);
      await Promise.resolve();
      expect(mock.start).not.toHaveBeenCalled();
    });

    it('keeps listening after release when longPressBehavior is hold-to-start', async () => {
      vi.useFakeTimers();
      const mock = createMockSource();
      render(Input, {
        props: {
          'aria-label': 'Title',
          dictation: {
            source: mock.provider,
            beep: false,
            requestMicrophone: false,
            longPressDelay: 400,
            longPressBehavior: 'hold-to-start',
          },
        },
      });

      const input = screen.getByRole('textbox', { name: 'Title' });
      input.dispatchEvent(
        pointerEvent('pointerdown', { clientX: 20, clientY: 20 }),
      );
      await vi.advanceTimersByTimeAsync(400);
      expect(mock.start).toHaveBeenCalledTimes(1);

      window.dispatchEvent(
        pointerEvent('pointerup', { clientX: 20, clientY: 20 }),
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(mock.stop).not.toHaveBeenCalled();
    });

    it('disables button and ignores hold-to-speak when field is disabled or readonly', async () => {
      vi.useFakeTimers();
      const mock = createMockSource();
      render(Input, {
        props: {
          'aria-label': 'Locked',
          readonly: true,
          dictation: {
            source: mock.provider,
            beep: false,
            requestMicrophone: false,
            longPressDelay: 300,
          },
        },
      });

      expect(
        screen.getByRole('button', { name: 'Speak instead of typing' }),
      ).toBeDisabled();
      const input = screen.getByRole('textbox', { name: 'Locked' });
      input.dispatchEvent(pointerEvent('pointerdown'));
      vi.advanceTimersByTime(400);
      await Promise.resolve();
      expect(mock.start).not.toHaveBeenCalled();
    });
  });

  describe('Escape coordination and unmount cleanup', () => {
    it('stops dictation on Escape without bubbling to parent modal listeners, but bubbles when idle', async () => {
      const mock = createMockSource();
      const parentKeydown = vi.fn();
      const userKeydown = vi.fn();
      const host = document.createElement('div');
      host.addEventListener('keydown', parentKeydown);
      document.body.appendChild(host);

      try {
        render(Textarea, {
          target: host,
          props: {
            'aria-label': 'Answer',
            onkeydown: userKeydown,
            dictation: {
              source: mock.provider,
              beep: false,
              requestMicrophone: false,
            },
          },
        });

        const textarea = screen.getByRole('textbox', { name: 'Answer' });

        // Idle: Escape bubbles normally to both consumer and parent modal.
        await fireEvent.keyDown(textarea, { key: 'Escape' });
        expect(userKeydown).toHaveBeenCalledTimes(1);
        expect(parentKeydown).toHaveBeenCalledTimes(1);

        // Start dictating.
        await userEvent.click(
          screen.getByRole('button', { name: 'Speak instead of typing' }),
        );
        await vi.waitFor(() => expect(mock.start).toHaveBeenCalledTimes(1));

        // Active: Escape stops dictation and does NOT bubble or call userKeydown.
        await fireEvent.keyDown(textarea, { key: 'Escape' });
        await vi.waitFor(() => expect(mock.stop).toHaveBeenCalledTimes(1));
        expect(userKeydown).toHaveBeenCalledTimes(1);
        expect(parentKeydown).toHaveBeenCalledTimes(1);

        // Active with focus on DictationButton: Escape also stops without bubbling.
        const micButton = screen.getByRole('button', {
          name: 'Speak instead of typing',
        });
        await userEvent.click(micButton);
        await vi.waitFor(() => expect(mock.start).toHaveBeenCalledTimes(2));
        await fireEvent.keyDown(micButton, { key: 'Escape' });
        await vi.waitFor(() => expect(mock.stop).toHaveBeenCalledTimes(2));
        expect(parentKeydown).toHaveBeenCalledTimes(1);
      } finally {
        host.removeEventListener('keydown', parentKeydown);
        host.remove();
      }
    });

    it('disposes active dictation cleanly on unmount', async () => {
      const mock = createMockSource();
      const { unmount, component } = render(Input, {
        props: {
          'aria-label': 'Notes',
          dictation: {
            source: mock.provider,
            beep: false,
            requestMicrophone: false,
          },
        },
      });

      const dictation = component.getDictation();
      expect(dictation).not.toBeNull();

      await userEvent.click(
        screen.getByRole('button', { name: 'Speak instead of typing' }),
      );
      await vi.waitFor(() => expect(dictation?.state).toBe('listening'));

      unmount();
      expect(mock.stop).toHaveBeenCalledTimes(1);
      expect(dictation?.state).toBe('idle');
    });
  });

  describe('edge cases', () => {
    it('preserves an intentional 0/0 caret position when activating dictation via the mic button', async () => {
      const mock = createMockSource();
      render(Input, {
        props: {
          'aria-label': 'Greeting',
          value: 'world',
          dictation: {
            source: mock.provider,
            beep: false,
            requestMicrophone: false,
          },
        },
      });

      const input = screen.getByRole('textbox', {
        name: 'Greeting',
      }) as HTMLInputElement;
      input.focus();
      input.setSelectionRange(0, 0);
      await fireEvent.select(input);

      // Clicking the mic button moves focus away from the input
      const micButton = screen.getByRole('button', {
        name: 'Speak instead of typing',
      });
      await userEvent.click(micButton);
      await vi.waitFor(() => expect(mock.start).toHaveBeenCalledTimes(1));

      mock.emitResult('hello', true);
      expect(input.value).toBe('hello world');
      expect(document.activeElement).toBe(micButton);
    });

    it('discards stale saved selection if the bound value is replaced while unfocused', async () => {
      const mock = createMockSource();
      const { rerender } = render(Input, {
        props: {
          'aria-label': 'Subject',
          value: 'original text',
          dictation: {
            source: mock.provider,
            beep: false,
            requestMicrophone: false,
          },
        },
      });

      const input = screen.getByRole('textbox', {
        name: 'Subject',
      }) as HTMLInputElement;
      input.focus();
      input.setSelectionRange(0, 8);
      await fireEvent.select(input);

      const micButton = screen.getByRole('button', {
        name: 'Speak instead of typing',
      });
      await userEvent.click(micButton);
      await vi.waitFor(() => expect(mock.start).toHaveBeenCalledTimes(1));

      // Programmatically replace value while unfocused
      await rerender({
        'aria-label': 'Subject',
        value: 'replacement',
        dictation: {
          source: mock.provider,
          beep: false,
          requestMicrophone: false,
        },
      });

      mock.emitResult('added', true);
      expect(input.value).toBe('replacement added');
    });

    it('does not enable dictation on non-selection input types like number or email', () => {
      const { rerender } = render(Input, {
        props: {
          'aria-label': 'Quantity',
          type: 'number',
          value: 42,
          dictation: true,
        },
      });

      expect(
        screen.queryByRole('button', { name: 'Speak instead of typing' }),
      ).not.toBeInTheDocument();
      const input = screen.getByRole('spinbutton', {
        name: 'Quantity',
      }) as HTMLInputElement;
      expect(input.value).toBe('42');

      rerender({
        'aria-label': 'Email',
        type: 'email',
        value: 'user@example.com',
        dictation: true,
      });
      expect(
        screen.queryByRole('button', { name: 'Speak instead of typing' }),
      ).not.toBeInTheDocument();
    });

    it('switches to a new speech source provider across sessions', async () => {
      const first = createMockSource();
      const second = createMockSource();
      const { rerender } = render(Input, {
        props: {
          'aria-label': 'Summary',
          dictation: {
            source: first.provider,
            beep: false,
            requestMicrophone: false,
          },
        },
      });

      const micButton = screen.getByRole('button', {
        name: 'Speak instead of typing',
      });
      await userEvent.click(micButton);
      await vi.waitFor(() => expect(first.start).toHaveBeenCalledTimes(1));
      await userEvent.click(micButton);
      await vi.waitFor(() => expect(first.stop).toHaveBeenCalledTimes(1));

      await rerender({
        'aria-label': 'Summary',
        dictation: {
          source: second.provider,
          beep: false,
          requestMicrophone: false,
        },
      });

      await userEvent.click(
        screen.getByRole('button', { name: 'Speak instead of typing' }),
      );
      await vi.waitFor(() => expect(second.start).toHaveBeenCalledTimes(1));
      expect(first.start).toHaveBeenCalledTimes(1);
    });

    it('stops a release-to-stop hold-to-speak session when holdToSpeak is disabled mid-gesture', async () => {
      vi.useFakeTimers();
      const mock = createMockSource();
      const { rerender } = render(Input, {
        props: {
          'aria-label': 'Quick note',
          dictation: {
            source: mock.provider,
            beep: false,
            requestMicrophone: false,
            longPressDelay: 300,
            holdToSpeak: true,
          },
        },
      });

      const input = screen.getByRole('textbox', { name: 'Quick note' });
      input.dispatchEvent(
        pointerEvent('pointerdown', { clientX: 20, clientY: 20 }),
      );
      await vi.advanceTimersByTimeAsync(300);
      expect(mock.start).toHaveBeenCalledTimes(1);

      await rerender({
        'aria-label': 'Quick note',
        dictation: {
          source: mock.provider,
          beep: false,
          requestMicrophone: false,
          longPressDelay: 300,
          holdToSpeak: false,
          longPressBehavior: 'hold-to-start',
        },
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(mock.stop).toHaveBeenCalledTimes(1);
    });
  });
});
