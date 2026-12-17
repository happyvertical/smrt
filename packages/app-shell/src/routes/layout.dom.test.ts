// The shell's layout, mounted: left sidebar | chat | content, the footer
// controls and user menu, plugin mode and phone width. Runs under
// vitest.dom.config.ts (jsdom).
import { readFileSync } from 'node:fs';
import { buildI18nSnapshot } from '@happyvertical/smrt-svelte/i18n/server';
import { createRawSnippet, mount, tick, unmount } from 'svelte';
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { applicationCatalog } from '../i18n/application.js';
import {
  ASSISTANT_KICKOFF_KEY,
  ASSISTANT_OPEN_EVENT,
  requestAssistantKickoff,
} from '../lib/ui/layout.ts';
import { loadRecords } from '../lib/ui/load.ts';
import type { Description } from '../lib/ui/types.ts';
import { page } from '../test/app-state.ts';
import ContextHelpLayoutHarness from '../test/ContextHelpLayoutHarness.svelte';
import { card, changes, noChanges } from '../test/changes-fixtures.ts';
import {
  description as draftDescription,
  draftInfo,
} from '../test/draft-fixtures.ts';
import { layoutState } from '../test/layout-state.svelte.ts';
import PageColumnFixture from '../test/page-column-fixture.svelte';
import { report } from '../test/report-fixtures.ts';
import Layout from './+layout.svelte';

const navigation = vi.hoisted(() => ({
  goto: vi.fn(async () => {}),
  beforeNavigate: vi.fn<(cancel: () => void) => void>(),
  invalidate: vi.fn(async () => {}),
  invalidateAll: vi.fn(async () => {}),
}));
vi.mock('$app/navigation', () => navigation);

let container: HTMLDivElement;
let component: ReturnType<typeof mount> | undefined;
let phone = false;

const OPEN_KEY = 'smrt-app-shell:assistant-open:owner-1';
const LAYOUT_KEY = 'smrt-app-shell:layout:owner-1';

function data(overrides: Record<string, unknown> = {}) {
  return {
    session: {
      authenticated: true,
      user: { id: 'owner-1', email: 'will@example.com', name: 'Will' },
    },
    description: {
      ...draftDescription('live'),
      draft: null,
      frozen: false,
      pendingApprovals: 2,
    } as Description,
    embedded: false,
    onboardingComplete: true,
    appearance: { preset: 'smrt', colorScheme: 'system', saved: false },
    ...overrides,
  };
}

beforeEach(() => {
  phone = false;
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.removeItem(ASSISTANT_KICKOFF_KEY);
  page.url = new URL('http://localhost/');
  page.route = { id: '/' };
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      if (query.includes('prefers-reduced-motion')) return false;
      return /max-width:\s*48rem/.test(query) ? phone : false;
    },
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  // jsdom has no ResizeObserver; the toast viewport measures its anchor with one.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // The panel asks the server about the assistant; a quiet answer is enough.
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/turn'))
        return Response.json({
          thread: { id: 'setup', title: 'App setup', updatedAt: '' },
          messages: [
            {
              id: '1',
              seq: 1,
              role: 'assistant',
              source: 'blank-setup',
              content: 'What would you like to build?',
            },
          ],
        });
      const body = url.includes('/status')
        ? { configured: true, engine: 'api', engineLabel: 'a test model' }
        : url.includes('/threads')
          ? { threads: [] }
          : { approvals: [] };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  if (component) unmount(component);
  component = undefined;
  vi.unstubAllGlobals();
  container.remove();
});

// Most tests exercise an owner who opened the sidebar and chat (saved
// choices); `fresh` renders a first-run owner with nothing saved.
async function render(layoutData = data(), { fresh = false } = {}) {
  if (!fresh) {
    if (localStorage.getItem(OPEN_KEY) === null)
      localStorage.setItem(OPEN_KEY, '1');
    if (localStorage.getItem(LAYOUT_KEY) === null)
      localStorage.setItem(
        LAYOUT_KEY,
        JSON.stringify({ panels: { left: 'expanded' } }),
      );
  }
  component = mount(Layout, {
    target: container,
    props: {
      data: layoutData,
      children: createRawSnippet(() => ({
        render: () => '<p data-testid="content">Home page</p>',
      })),
    } as never,
  });
  for (let i = 0; i < 6; i++) await tick();
}

const q = <T extends Element = HTMLElement>(selector: string) =>
  container.querySelector<T>(selector);

it.each([
  390, 800, 1380,
])('places one keyboard-accessible Help action in the page heading at %ipx', async (width) => {
  phone = width <= 768;
  component = mount(ContextHelpLayoutHarness, {
    target: container,
    props: { data: data(), heading: 'Inventory and sales' } as never,
  });
  await tick();

  const buttons = container.querySelectorAll<HTMLButtonElement>(
    'button[aria-label="Help with this page"]',
  );
  expect(buttons).toHaveLength(1);
  const trigger = buttons[0];
  expect(
    trigger.closest('.smrt-app-shell__head')?.querySelector('h1')?.textContent,
  ).toBe('Inventory and sales');
  expect(trigger.querySelector('svg circle')).not.toBeNull();
  expect(q('#smrt-admin-shell-header')).toBeNull();

  trigger.focus();
  trigger.click();
  await tick();
  const controls = trigger.getAttribute('aria-controls');
  const panel = controls ? document.getElementById(controls) : null;
  expect(panel?.hidden).toBe(false);
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(panel?.querySelector('h2')),
  );
  expect(fetch).toHaveBeenCalledWith(
    '/api/shell/help/context?view=home',
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }),
  );
  await tick();
  expect(panel?.hidden).toBe(true);
  expect(document.activeElement).toBe(trigger);
});

