import { page as route } from '$app/state';
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const kit = vi.hoisted(() => ({ invalidateAll: vi.fn(async () => {}) }));
vi.mock('$app/navigation', async (original) => ({
  ...(await original<object>()),
  invalidateAll: kit.invalidateAll,
}));

import Harness from './LayoutReloadHarness.svelte';

// The real layout, shell and assistant. Only the network, the browser's voices
// and SvelteKit's own reload are stand-ins.
const KEY = 'smrt-assistant:speak-replies';
const reload = (locale = 'en') => ({
  i18n: { locale, messages: {} },
  direction: 'ltr',
  accentCss: '',
  productName: null,
  languageConfiguration: { enabledLocales: ['en'] },
  session: { authenticated: true, user: { id: 'owner', name: 'Owner' } },
  assistantIntroduction: { lists: [], actions: [], configured: true },
  cookbookApp: {
    cookbook: { schemaVersion: 1, recipes: [], features: [], policies: [] },
    catalog: { recipes: [], models: [] },
  },
});
const message = (id: string, threadId: string, role: string, content: string) => ({
  id,
  threadId,
  role,
  content,
  createdAt: new Date(0).toISOString(),
});
const spoken: string[] = [];
let voices: object[];
let speech: EventTarget & { getVoices: unknown; speak: unknown };
let replies: Array<(text: string) => void>;

beforeEach(() => {
  localStorage.clear();
  // The assistant's pane is open.
  (route as { url: URL }).url = new URL('http://localhost/?assistant=1');
  spoken.length = 0;
  replies = [];
  voices = ['en-US', 'es-ES'].map((lang) => ({
    lang,
    localService: true,
    default: true,
  }));
  speech = Object.assign(new EventTarget(), {
    getVoices: vi.fn(() => voices),
    speak: vi.fn((utterance: { text: string }) => spoken.push(utterance.text)),
    cancel: vi.fn(),
  });
  vi.stubGlobal('matchMedia', () =>
    Object.assign(new EventTarget(), { matches: true }),
  );
  vi.stubGlobal('speechSynthesis', speech);
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      constructor(readonly text: string) {}
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = new URL(input, 'http://localhost').pathname;
      const thread = path.match(/threads\/(\w+)\/messages$/)?.[1];
      if (thread && init?.method === 'POST') {
        const { content } = JSON.parse(String(init.body));
        const sent = replies.length + 1;
        const text = await new Promise<string>((done) => replies.push(done));
        return Response.json({
          inProgress: false,
          userMessage: message(`u${sent}`, thread, 'user', content),
          assistantMessage: message(`a${sent}`, thread, 'assistant', text),
        });
      }
      if (thread)
        return Response.json({
          items: [message(`old-${thread}`, thread, 'assistant', `Earlier in ${thread}`)],
        });
      if (path.endsWith('/threads'))
        return Response.json({
          items: ['stock', 'sales'].map((id) => ({
            id,
            title: id,
            isResolved: false,
            messageCount: 1,
          })),
        });
      return Response.json({ approvals: [], models: [] });
    }),
  );
});
let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const waitFor = vi.waitFor;
/** The first match on screen; waits for it. */
const find = <T extends Element = HTMLElement>(selector: string, text = '') =>
  waitFor(() => {
    const found = [...document.querySelectorAll<T>(selector)].find((item) =>
      (item.textContent ?? '').includes(text),
    );
    if (!found) throw new Error(`Not on screen: ${selector} ${text}`);
    return found;
  });
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const composer = () =>
  find<HTMLTextAreaElement>('[data-smrt-component="AssistantComposer"] textarea');
const type = async (value: string) => {
  const box = await composer();
  box.value = value;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  return box;
};

async function open() {
  const target = document.createElement('div');
  document.body.append(target);
  const page = mount(Harness, { target, props: { data: reload() } });
  close = () => unmount(page);
  const again = async (locale?: string) => {
    page.reload(reload(locale));
    flushSync();
    await tick();
  };
  kit.invalidateAll.mockImplementation(() => again());
  return {
    reload: again,
    async thread(id: string) {
      (await find('.smrt-assistant-dock__root button', id)).click();
      await find('p, span, div', `Earlier in ${id}`);
    },
    async ask() {
      const sent = replies.length;
      const box = await type('How many?');
      box.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
      await waitFor(() => expect(replies).toHaveLength(sent + 1));
      return replies[sent];
    },
  };
}
const voiceSwitch = '.smrt-onboarding-assistant__voice [role="switch"], .smrt-onboarding-assistant__voice input';

it('speaks a reply once when the page data reloads before and as it arrives', async () => {
  localStorage.setItem(KEY, '1');
  const app = await open();
  await app.thread('stock');
  const answer = await app.ask();
  await app.reload();
  // A new language reads it in that language's voice.
  await app.reload('es');
  await app.reload();
  answer('Three left.');
  await waitFor(() => expect(spoken).toEqual(['Three left.']));
  await app.reload();
  await settle();
  expect(spoken).toEqual(['Three left.']);
});

it('never speaks a reply asked for before it was turned on, or left for another conversation', async () => {
  const app = await open();
  await app.thread('stock');
  const early = await app.ask();
  (await find(voiceSwitch)).click();
  await app.reload();
  early('Asked too early.');
  await find('p', 'Asked too early.');
  const left = await app.ask();
  await app.thread('sales');
  await app.reload();
  left('In the other conversation.');
  await settle();
  expect(spoken).toEqual([]);
  const here = await app.ask();
  here('In this one.');
  await waitFor(() => expect(spoken).toEqual(['In this one.']));
});

it('offers the switch without a click, once voices are known, and starts no recogniser', async () => {
  const recognition = Object.assign(vi.fn(), { available: vi.fn() });
  vi.stubGlobal('SpeechRecognition', recognition);
  vi.stubGlobal('webkitSpeechRecognition', recognition);
  const known = voices;
  voices = [];
  await open();
  await find('.smrt-assistant-dock__root button', 'stock');
  expect(document.querySelector(voiceSwitch)).toBeNull();
  voices = known;
  speech.dispatchEvent(new Event('voiceschanged'));
  await find(voiceSwitch);
  expect(localStorage.getItem(KEY)).toBeNull();
  expect(recognition).not.toHaveBeenCalled();
  expect(recognition.available).not.toHaveBeenCalled();
  expect(speech.speak).not.toHaveBeenCalled();
});

it('keeps the composer, what is typed and the focus through a reload', async () => {
  const app = await open();
  await app.thread('stock');
  const box = await type('Half a thought');
  box.focus();
  await app.reload();
  await settle();
  expect(await composer()).toBe(box);
  expect(box.value).toBe('Half a thought');
  expect(document.activeElement).toBe(box);
});
