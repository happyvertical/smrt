import { describe, expect, it, vi } from 'vitest';
import { collectVoiceReply, createAssistantVoice } from './voice.js';

function harness({ ready = 'available', local = true, userAgent = '' } = {}) {
  let active: Recognition | undefined;
  class Recognition {
    static available = vi.fn(async () => ready);
    #local = false;
    get processLocally() {
      return this.#local;
    }
    set processLocally(value: boolean) {
      this.#local = value;
    }
    lang = '';
    onresult:
      | ((event: {
          results: ArrayLike<ArrayLike<{ transcript: string }>>;
        }) => void)
      | null = null;
    onerror: ((event: { error: string }) => void) | null = null;
    onend: (() => void) | null = null;
    start = vi.fn(() => {
      active = this;
    });
    abort = vi.fn();
  }
  const remote = { lang: 'en-US', localService: false, default: true };
  const offline = { lang: 'en-US', localService: true };
  const synthesis = Object.assign(new EventTarget(), {
    getVoices: vi.fn(() => (local ? [remote, offline] : [remote])),
    cancel: vi.fn(),
    speak: vi.fn(),
  });
  class Utterance {
    constructor(readonly text: string) {}
  }
  const browser = {
    speechSynthesis: synthesis as unknown as SpeechSynthesis,
    SpeechRecognition: Recognition,
    navigator: { userAgent },
    SpeechSynthesisUtterance: Utterance as typeof SpeechSynthesisUtterance,
  };
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const update = vi.fn();
  const insertDraft = vi.fn();
  const create = (id = 'owner') =>
    createAssistantVoice(browser, 'en-US', storage, id, update, insertDraft);
  return {
    active: () => active,
    Recognition,
    offline,
    create,
    synthesis,
    storage,
    update,
    insertDraft,
  };
}