it('renders transaction print routes without app chrome or background fetches', async () => {
  page.url = new URL('http://localhost/m/Order/known-id/print');
  page.route = { id: '/m/[model]/[id]/print' };
  await render();

  expect(q('[data-testid="content"]')).not.toBeNull();
  expect(q('#smrt-admin-shell-main')).toBeNull();
  expect(q('[data-smrt-component="AssistantPanel"]')).toBeNull();
  expect(q('.smrt-app-shell-layout__skip')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

const panel = () => q('[data-testid="admin-shell-panel"]');
const footer = () => q('[data-slot="leftSidebar.footer"]');
const assistantToggle = () =>
  footer()?.querySelector<HTMLButtonElement>(
    'button[aria-label="Assistant"]',
  ) ?? null;
const voiceToggle = () =>
  footer()?.querySelector<HTMLButtonElement>(
    'button[aria-label^="Dictation unavailable"]',
  ) ?? null;
const trigger = () =>
  q<HTMLButtonElement>('.smrt-workspace-account-menu__trigger');
const menuItems = () => [
  ...container.querySelectorAll<HTMLElement>('[role="menuitem"]'),
];
const follows = (a: Element | null, b: Element | null) =>
  Boolean(
    a && b && a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING,
  );

describe('desktop layout', () => {
  it('applies the same page-column rule to Settings and the shell pages', async () => {
    component = mount(PageColumnFixture, {
      target: container,
      props: { data: data() } as never,
    });
    await tick();
    const peer = q('.smrt-app-shell__page');
    const settings = q('[data-smrt-component="ShellSettingsPage"]');

    // jsdom parses layered CSS but does not calculate page geometry.
    const stylesheet = document.createElement('style');
    stylesheet.textContent = readFileSync('src/lib/ui/ui.css', 'utf8');
    document.head.appendChild(stylesheet);
    try {
      const rules = [...(stylesheet.sheet?.cssRules ?? [])].flatMap((rule) =>
        'cssRules' in rule ? [...(rule as CSSGroupingRule).cssRules] : [],
      );
      const column = rules
        .filter((rule): rule is CSSStyleRule => 'selectorText' in rule)
        .find((rule) => rule.style.getPropertyValue('max-width') === '64rem');
      assert(column, 'The 64rem page column must be present');
      expect(peer?.matches(column.selectorText)).toBe(true);
      expect(settings?.matches(column.selectorText)).toBe(true);
    } finally {
      stylesheet.remove();
    }
  });

  it('shows the left sidebar, then the content, then the chat at the right', async () => {
    await render();
    const left = q('#smrt-admin-shell-left-panel');
    expect(follows(left, q('#smrt-admin-shell-main'))).toBe(true);
    expect(follows(q('#smrt-admin-shell-main'), panel())).toBe(true);
    expect(panel()?.getAttribute('hidden')).toBeNull();
    expect(panel()?.textContent).toContain('Assistant');
    expect(q('#assistant-input')).toBeTruthy();
    expect(q('[data-testid="content"]')).toBeTruthy();
  });

  it('lists only the person’s app in the sidebar', async () => {
    await render();
    const links = [
      ...container.querySelectorAll<HTMLAnchorElement>('.smrt-tenant-nav a'),
    ].map((a) => a.textContent?.trim());
    expect(links).toEqual(['Home', 'Customers']);
    expect(q('.smrt-tenant-nav a[href="/approvals"]')).toBeNull();
    expect(q('.smrt-tenant-nav a[href="/history"]')).toBeNull();
  });

  it('has no floating Assistant button and no bottom-left theme icon', async () => {
    await render();
    expect(q('.dock')).toBeNull();
    expect(q('.toggle')).toBeNull();
    // The only Assistant button is the pressed toggle in the sidebar footer.
    const buttons = [
      ...container.querySelectorAll<HTMLElement>(
        'button[aria-label="Assistant"]',
      ),
    ];
    expect(buttons).toHaveLength(1);
    expect(footer()?.contains(buttons[0])).toBe(true);
    expect(q('button[aria-label="Dark mode"]')).toBeNull();
    expect(document.body.classList.contains('assistant-open')).toBe(false);
  });

  it('puts voice, the assistant toggle and the user menu in the footer, top to bottom', async () => {
    await render();
    expect(voiceToggle()).toBeTruthy();
    expect(assistantToggle()).toBeTruthy();
    const playback =
      footer()?.querySelector('button[aria-label^="Speak replies"]') ?? null;
    expect(playback?.getAttribute('aria-disabled')).toBe('true');
    expect(follows(voiceToggle(), playback)).toBe(true);
    expect(follows(playback, assistantToggle())).toBe(true);
    expect(follows(assistantToggle(), trigger())).toBe(true);
    expect(footer()?.contains(trigger())).toBe(true);
  });

  it('shows voice as not available instead of an active control', async () => {
    await render();
    const voice = voiceToggle();
    expect(voice?.getAttribute('aria-disabled')).toBe('true');
    expect(voice?.getAttribute('aria-pressed')).toBeNull();
    expect(voice?.title).toBe(
      'Dictation unavailable: this browser does not support on-device dictation',
    );
    expect(voice?.getAttribute('aria-label')).toBe(voice?.title);
    voice?.click();
    await tick();
    expect(voice?.getAttribute('aria-pressed')).toBeNull();
  });

  it.each([
    [
      'downloadable',
      'Dictation unavailable: an on-device language pack is required',
    ],
    [
      'unavailable',
      'Dictation unavailable: on-device recognition is unavailable for this language',
    ],
  ])('gives the reported %s reason as an accessible name and tooltip', async (status, reason) => {
    class Recognition {
      static available = vi.fn(async () => status);
      get processLocally() {
        return false;
      }
    }
    vi.stubGlobal('SpeechRecognition', Recognition);
    await render();
    await vi.waitFor(() =>
      expect(voiceToggle()?.getAttribute('aria-label')).toBe(reason),
    );
    expect(voiceToggle()?.title).toBe(reason);
    expect(voiceToggle()?.getAttribute('aria-disabled')).toBe('true');
  });

  it('explains microphone permission denial after an explicit dictation click', async () => {
    class Recognition {
      static available = vi.fn(async () => 'available');
      onerror?: (event: { error: string }) => void;
      #local = false;
      get processLocally() {
        return this.#local;
      }
      set processLocally(value: boolean) {
        this.#local = value;
      }
      start() {
        this.onerror?.({ error: 'not-allowed' });
      }
    }
    vi.stubGlobal('SpeechRecognition', Recognition);
    await render();
    const dictate = () =>
      q<HTMLButtonElement>('button[aria-label="Dictate message"]');
    await vi.waitFor(() => expect(dictate()).toBeTruthy());
    dictate()?.click();
    await tick();
    const reason = 'Dictation unavailable: microphone access denied';
    expect(voiceToggle()?.getAttribute('aria-label')).toBe(reason);
    expect(voiceToggle()?.title).toBe(reason);
    expect(voiceToggle()?.getAttribute('aria-disabled')).toBe('true');
  });

  it.each([
    'navigation',
    'desktop close',
    'phone close',
  ] as const)('cancels a spoken reply on %s and remembers opt-in', async (exit) => {
    phone = exit === 'phone close';
    if (phone)
      localStorage.setItem('smrt-app-shell:speak-replies:owner-1', '1');
    const phoneAssistantToggle = () =>
      q<HTMLButtonElement>(
        '[data-testid="phone-bottom-bar"] [data-item="panel"]',
      );
    const local = { lang: 'en-US', localService: true };
    const speech = Object.assign(new EventTarget(), {
      getVoices: () => [local],
      speak: vi.fn(),
      cancel: vi.fn(),
    });
    vi.stubGlobal('speechSynthesis', speech);
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        constructor(readonly text: string) {}
      },
    );
    const oldFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://localhost').pathname;
        const thread = { id: 'saved', title: 'Saved thread', updatedAt: '' };
        if (url.endsWith('/threads'))
          return Response.json({ threads: [thread] });
        if (url.endsWith('/threads/saved'))
          return Response.json({
            thread,
            messages: [
              {
                id: 'first',
                seq: 1,
                role: 'assistant',
                content: 'Saved reply',
              },
            ],
          });
        if (url.includes('/turn'))
          return new Response(
            'event: turn\ndata: {"type":"text","delta":"New reply"}\n\nevent: turn\ndata: {"type":"done","stop":"complete"}\n\n',
          );
        return oldFetch(input, init);
      }),
    );
    const speakReplies = () =>
      q<HTMLButtonElement>('button[aria-label="Speak replies"]');
    await render();
    if (phone) phoneAssistantToggle()?.click();
    else {
      expect(speakReplies()?.getAttribute('aria-pressed')).toBe('false');
      expect(voiceToggle()?.getAttribute('aria-disabled')).toBe('true');
      speakReplies()?.click();
      await tick();
      expect(speakReplies()?.getAttribute('aria-pressed')).toBe('true');
    }
    await vi.waitFor(() =>
      expect(panel()?.textContent).toContain('Saved reply'),
    );
    expect(speech.speak).not.toHaveBeenCalled();
    const input = q<HTMLTextAreaElement>('#assistant-input');
    if (!input) throw new Error('Missing assistant composer');
    expect(input.placeholder).toBe('Ask the assistant');
    input.value = 'A question';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    input.form?.requestSubmit();
    await vi.waitFor(() =>
      expect(speech.speak).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ voice: local, text: 'New reply' }),
      ),
    );

    if (exit === 'navigation')
      navigation.beforeNavigate.mock.calls.at(-1)?.[0]();
    else if (phone) phoneAssistantToggle()?.click();
    else assistantToggle()?.click();
    await tick();
    expect(speech.cancel).toHaveBeenCalledOnce();
    if (!component) throw new Error('Missing mounted layout');
    await unmount(component);
    component = undefined;
    await render();
    if (phone) phoneAssistantToggle()?.click();
    else expect(speakReplies()?.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem('smrt-app-shell:speak-replies:owner-1')).toBe(
      '1',
    );
    await vi.waitFor(() =>
      expect(panel()?.textContent).toContain('Saved reply'),
    );
    expect(speech.speak).toHaveBeenCalledOnce();
  });

  it('stops dictation when closing the dock and ignores a late recognition result', async () => {
    let active: Recognition | undefined;
    class Recognition {
      static available = vi.fn(async () => 'available');
      onresult?: (event: { results: { transcript: string }[][] }) => void;
      #local = false;
      get processLocally() {
        return this.#local;
      }
      set processLocally(value: boolean) {
        this.#local = value;
      }
      start() {
        active = this;
      }
      abort = vi.fn();
    }
    vi.stubGlobal('SpeechRecognition', Recognition);
    await render();
    const dictate = () =>
      q<HTMLButtonElement>('button[aria-label="Dictate message"]');
    await vi.waitFor(() => expect(dictate()).toBeTruthy());
    dictate()?.click();
    await tick();
    expect(dictate()?.getAttribute('aria-pressed')).toBe('true');
    assistantToggle()?.click();
    await tick();
    expect(active?.abort).toHaveBeenCalledOnce();
    expect(dictate()?.getAttribute('aria-pressed')).toBe('false');
    active?.onresult?.({ results: [[{ transcript: 'Late text' }]] });
    expect(q<HTMLTextAreaElement>('#assistant-input')?.value).toBe('');
  });

  it('keeps a turn visible in chat but silent when it finishes after the dock closes', async () => {
    const speech = Object.assign(new EventTarget(), {
      getVoices: () => [{ lang: 'en-US', localService: true }],
      speak: vi.fn(),
      cancel: vi.fn(),
    });
    vi.stubGlobal('speechSynthesis', speech);
    vi.stubGlobal('SpeechSynthesisUtterance', class {});
    localStorage.setItem('smrt-app-shell:speak-replies:owner-1', '1');
    let complete: (() => void) | undefined;
    const oldFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (!String(input).includes('/turn')) return oldFetch(input, init);
        return new Response(
          new ReadableStream({
            start(controller) {
              complete = () => {
                const events =
                  'event: turn\ndata: {"type":"text","delta":"Completed while closed"}\n\nevent: turn\ndata: {"type":"done","stop":"complete"}\n\n';
                controller.enqueue(new TextEncoder().encode(events));
                controller.close();
              };
            },
          }),
        );
      }),
    );
    await render();
    const input = q<HTMLTextAreaElement>('#assistant-input');
    if (!input) throw new Error('Missing assistant composer');
    input.value = 'A question';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    input.form?.requestSubmit();
    await vi.waitFor(() => expect(complete).toBeTypeOf('function'));
    assistantToggle()?.click();
    await tick();
    complete?.();
    await vi.waitFor(() =>
      expect(panel()?.textContent).toContain('Completed while closed'),
    );
    expect(speech.speak).not.toHaveBeenCalled();
  });

  it('opens and closes the chat from the toggle and remembers it per owner', async () => {
    await render();
    expect(assistantToggle()?.getAttribute('aria-pressed')).toBe('true');
    assistantToggle()?.click();
    await tick();
    await tick();
    expect(assistantToggle()?.getAttribute('aria-pressed')).toBe('false');
    expect(panel()?.getAttribute('hidden')).not.toBeNull();
    expect(localStorage.getItem(OPEN_KEY)).toBe('0');

    // The choice is read back on the next visit.
    unmount(component as never);
    component = undefined;
    container.innerHTML = '';
    await render();
    expect(assistantToggle()?.getAttribute('aria-pressed')).toBe('false');
    expect(panel()?.getAttribute('hidden')).not.toBeNull();

    assistantToggle()?.click();
    await tick();
    await tick();
    expect(panel()?.getAttribute('hidden')).toBeNull();
    expect(localStorage.getItem(OPEN_KEY)).toBe('1');
  });

  it('keeps another owner’s choice apart', async () => {
    localStorage.setItem('smrt-app-shell:assistant-open:someone-else', '0');
    await render();
    expect(panel()?.getAttribute('hidden')).toBeNull();
  });

  it('opens the chat when the welcome steps ask for it', async () => {
    localStorage.setItem(OPEN_KEY, '0');
    await render();
    expect(panel()?.getAttribute('hidden')).not.toBeNull();
    window.dispatchEvent(new CustomEvent(ASSISTANT_OPEN_EVENT));
    await flush();
    expect(panel()?.getAttribute('hidden')).toBeNull();
    expect(localStorage.getItem(OPEN_KEY)).toBe('1');
  });

  it('docks the chat at the right of the page at 400px, with no engine line', async () => {
    await render();
    const main = q('#smrt-admin-shell-main');
    expect(
      Boolean(
        main &&
          panel() &&
          main.compareDocumentPosition(panel() as Element) &
            Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(q('.smrt-admin-shell__body')?.getAttribute('data-panel-side')).toBe(
      'end',
    );
    expect(panel()?.getAttribute('style')).toContain(
      '--smrt-admin-shell-panel-width: 400px',
    );
    expect(panel()?.textContent).not.toMatch(/Using /);
  });

  it('anchors toasts to the content region so they never sit over the chat column', async () => {
    await render();
    const toasts = q('[data-smrt-component="ToastViewport"]');
    expect(toasts?.getAttribute('style')).toContain(
      '--smrt-toast-viewport-right',
    );
  });

  it('has a resizable separator between the chat and the content', async () => {
    await render();
    const separator = q('[role="separator"][aria-label="Resize Assistant"]');
    expect(separator).toBeTruthy();
    expect(separator?.getAttribute('aria-valuenow')).not.toBeNull();
    expect(separator?.getAttribute('tabindex')).toBe('0');
  });
});

