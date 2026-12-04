import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  interfaceEnglishMessages,
  interfaceSpanishMessages,
} from '../../../i18n/interface-messages.js';
import { KITCHEN_BRIDGE } from './bridge.js';
import { KITCHEN_UI_CONTENT, KITCHEN_UI_URI } from './ui.js';

/** Execute the published resource scripts, including the actual validated bridge. */
function frame(html = KITCHEN_UI_CONTENT.text) {
  const sent: Record<string, unknown>[] = [];
  const listeners: ((event: Record<string, unknown>) => void)[] = [];
  const elements = {
    'smrt-probe-rendered': { textContent: '' },
    'smrt-probe-continue': { textContent: '' },
  };
  const document = {
    title: interfaceEnglishMessages['cli.probe.title'] as string,
    documentElement: { lang: 'en', dir: '' },
    getElementById: (id: keyof typeof elements) => elements[id],
  };
  const parent = {
    postMessage(message: Record<string, unknown>) {
      sent.push(message);
    },
  };
  const window = {
    parent,
    addEventListener(
      type: string,
      listener: (event: Record<string, unknown>) => void,
    ) {
      if (type === 'message') listeners.push(listener);
    },
    smrtKitchen: undefined as unknown as {
      subscribeHostContext: (
        listener: (context: Record<string, unknown>) => void,
      ) => () => void;
    },
  };
  const context = {
    window,
    document,
    structuredClone,
    setTimeout: () => 1,
    clearTimeout: () => {},
  };
  for (const script of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    runInNewContext(script[1], context);
  }
  function message(
    data: Record<string, unknown>,
    source: unknown = parent,
    origin = 'https://host.example',
  ) {
    for (const listener of listeners)
      listener({ data: { jsonrpc: '2.0', ...data }, source, origin });
  }
  async function initialize(hostContext: unknown = {}) {
    message({
      id: sent[0].id,
      result: { protocolVersion: '2026-01-26', hostContext },
    });
    await Promise.resolve();
    await Promise.resolve();
  }
  function change(params: unknown) {
    message({ method: 'ui/notifications/host-context-changed', params });
  }
  return { document, elements, window, sent, initialize, change, message };
}