describe('assistant voice', () => {
  it('never asks an Android WebView for on-device dictation', async () => {
    const h = harness({
      userAgent:
        'Mozilla/5.0 (Linux; Android 15; SM-G998U1; wv) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36',
    });
    const voice = h.create();
    await Promise.resolve();
    expect(h.Recognition.available).not.toHaveBeenCalled();
    expect(h.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        dictation: 'unavailable',
        dictationReason: 'browser',
      }),
    );
    voice.destroy();
  });

  it('defaults off, persists per owner, and never plays or starts capture on setup', () => {
    const h = harness();
    const voice = h.create();
    expect(voice.beginReply()).toBeUndefined();
    voice.togglePlayback();
    expect(h.storage.getItem('smrt-app-shell:speak-replies:owner')).toBe('1');
    voice.destroy();
    const reopened = h.create();
    expect(reopened.beginReply()).toBeTypeOf('function');
    expect(h.create('someone-else').beginReply()).toBeUndefined();
    expect(h.synthesis.speak).not.toHaveBeenCalled();
    expect(h.synthesis.cancel).not.toHaveBeenCalled();
    expect(h.active()).toBeUndefined();
  });

  it('requires an explicit local voice and cancels or invalidates pending playback', () => {
    const h = harness();
    const voice = h.create();
    voice.togglePlayback();
    const pending = voice.beginReply();
    pending?.('A reply');
    expect(h.synthesis.speak).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        text: 'A reply',
        voice: h.offline,
      }),
    );
    voice.togglePlayback();
    expect(h.synthesis.cancel).toHaveBeenCalledOnce();
    voice.togglePlayback();
    const beforeNavigation = voice.beginReply();
    voice.cancel();
    beforeNavigation?.('Old page');
    pending?.('Old settings');
    expect(h.synthesis.speak).toHaveBeenCalledOnce();

    const remoteOnly = harness({ local: false });
    const unavailable = remoteOnly.create();
    unavailable.togglePlayback();
    expect(unavailable.beginReply()).toBeUndefined();
    expect(remoteOnly.synthesis.speak).not.toHaveBeenCalled();
  });

  it.each([
    'unavailable',
    'downloadable',
    'downloading',
    'unknown',
  ])('leaves capture off when local capability is %s', async (ready) => {
    const h = harness({ ready });
    const voice = h.create();
    await Promise.resolve();
    voice.toggleDictation();
    expect(h.Recognition.available).toHaveBeenCalledExactlyOnceWith({
      langs: ['en-US'],
      processLocally: true,
      quality: 'dictation',
    });
    expect(h.active()).toBeUndefined();
  });

  it('captures only after clicking, inserts draft text, stops and ignores late results', async () => {
    const h = harness();
    const voice = h.create();
    await Promise.resolve();
    expect(h.active()).toBeUndefined();
    voice.toggleDictation();
    const active = h.active();
    expect(active?.processLocally).toBe(true);
    expect(active?.lang).toBe('en-US');
    active?.onresult?.({ results: [[{ transcript: ' One invoice ' }]] });
    expect(h.insertDraft).toHaveBeenCalledExactlyOnceWith('One invoice');
    voice.toggleDictation();
    expect(active?.abort).toHaveBeenCalledOnce();
    active?.onresult?.({ results: [[{ transcript: 'discard' }]] });
    expect(h.insertDraft).toHaveBeenCalledOnce();
    expect(voice.beginReply()).toBeUndefined();
  });

  it('stops capture when the page is hidden or closed, and only then', async () => {
    const page = Object.assign(new EventTarget(), {
      visibilityState: 'visible',
    });
    const frame = new EventTarget();
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', frame);
    try {
      const h = harness();
      const voice = h.create();
      await Promise.resolve();
      for (const leave of [
        () => {
          page.visibilityState = 'hidden';
          page.dispatchEvent(new Event('visibilitychange'));
        },
        () => frame.dispatchEvent(new Event('pagehide')),
      ]) {
        page.visibilityState = 'visible';
        voice.toggleDictation();
        const active = h.active();
        page.dispatchEvent(new Event('visibilitychange'));
        expect(active?.abort).not.toHaveBeenCalled();
        leave();
        expect(active?.abort).toHaveBeenCalledOnce();
        active?.onresult?.({ results: [[{ transcript: 'late' }]] });
        expect(h.insertDraft).not.toHaveBeenCalled();
        expect(h.update).toHaveBeenLastCalledWith(
          expect.objectContaining({ dictation: 'off' }),
        );
      }
      // Nothing is left listening to the page.
      voice.destroy();
      h.update.mockClear();
      page.dispatchEvent(new Event('visibilitychange'));
      frame.dispatchEvent(new Event('pagehide'));
      expect(h.update).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('never queries on-device speech in an automated browser', async () => {
    const h = harness();
    vi.stubGlobal('navigator', { webdriver: true });
    try {
      h.create();
      await Promise.resolve();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(h.Recognition.available).not.toHaveBeenCalled();
    expect(h.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ dictation: 'unavailable' }),
    );
  });

  it('shows microphone denial without a retry or remote fallback', async () => {
    const h = harness();
    const voice = h.create();
    await Promise.resolve();
    voice.toggleDictation();
    const active = h.active();
    active?.onerror?.({ error: 'not-allowed' });
    active?.onend?.();
    voice.toggleDictation();
    expect(h.active()).toBe(active);
    expect(active?.start).toHaveBeenCalledOnce();
    expect(h.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        dictationReason: 'permission',
        dictation: 'unavailable',
        playback: 'off',
      }),
    );
  });

  it('reads only the final public text, once the stream completes', () => {
    const speak = vi.fn();
    const reply = collectVoiceReply(speak);
    reply.event({ type: 'text', delta: 'Intermediate text' });
    reply.event({
      type: 'tool_call',
      id: 'step',
      name: 'lookup',
      args: '{"private":"data"}',
    });
    reply.event({ type: 'text', delta: 'Three ' });
    reply.event({ type: 'text', delta: 'invoices.' });
    reply.event({ type: 'changes_block' });
    expect(speak).not.toHaveBeenCalled();
    reply.event({ type: 'done', stop: 'complete' });
    reply.finish();
    reply.finish();
    expect(speak).toHaveBeenCalledExactlyOnceWith('Three invoices.');
    for (const stop of ['aborted', 'waiting', 'max_tokens'] as const) {
      const partial = collectVoiceReply(speak);
      partial.event({ type: 'text', delta: 'Partial' });
      partial.event({ type: 'done', stop });
      partial.finish();
    }
    expect(speak).toHaveBeenCalledOnce();
  });
});