const collapseToggle = () =>
  q<HTMLButtonElement>('.smrt-admin-shell__edge-toggle--left');
const railFooter = () => q('.smrt-admin-shell__tenant-rail-footer');
const flush = async () => {
  for (let i = 0; i < 4; i++) await tick();
};

describe('first-run defaults', () => {
  it('starts a fresh owner with the sidebar collapsed and the chat closed', async () => {
    await render(data(), { fresh: true });
    expect(q('.smrt-admin-shell')?.getAttribute('data-left-state')).toBe(
      'collapsed',
    );
    expect(panel()?.getAttribute('hidden')).not.toBeNull();
    expect(
      railFooter()
        ?.querySelector('button[aria-label="Assistant"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('false');
  });

  it.each([
    ['expanded', false],
    ['collapsed', true],
  ] as const)('starts transaction navigation %s when the compact preference is %s', async (state, compact) => {
    const d = data();
    d.description.salePosting = {
      sale: { model: 'Sale', gross: 'gross', request: 'request' },
      stock: { model: 'Stock', onHand: 'count' },
      line: {
        model: 'SaleItem',
        sale: 'sale',
        product: 'item',
        quantity: 'quantity',
        unitPrice: 'price',
      },
    };
    if (compact)
      localStorage.setItem(
        LAYOUT_KEY,
        JSON.stringify({ panels: { left: 'collapsed' } }),
      );
    await render(d, { fresh: true });
    expect(q('.smrt-admin-shell')?.getAttribute('data-left-state')).toBe(state);
  });

  it('lets a saved owner choice win over the closed defaults', async () => {
    localStorage.setItem(OPEN_KEY, '1');
    localStorage.setItem(
      LAYOUT_KEY,
      JSON.stringify({ panels: { left: 'expanded' } }),
    );
    await render(data(), { fresh: true });
    expect(q('.smrt-admin-shell')?.getAttribute('data-left-state')).toBe(
      'expanded',
    );
    expect(panel()?.getAttribute('hidden')).toBeNull();
  });
});

describe('the sidebar collapse control', () => {
  it('is present and starts expanded', async () => {
    await render();
    const toggle = collapseToggle();
    expect(toggle).toBeTruthy();
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(toggle?.getAttribute('aria-label')).toBe('Collapse sidebar');
    expect(q('.smrt-admin-shell')?.getAttribute('data-left-state')).toBe(
      'expanded',
    );
    expect(q('.smrt-tenant-nav a[href="/"]')?.textContent).toContain('Home');
  });

  it('collapses to an icon rail: nav icons with tooltips and the footer controls', async () => {
    await render();
    collapseToggle()?.click();
    await flush();
    expect(q('.smrt-admin-shell')?.getAttribute('data-left-state')).toBe(
      'collapsed',
    );
    expect(collapseToggle()?.getAttribute('aria-label')).toBe('Expand sidebar');
    // Nav items stay as links; the label becomes the tooltip.
    const home = q<HTMLAnchorElement>('.smrt-tenant-nav a[href="/"]');
    expect(home?.getAttribute('title')).toBe('Home');
    expect(q('.smrt-tenant-nav--collapsed')).toBeTruthy();
    expect(home?.querySelector('svg')).toBeTruthy();
    // Voice, the assistant toggle and the user menu stay, as icons.
    const rail = railFooter();
    expect(rail).toBeTruthy();
    const voice = rail?.querySelector<HTMLElement>(
      'button[aria-label^="Dictation unavailable"]',
    );
    const assistant = rail?.querySelector<HTMLElement>(
      'button[aria-label="Assistant"]',
    );
    expect(voice).toBeTruthy();
    expect(assistant?.getAttribute('aria-pressed')).toBe('true');
    expect(follows(voice ?? null, assistant ?? null)).toBe(true);
    expect(follows(assistant ?? null, trigger())).toBe(true);
    expect(rail?.contains(trigger())).toBe(true);
  });

  it('keeps the assistant toggle, the chat and the user menu working while collapsed', async () => {
    await render();
    collapseToggle()?.click();
    await flush();
    const toggle = () =>
      railFooter()?.querySelector<HTMLButtonElement>(
        'button[aria-label="Assistant"]',
      );
    toggle()?.click();
    await flush();
    expect(panel()?.getAttribute('hidden')).not.toBeNull();
    toggle()?.click();
    await flush();
    expect(panel()?.getAttribute('hidden')).toBeNull();
    expect(q('[role="separator"][aria-label="Resize Assistant"]')).toBeTruthy();

    trigger()?.click();
    await tick();
    expect(menuItems().map((el) => el.textContent?.trim())).toContain(
      'Approvals2',
    );
    expect(q('[data-smrt-part="trigger-badge"]')?.textContent).toBe('2');
  });

  it('expands again and remembers the choice per owner', async () => {
    await render();
    collapseToggle()?.click();
    await flush();
    expect(
      JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}').panels?.left,
    ).toBe('collapsed');

    unmount(component as never);
    component = undefined;
    container.innerHTML = '';
    await render();
    await flush();
    expect(q('.smrt-admin-shell')?.getAttribute('data-left-state')).toBe(
      'collapsed',
    );

    collapseToggle()?.click();
    await flush();
    expect(q('.smrt-admin-shell')?.getAttribute('data-left-state')).toBe(
      'expanded',
    );
    expect(
      JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}').panels?.left,
    ).toBe('expanded');
  });

  it('does not leak the collapsed state to another owner', async () => {
    localStorage.setItem(
      'smrt-app-shell:layout:someone-else',
      JSON.stringify({ panels: { left: 'collapsed' } }),
    );
    await render();
    await flush();
    expect(q('.smrt-admin-shell')?.getAttribute('data-left-state')).toBe(
      'expanded',
    );
  });

  it('is also there in a plugin view', async () => {
    await render(data({ embedded: true }));
    expect(collapseToggle()).toBeTruthy();
  });
});

