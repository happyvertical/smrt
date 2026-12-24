import { describe, expect, it, vi } from 'vitest';
import { createReplyPlayback } from '../reply-playback.js';

const network = { lang: 'en-US', localService: false, default: true };
const novelty = { lang: 'en-US', localService: true, default: false };
const own = { lang: 'en-GB', localService: true, default: true };
const spanish = { lang: 'es-MX', localService: true, default: false };

function harness(voices: object[] = [network, novelty, own, spanish]) {
  const spoken: Array<Record<string, unknown> & { onend?: () => void }> = [];
  const synthesis = Object.assign(new EventTarget(), {
    getVoices: vi.fn(() => voices),
    speak: vi.fn((utterance: (typeof spoken)[number]) => {
      spoken.push(utterance);
    }),
    cancel: vi.fn(),
  });
  class Utterance {
    constructor(readonly text: string) {}
  }
  const values = new Map<string, string>();
  const onchange = vi.fn();
  const create = (language = 'en-US') =>
    createReplyPlayback({
      browser: {
        speechSynthesis: synthesis as unknown as SpeechSynthesis,
        SpeechSynthesisUtterance:
          Utterance as unknown as typeof SpeechSynthesisUtterance,
      },
      language,
      storage: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => void values.set(key, value),
      },
      preference: 'speak',
      onchange,
    });
  return { create, synthesis, spoken, values, onchange, voices };
}

describe('reply playback', () => {
  it('leaves the speech API alone until connected, even when turned on before', () => {
    const h = harness();
    h.values.set('speak', '1');
    const playback = h.create();
    expect(playback.status).toBe('unavailable');
    playback.beginReply()?.('Nothing can read this yet');
    playback.stop();
    expect(h.spoken).toEqual([]);
    expect(h.synthesis.getVoices).not.toHaveBeenCalled();
    expect(h.synthesis.cancel).not.toHaveBeenCalled();
    playback.connect();
    expect(playback.status).toBe('on');
  });

  it('reads a reply asked for before the browser had listed its voices', () => {
    const h = harness();
    h.values.set('speak', '1');
    const known = h.voices.splice(0);
    const playback = h.create();
    playback.connect();
    const read = playback.beginReply();
    h.voices.push(...known);
    read?.('Three left.');
    expect(h.spoken).toHaveLength(1);
  });

  it('is off at first and remembers the choice', () => {
    const h = harness();
    const playback = h.create();
    playback.connect();
    expect(playback.status).toBe('off');
    expect(playback.beginReply()).toBeUndefined();
    playback.toggle();
    expect(h.values.get('speak')).toBe('1');
    const later = h.create();
    later.connect();
    expect(later.status).toBe('on');
  });

  it('is unavailable with only network voices, or none for the language', () => {
    for (const voices of [[network], [], [spanish]]) {
      const h = harness(voices);
      const playback = h.create();
      playback.connect();
      playback.toggle();
      expect(playback.status).toBe('unavailable');
      expect(playback.beginReply()).toBeUndefined();
      expect(h.values.size).toBe(0);
    }
  });

  it('notices a voice that arrives later', () => {
    const h = harness([]);
    const playback = h.create();
    playback.connect();
    h.voices.push(own);
    h.synthesis.dispatchEvent(new Event('voiceschanged'));
    expect(h.onchange).toHaveBeenCalledTimes(2);
    expect(playback.status).toBe('off');
  });

  it('reads with the person’s own default voice, in the page’s language', () => {
    for (const [language, voice] of [
      ['en-US', own],
      ['es', spanish],
    ] as const) {
      const h = harness();
      const playback = h.create(language);
      playback.connect();
      playback.toggle();
      playback.beginReply()?.('Three invoices.');
      expect(h.spoken).toHaveLength(1);
      expect(h.spoken[0]).toMatchObject({
        text: 'Three invoices.',
        voice,
        lang: voice.lang,
      });
      expect(playback.speaking).toBe(true);
      h.spoken[0].onend?.();
      expect(playback.speaking).toBe(false);
    }
  });

  it('stops reading, and drops a reply still on its way', () => {
    const h = harness();
    const playback = h.create();
    playback.connect();
    playback.toggle();
    const pending = playback.beginReply();
    playback.stop();
    pending?.('Too late');
    expect(h.synthesis.speak).not.toHaveBeenCalled();
    playback.beginReply()?.('Now');
    playback.toggle();
    expect(h.synthesis.cancel).toHaveBeenCalledOnce();
    expect(playback.speaking).toBe(false);
    playback.toggle();
    playback.beginReply()?.('Again');
    playback.destroy();
    expect(h.synthesis.cancel).toHaveBeenCalledTimes(2);
  });
});
