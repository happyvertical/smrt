// @vitest-environment jsdom

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { loadPlannerUi } from './ui.js';

const english =
  'The new Planner UI could not reload. Reopen this app tab to use it.';
const spanish =
  'No se pudo recargar la nueva interfaz de Planner. Vuelve a abrir esta pestaña para usarla.';
const hostOrigin = 'https://host.example';

it('updates the delivered Planner recovery alert from accepted host context without reloading', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kitchen-widget-reload-'));
  const file = join(dir, 'mcp.html');
  const frame = document.createElement('iframe');
  document.body.append(frame);
  vi.useFakeTimers();
  try {
    const widget = frame.contentWindow;
    if (!widget) throw new Error('Missing widget frame');
    const host = widget.parent;
    const frameDocument = widget.document;
    writeFileSync(
      file,
      '<!doctype html><html><head><style id="smrt-planner-styles">main{display:block}</style></head><body><main id="planner">Open plan</main><script id="smrt-planner-entry">window.smrtKitchenUnmount = unmount;</script></body></html>',
    );
    const resource = loadPlannerUi(file);
    const parsed = new DOMParser().parseFromString(resource.text, 'text/html');
    frameDocument.head.replaceChildren(...parsed.head.childNodes);
    frameDocument.body.replaceChildren(...parsed.body.childNodes);

    const sent = [];
    vi.spyOn(host, 'postMessage').mockImplementation((message) => {
      sent.push(message);
    });
    const unmount = vi.fn();
    const context = createContext({
      window: widget,
      document: frameDocument,
      DOMParser,
      structuredClone,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      unmount,
    });
    for (const script of frameDocument.querySelectorAll('script'))
      runInContext(script.textContent ?? '', context);

    const dispatch = (
      message,
      source = host,
      origin = hostOrigin,
    ) =>
      widget.dispatchEvent(
        new MessageEvent('message', {
          source,
          origin,
          data: { jsonrpc: '2.0', ...message },
        }),
      );
    const changeLocale = (
      params,
      source,
      origin,
    ) =>
      dispatch(
        { method: 'ui/notifications/host-context-changed', params },
        source,
        origin,
      );
    const reply = (request, result) =>
      dispatch({ id: request.id, result });

    expect(sent[0].method).toBe('ui/initialize');
    reply(sent[0], {
      protocolVersion: '2026-01-26',
      hostContext: { locale: 'es-MX' },
    });
    await vi.advanceTimersByTimeAsync(0);
    const poll = async (version) => {
      await vi.advanceTimersByTimeAsync(1500);
      const request = sent.at(-1);
      expect(request).toMatchObject({
        method: 'tools/call',
        params: {
          name: 'planner_ui_update',
          arguments: { version, planId: '' },
        },
      });
      if (!request?.id) throw new Error('Missing Planner update request');
      return request;
    };
    const openPlan = frameDocument.querySelector('#planner');
    const oldEntry = frameDocument.querySelector('#smrt-planner-entry');
    const firstVersion = resource.uri.slice(
      'ui://smrt-kitchen/planner-'.length,
      -'.html'.length,
    );
    reply(await poll(firstVersion), {
      structuredContent: {
        changed: true,
        version: 'bad',
        html: '<html><body>Incompatible widget</body></html>',
      },
    });
    await vi.advanceTimersByTimeAsync(0);

    const alert = frameDocument.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(spanish);
    expect(frameDocument.querySelector('#planner')).toBe(openPlan);
    expect(frameDocument.querySelector('#smrt-planner-entry')).toBe(oldEntry);
    expect(unmount).not.toHaveBeenCalled();

    expect(alert?.getAttribute('lang')).toBe('es');
    const textBeforeContextPatch = alert?.firstChild;
    const requestsAfterFailure = sent.length;
    changeLocale({ locale: 'en' }, null);
    changeLocale({ locale: 'en' }, host, 'https://other.example');
    changeLocale({ theme: 'dark' });
    expect(alert?.textContent).toBe(spanish);
    expect(alert?.firstChild).toBe(textBeforeContextPatch);
    changeLocale({ locale: 'en-US' });
    expect(alert?.textContent).toBe(english);
    changeLocale({ locale: 'es' });
    expect(alert?.textContent).toBe(spanish);
    changeLocale({ locale: 'invalid_locale' });
    expect(alert?.textContent).toBe(english);
    expect(frameDocument.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(frameDocument.querySelector('[role="alert"]')).toBe(alert);
    expect(frameDocument.querySelector('#smrt-planner-entry')).toBe(oldEntry);
    expect(unmount).not.toHaveBeenCalled();
    expect(sent).toHaveLength(requestsAfterFailure);

    reply(await poll('bad'), {
      structuredContent: {
        changed: true,
        version: 'good',
        html: '<html><head><style id="smrt-planner-styles">main{color:blue}</style></head><body><script id="smrt-planner-entry">/* Replacement entry */</script></body></html>',
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(unmount).toHaveBeenCalledOnce();
    expect(frameDocument.querySelector('[role="alert"]')).toBeNull();
    expect(
      frameDocument.querySelector('#smrt-planner-entry')?.textContent,
    ).toContain('Replacement entry');
    widget.dispatchEvent(new Event('pagehide'));
    const requestsAfterClose = sent.length;
    await vi.advanceTimersByTimeAsync(1500);
    expect(sent).toHaveLength(requestsAfterClose);
  } finally {
    frame.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  }
});