describe('the sidebar footer line', () => {
  // jsdom applies no component CSS, so the opt-out is asserted as the shell's
  // switch (smrt-svelte turns it into the removed hairline).
  it('is switched off, expanded and collapsed', async () => {
    await render();
    const shell = () => q('.smrt-admin-shell');
    expect(shell()?.getAttribute('data-footer-divider')).toBe('off');
    collapseToggle()?.click();
    await flush();
    expect(shell()?.getAttribute('data-footer-divider')).toBe('off');
  });
});

describe('the chat width', () => {
  const separator = () =>
    q<HTMLElement>('[role="separator"][aria-label="Resize Assistant"]');

  it('is resized from the keyboard and remembered per owner', async () => {
    await render();
    const before = Number(separator()?.getAttribute('aria-valuenow'));
    separator()?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
    );
    await tick();
    const after = Number(separator()?.getAttribute('aria-valuenow'));
    // the chat is at the right: it grows toward the content, to the left
    expect(after).toBe(before + 16);
    const stored = JSON.parse(
      localStorage.getItem('smrt-app-shell:layout:owner-1') ?? '{}',
    );
    expect(stored.sizes?.panel).toBe(after);

    unmount(component as never);
    component = undefined;
    container.innerHTML = '';
    await render();
    for (let i = 0; i < 4; i++) await tick();
    expect(Number(separator()?.getAttribute('aria-valuenow'))).toBe(after);
  });

  it('does not leak to another owner', async () => {
    localStorage.setItem(
      'smrt-app-shell:layout:someone-else',
      JSON.stringify({ sizes: { panel: 700 } }),
    );
    await render();
    for (let i = 0; i < 4; i++) await tick();
    expect(Number(separator()?.getAttribute('aria-valuenow'))).not.toBe(700);
  });
});