describe('Kitchen capability probe locale', () => {
  it('keeps English/Spanish parity and the canonical default probe resource', () => {
    expect(Object.keys(interfaceEnglishMessages)).toEqual([
      'cli.kitchen_planner.reload_failed',
      'cli.probe.title',
      'cli.probe.rendered',
      'cli.probe.continue',
    ]);
    expect(Object.keys(interfaceSpanishMessages)).toEqual(
      Object.keys(interfaceEnglishMessages),
    );
    for (const value of Object.values(interfaceEnglishMessages))
      expect(value).not.toMatch(/\{[^}]+\}/);
    for (const value of Object.values(interfaceSpanishMessages))
      expect(value).not.toMatch(/\{[^}]+\}/);
    expect(KITCHEN_UI_URI).toBe('ui://smrt-kitchen/capability-v1.html');
    expect(KITCHEN_UI_CONTENT.text).toContain(KITCHEN_BRIDGE);
    expect(KITCHEN_UI_CONTENT.text).toContain('<html lang="en">');
    expect(KITCHEN_UI_CONTENT.text).toContain('<h1>SMRT Kitchen</h1>');
    expect(KITCHEN_UI_CONTENT.text).toContain(
      `<title>${interfaceEnglishMessages['cli.probe.title']}</title>`,
    );
  });

  it('uses actual initialize context then updates the same frame, retaining locale on partial patches', async () => {
    const view = frame();
    expect(view.document.title).toBe(
      interfaceEnglishMessages['cli.probe.title'],
    );
    expect(view.sent[0]).toMatchObject({
      id: 'kitchen-1',
      method: 'ui/initialize',
      params: { protocolVersion: '2026-01-26' },
    });
    await view.initialize({ locale: 'es-MX' });
    expect(view.document.title).toBe(
      interfaceSpanishMessages['cli.probe.title'],
    );
    expect(view.elements['smrt-probe-rendered'].textContent).toBe(
      interfaceSpanishMessages['cli.probe.rendered'],
    );
    expect(view.elements['smrt-probe-continue'].textContent).toBe(
      interfaceSpanishMessages['cli.probe.continue'],
    );
    view.change({ theme: 'dark' });
    expect(view.document.documentElement.lang).toBe('es');
    view.change({ locale: 'en-US' });
    expect(view.document.title).toBe(
      interfaceEnglishMessages['cli.probe.title'],
    );
    expect(view.document.documentElement).toEqual({ lang: 'en', dir: 'ltr' });
    expect(view.sent.some((message) => message.method === 'tools/call')).toBe(
      false,
    );
  });

  it.each([
    undefined,
    null,
    '',
    'ar-SA',
    'not_a_locale',
    '<img src=x onerror=alert(1)>',
    42,
    {},
    ['es'],
  ])('falls back to English for locale %j without injecting markup', async (locale) => {
    const view = frame();
    await view.initialize({ locale: 'es' });
    view.change({ locale });
    expect(view.document.title).toBe(
      interfaceEnglishMessages['cli.probe.title'],
    );
    expect(view.document.documentElement).toEqual({ lang: 'en', dir: 'ltr' });
    expect(view.elements['smrt-probe-continue'].textContent).toBe(
      interfaceEnglishMessages['cli.probe.continue'],
    );
  });

  it('isolates frames and rejects alien message sources and origins', async () => {
    const en = frame();
    const es = frame();
    await en.initialize({ locale: 'en' });
    await es.initialize({ locale: 'es' });
    en.message(
      {
        method: 'ui/notifications/host-context-changed',
        params: { locale: 'es' },
      },
      {},
    );
    en.message(
      {
        method: 'ui/notifications/host-context-changed',
        params: { locale: 'es' },
      },
      en.window.parent,
      'https://other.example',
    );
    expect(en.document.documentElement.lang).toBe('en');
    expect(es.document.documentElement.lang).toBe('es');
    expect(KITCHEN_UI_CONTENT.text).toContain('<html lang="en">');
  });

  it('replays isolated host context, unsubscribes and survives malformed context or listener failures', async () => {
    const view = frame();
    await view.initialize({
      locale: 'es',
      styles: { variables: { colorTextPrimary: 'black' } },
    });
    const contexts: Record<string, unknown>[] = [];
    const unsubscribe = view.window.smrtKitchen.subscribeHostContext(
      (context) => {
        contexts.push(context);
      },
    );
    view.window.smrtKitchen.subscribeHostContext((context) => {
      context.locale = 'en';
      (
        context.styles as { variables: Record<string, string> }
      ).variables.colorTextPrimary = 'red';
      throw new Error('view failure');
    });
    view.change({ theme: 'dark' });
    expect(contexts).toHaveLength(2);
    expect(contexts[1]).toMatchObject({
      locale: 'es',
      theme: 'dark',
      styles: { variables: { colorTextPrimary: 'black' } },
    });
    unsubscribe();
    for (const malformed of [null, [], 'es', 12]) view.change(malformed);
    view.change({ locale: 'en' });
    expect(contexts).toHaveLength(2);
    expect(view.document.documentElement.lang).toBe('en');
  });

  it('escapes catalog text in markup and the inline script payload', async () => {
    const injected = '</script><img src=x onerror="alert(1)"> & \'quoted\'';
    vi.resetModules();
    vi.doMock('../../../i18n/interface-messages.js', () => ({
      interfaceEnglishMessages: {
        ...interfaceEnglishMessages,
        'cli.probe.title': injected,
        'cli.kitchen_planner.reload_failed': injected,
      },
      interfaceSpanishMessages,
    }));
    try {
      const { KITCHEN_UI_CONTENT: content } = await import('./ui.js');
      const { KITCHEN_BRIDGE: bridge } = await import('./bridge.js');
      expect(bridge).not.toContain(injected);
      expect(bridge).toContain('\\u003c/script>');
      expect(content.text).toContain(
        '&lt;/script&gt;&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;quoted&#39;',
      );
      expect(content.text).not.toContain(injected);
      const view = frame(content.text);
      await view.initialize({ locale: 'en' });
      expect(view.document.title).toBe(injected);
      expect([...content.text.matchAll(/<script>/g)]).toHaveLength(2);
      expect([...content.text.matchAll(/<\/script>/g)]).toHaveLength(2);
    } finally {
      vi.doUnmock('../../../i18n/interface-messages.js');
      vi.resetModules();
    }
  });

  it('retains the default if initialization fails and performs no plan operation', async () => {
    const view = frame();
    view.message({
      id: view.sent[0].id,
      error: { message: 'Host unavailable' },
    });
    await Promise.resolve();
    expect(view.document.title).toBe(
      interfaceEnglishMessages['cli.probe.title'],
    );
    expect(view.sent).toHaveLength(1);
  });
});