describe('the user menu', () => {
  it('shows the Approvals count on the closed trigger', async () => {
    await render();
    expect(q('[data-smrt-part="trigger-badge"]')?.textContent).toBe('2');
    expect(trigger()?.textContent).toContain('2 waiting');
  });

  it('shows no count when nothing is waiting', async () => {
    await render(
      data({
        description: { name: 'My app', models: {}, pendingApprovals: 0 },
      }),
    );
    expect(q('[data-smrt-part="trigger-badge"]')).toBeNull();
  });

  it('lists Approvals, History, New from template, Import, Theme, Settings, then Sign out', async () => {
    await render();
    trigger()?.click();
    await tick();
    expect(
      menuItems().map((el) => el.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual([
      'Approvals2',
      'History',
      'New from template',
      'Import workbook',
      'Theme: Light',
      'Settings',
      'Sign out',
    ]);
    expect(menuItems()[0]?.getAttribute('href')).toBe('/approvals');
    expect(menuItems()[1]?.getAttribute('href')).toBe('/history');
    expect(menuItems()[2]?.getAttribute('href')).toBe('/templates');
    expect(menuItems()[3]?.getAttribute('href')).toBe('/import');
    expect(menuItems()[5]?.getAttribute('href')).toBe('/settings');
  });

  it('adds Needs your attention (with its count) and Help when the data offers them', async () => {
    await render(
      data({
        attention: { ok: true, count: 3, items: [] },
        hasHelp: true,
      }),
    );
    trigger()?.click();
    await tick();
    const labels = menuItems().map((el) =>
      el.textContent?.replace(/\s+/g, ' ').trim(),
    );
    expect(labels.slice(0, 2)).toEqual(['Needs your attention3', 'Approvals2']);
    expect(labels).toContain('Help');
    expect(menuItems()[0]?.getAttribute('href')).toBe('/attention');
    expect(
      menuItems()
        .find((el) => el.textContent?.includes('Help'))
        ?.getAttribute('href'),
    ).toBe('/help');
    // the header link carries the same count
    expect(
      q('[data-testid="attention-link"]')?.getAttribute('aria-label'),
    ).toBe('Needs your attention: 3');
  });

  it('puts the product accent CSS in the document head, nothing without one', async () => {
    await render(
      data({
        accentCss:
          ":root[data-color-scheme='light']{--smrt-color-primary:#0b6a5a}",
      }),
    );
    expect(document.head.innerHTML).toContain('--smrt-color-primary:#0b6a5a');
  });

  it('opens upward from the footer', async () => {
    await render();
    trigger()?.click();
    await tick();
    expect(q('.smrt-workspace-account-menu__popover--top-start')).toBeTruthy();
  });
});

describe('desktop support menu', () => {
  const link = () => q<HTMLAnchorElement>('a[href="/_desktop/support"]');

  it('offers one localized document link reachable with the menu keyboard controls', async () => {
    const i18n = await buildI18nSnapshot({
      locale: 'es',
      defaultLocale: 'en',
      catalog: applicationCatalog,
      tenantId: null,
    });
    await render(
      data({ desktopSupportMenu: true, hideFooterByDefault: true, i18n }),
    );
    expect(q('#smrt-admin-shell-bottom-panel')).toBeNull();
    trigger()?.focus();
    trigger()?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
    await tick();
    await vi.waitFor(() => expect(menuItems()[0]).toBe(document.activeElement));
    const support = link();
    const supportIndex = support ? menuItems().indexOf(support) : -1;
    expect(supportIndex).toBeGreaterThan(0);
    for (let i = 0; i < supportIndex; i++) {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      );
    }
    expect(link()).toBe(document.activeElement);
    expect(link()?.textContent?.trim()).toBe('Informar de un problema');
    expect(link()?.getAttribute('role')).toBe('menuitem');
    expect(
      q('a[href="/approvals"]')?.hasAttribute('data-sveltekit-reload'),
    ).toBe(false);
    expect(
      container.querySelectorAll('a[href="/_desktop/support"]'),
    ).toHaveLength(1);
    expect(link()?.hasAttribute('data-sveltekit-reload')).toBe(true);
    link()?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await tick();
    expect(link()).toBeNull();
    expect(trigger()).toBe(document.activeElement);
  });

  it('keeps the menu unchanged by default', async () => {
    await render();
    trigger()?.click();
    await tick();
    expect(menuItems()).toHaveLength(7);
    expect(link()).toBeNull();
  });

  it('stays hidden when a plugin layout refresh loses its embed marker', async () => {
    const state = layoutState(
      data({ embedded: true, desktopSupportMenu: false }),
    );
    await render(state);
    Object.assign(state, { embedded: false, desktopSupportMenu: true });
    await tick();
    trigger()?.click();
    await tick();
    expect(menuItems()).toHaveLength(7);
    expect(link()).toBeNull();
  });

  it.each([
    '/setup',
    '/welcome',
  ])('leaves %s free of chrome when opted in', async (path) => {
    page.url = new URL(path, 'http://localhost');
    page.route = { id: path };
    await render(data({ desktopSupportMenu: true }));
    expect(trigger()).toBeNull();
    expect(footer()).toBeNull();
    expect(q('[data-testid="content"]')).toBeTruthy();
  });
});

describe('plugin mode', () => {
  it('has no chat, no assistant toggle and no voice toggle', async () => {
    await render(data({ embedded: true }));
    expect(panel()).toBeNull();
    expect(assistantToggle()).toBeNull();
    expect(voiceToggle()).toBeNull();
    expect(q('#assistant-input')).toBeNull();
    expect(q('[role="separator"]')).toBeNull();
  });

  it('keeps the sidebar and the content', async () => {
    await render(data({ embedded: true }));
    expect(q('#smrt-admin-shell-left-panel')).toBeTruthy();
    expect(q('.smrt-tenant-nav a[href="/"]')).toBeTruthy();
    expect(q('[data-testid="content"]')).toBeTruthy();
    expect(trigger()).toBeTruthy();
  });
});

describe('phone width', () => {
  beforeEach(() => {
    phone = true;
  });

  it('starts on the content with the chat one tab away', async () => {
    await render();
    const tab = q<HTMLElement>(
      '[data-testid="phone-bottom-bar"] [data-item="panel"]',
    );
    expect(tab).toBeTruthy();
    expect(tab?.getAttribute('aria-expanded')).toBe('false');
    expect(q('#smrt-admin-shell-main')?.inert).toBe(false);
    expect(q('[role="separator"]')).toBeNull();
  });

  it('switches to the chat as a full-screen view and back', async () => {
    await render();
    const tab = () =>
      q<HTMLElement>('[data-testid="phone-bottom-bar"] [data-item="panel"]');
    tab()?.click();
    await tick();
    await tick();
    expect(panel()?.getAttribute('hidden')).toBeNull();
    expect(q('#smrt-admin-shell-main')?.inert).toBe(true);
    expect(tab()?.getAttribute('aria-expanded')).toBe('true');
    tab()?.click();
    await tick();
    expect(panel()?.getAttribute('hidden')).not.toBeNull();
    expect(q('#smrt-admin-shell-main')?.inert).toBe(false);
  });

  it('opens the chat from Welcome and sends the kickoff once on a phone', async () => {
    localStorage.setItem(OPEN_KEY, '0');
    await render();
    const tab = q<HTMLElement>(
      '[data-testid="phone-bottom-bar"] [data-item="panel"]',
    );
    const turns = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([url]) => String(url).includes('/turn'));
    expect(tab?.getAttribute('aria-expanded')).toBe('false');
    expect(turns()).toHaveLength(0);

    requestAssistantKickoff();
    window.dispatchEvent(new CustomEvent(ASSISTANT_OPEN_EVENT));
    await flush();
    expect(tab?.getAttribute('aria-expanded')).toBe('true');
    expect(panel()?.getAttribute('hidden')).toBeNull();
    expect(q('#smrt-admin-shell-main')?.inert).toBe(true);
    expect(localStorage.getItem(OPEN_KEY)).toBe('0');
    await vi.waitFor(() =>
      expect(panel()?.textContent).toContain('What would you like to build?'),
    );
    expect(turns()).toHaveLength(1);
    expect(sessionStorage.getItem(ASSISTANT_KICKOFF_KEY)).toBeNull();

    tab?.click();
    await flush();
    expect(panel()?.getAttribute('hidden')).not.toBeNull();
    tab?.click();
    await flush();
    expect(panel()?.getAttribute('hidden')).toBeNull();
    expect(turns()).toHaveLength(1);
  });

  it('keeps the user menu reachable with the Approvals count', async () => {
    await render();
    expect(q('.smrt-workspace-account-menu[data-compact]')).toBeTruthy();
    expect(q('[data-smrt-part="trigger-badge"]')?.textContent).toBe('2');
    trigger()?.click();
    await tick();
    expect(menuItems().length).toBe(7);
  });

  it('has no chat tab in a plugin', async () => {
    await render(data({ embedded: true }));
    expect(q('[data-item="panel"]')).toBeNull();
  });
});

describe('onboarding chat visibility', () => {
  it.each([
    '/welcome',
    '/settings/assistant',
  ])('hides the chat while onboarding is unfinished on %s', async (path) => {
    page.url = new URL(path, 'http://localhost');
    await render(data({ onboardingComplete: false }));
    expect(panel()).toBeNull();
    expect(q('#assistant-input')).toBeNull();
    expect(container.textContent).not.toContain('The assistant is off');
    expect(q('[data-testid="content"]')).toBeTruthy();
  });
  it('keeps a revisited welcome page free of chat after onboarding', async () => {
    page.url = new URL('http://localhost/welcome');
    await render();
    expect(panel()).toBeNull();
  });
});

it('starts the phone drawer closed despite a remembered expanded desktop sidebar, with no header band or brand', async () => {
  phone = true;
  localStorage.setItem(
    LAYOUT_KEY,
    JSON.stringify({ panels: { left: 'expanded' } }),
  );
  await render();
  const drawer = q<HTMLElement>('#smrt-admin-shell-left-panel');
  expect(drawer?.getAttribute('data-state')).toBe('collapsed');
  expect(drawer?.inert).toBe(true);
  expect(q('[data-slot="header.start"]')).toBeNull();
  expect(q('#smrt-admin-shell-header')).toBeNull();
  q<HTMLButtonElement>('button[aria-label="Menu"]')?.click();
  await flush();
  expect(drawer?.getAttribute('data-state')).toBe('expanded');
  expect(JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}').panels.left).toBe(
    'expanded',
  );
});

it('keeps saved reports in their directory', async () => {
  const live = {
    ...draftDescription('live'),
    reports: { sales: report, other: { ...report, label: 'Other answer' } },
  };
  await render(data({ description: live, liveDescription: live }));
  const group = container.querySelector('a[href="/reports"]');
  expect(group?.textContent).toContain('Reports');
  expect(container.querySelector('a[href="/reports/sales"]')).toBeNull();
  expect(container.querySelector('a[href="/reports/other"]')).toBeNull();
});

describe('changes waiting pill', () => {
  const pill = () => q<HTMLAnchorElement>('[data-testid="changes-pill"]');
  const waiting = (count: number, over: Record<string, unknown> = {}) =>
    changes({
      cards: Array.from({ length: count }, (_, i) =>
        card({ id: `c${i}`, position: i }),
      ),
      ...over,
    });
  it('shows nothing when nothing waits, and no Live/Draft switch ever', async () => {
    await render(data({ changes: noChanges() }));
    expect(pill()).toBeNull();
    await tick();
    expect(container.textContent).not.toMatch(/Live|Draft|draft/);
    expect(q('[data-testid="draft-header"]')).toBeNull();
  });
  it('is one link to the view, with a stable sentence and both widths', async () => {
    await render(data({ changes: waiting(3) }));
    expect(
      container.querySelectorAll('[data-testid="changes-pill"]'),
    ).toHaveLength(1);
    expect(pill()?.getAttribute('href')).toBe('/changes');
    expect(pill()?.getAttribute('aria-label')).toBe(
      '3 changes waiting. Review.',
    );
    expect(pill()?.textContent).toMatch(/3\s*changes waiting/);
    expect(pill()?.textContent).toMatch(/waiting/);
    expect(pill()?.getAttribute('data-state')).toBe('ready');
  });
  it('says one change in the singular, checking and needs a look', async () => {
    await render(data({ changes: waiting(1) }));
    expect(pill()?.getAttribute('aria-label')).toBe(
      '1 change waiting. Review.',
    );
    unmount(component as never);
    container.innerHTML = '';
    await render(data({ changes: waiting(2, { checkState: 'stale' }) }));
    expect(pill()?.getAttribute('data-state')).toBe('checking');
    unmount(component as never);
    container.innerHTML = '';
    await render(
      data({
        changes: waiting(2, {
          checkState: 'blocked',
          canApply: false,
          blockers: [{ code: 'x', message: 'm', cardId: 'c0' }],
        }),
      }),
    );
    expect(pill()?.getAttribute('data-state')).toBe('blocked');
    expect(pill()?.getAttribute('aria-label')).toContain('Needs a look');
  });
  it('clears only the committed batch while the layout reload is pending', async () => {
    const stream = new EventTarget();
    vi.stubGlobal(
      'EventSource',
      class {
        constructor() {
          Object.assign(this, {
            addEventListener: stream.addEventListener.bind(stream),
          });
        }
        close() {}
      },
    );
    const applied = (batchId: string) =>
      stream.dispatchEvent(
        new MessageEvent('shell', {
          data: JSON.stringify({
            type: 'changes',
            status: 'applied',
            batchId,
            generation: 4,
            count: 0,
          }),
        }),
      );
    await render(data({ changes: waiting(9) }));
    applied('an-earlier-batch');
    await tick();
    expect(pill()?.textContent).toMatch(/9\s*changes waiting/);
    applied('b1');
    await tick();
    expect(pill()).toBeNull();
  });

  it('is hidden in a plugin view', async () => {
    await render(data({ changes: waiting(2), embedded: true }));
    expect(pill()).toBeNull();
  });
});

describe('limit notices (#5198)', () => {
  const notices = () => q('[data-testid="limit-notices"]');
  const item = {
    kind: 'period',
    cap: 'maxRequests',
    message:
      'This app has used 5 of the 5 requests its plan allows this month.',
    count: 3,
    lastAt: '2026-11-27T00:00:00.000Z',
  };
  it('shows nothing when nothing was refused', async () => {
    await render(data({ limitNotices: [] }));
    expect(notices()).toBeNull();
  });
  it('tells the owner what was refused and dismisses on the server', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await render(data({ limitNotices: [item] }));
    expect(notices()?.getAttribute('role')).toBe('status');
    expect(notices()?.textContent).toContain('request limit is used up');
    expect(notices()?.textContent).toContain('5 requests its plan allows');
    expect(notices()?.textContent).toContain('Refused 3 times');
    const button = notices()?.querySelector('button') as HTMLButtonElement;
    button.click();
    await tick();
    expect(fetchMock).toHaveBeenCalledWith('/api/shell/limit-notices', {
      method: 'DELETE',
    });
    expect(navigation.invalidate).toHaveBeenCalledWith('smrt:shell');
  });
  it('is hidden in a plugin view', async () => {
    await render(data({ limitNotices: [item], embedded: true }));
    expect(notices()).toBeNull();
  });
});
