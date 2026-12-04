import { mount, tick, unmount } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import RuntimeDiagnosticsWebMcp from '../RuntimeDiagnosticsWebMcp.svelte';
import {
  createRuntimeDiagnosticsWebMcpTool,
  RUNTIME_DIAGNOSTICS_ENDPOINT,
  RUNTIME_DIAGNOSTICS_WEBMCP_TOOL_NAME,
  registerRuntimeDiagnosticsWebMcp,
} from '../runtime-diagnostics-webmcp.js';

const unavailable = JSON.stringify({
  ok: false,
  error: { code: 'diagnostics_unavailable' },
});

describe('runtime diagnostics WebMCP', () => {
  it('is a no-op without document.modelContext', () => {
    expect(registerRuntimeDiagnosticsWebMcp({})).toBeNull();
  });

  it('registers one read-only tool and aborts on dispose', () => {
    const registerTool = vi.fn();
    const owner = registerRuntimeDiagnosticsWebMcp({
      modelContext: { registerTool },
    });
    expect(registerTool).toHaveBeenCalledOnce();
    const [tool, opts] = registerTool.mock.calls[0];
    expect(tool.name).toBe(RUNTIME_DIAGNOSTICS_WEBMCP_TOOL_NAME);
    expect(tool.annotations.readOnlyHint).toBe(true);
    owner?.dispose();
    expect(opts.signal.aborted).toBe(true);
  });

  it('maps endpoint failures to stable error codes and honours a custom endpoint', async () => {
    const fetchFn = vi.fn(async () => new Response('{}', { status: 401 }));
    const tool = createRuntimeDiagnosticsWebMcpTool(
      fetchFn as never,
      '/custom',
    );
    expect(JSON.parse(await tool.execute({}))).toEqual({
      ok: false,
      error: { code: 'authentication_required' },
    });
    expect(fetchFn.mock.calls[0][0]).toBe('/custom');
    const ok = createRuntimeDiagnosticsWebMcpTool(
      (async () => new Response('{"a":1}')) as never,
    );
    expect(JSON.parse(await ok.execute({}))).toEqual({ a: 1 });
  });

  it('uses same-origin Fetch mode and preserves the injected endpoint string', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));
    const tool = createRuntimeDiagnosticsWebMcpTool(
      fetchFn,
      'local-diagnostics',
    );
    expect(await tool.execute({})).toBe('{}');
    expect(fetchFn).toHaveBeenCalledExactlyOnceWith('local-diagnostics', {
      method: 'GET',
      mode: 'same-origin',
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    });
  });

  it.each([
    'https://other.invalid/diagnostics',
    '//other.invalid/diagnostics',
    'data:application/json,{}',
    'https://[invalid/',
  ])('refuses unsupported endpoint metadata before invoking the fetcher (%s)', async (endpoint) => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));
    const tool = createRuntimeDiagnosticsWebMcpTool(fetchFn, endpoint);
    expect(await tool.execute({})).toBe(unavailable);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('uses the document base for relative endpoints and preserves local redirect responses', async () => {
    const base = document.createElement('base');
    base.href = new URL('/app/nested/', location.href).href;
    document.head.append(base);
    try {
      const fetchFn = vi.fn<typeof fetch>().mockImplementation(async () => {
        const redirect = new Response('{"local":true}');
        Object.defineProperties(redirect, {
          url: { value: new URL('/app/diagnostics', location.href).href },
          redirected: { value: true },
        });
        return redirect;
      });
      for (const endpoint of [
        'diagnostics',
        new URL('/app/diagnostics', location.href).href,
      ]) {
        const tool = createRuntimeDiagnosticsWebMcpTool(fetchFn, endpoint);
        expect(await tool.execute({})).toBe('{"local":true}');
        expect(fetchFn).toHaveBeenLastCalledWith(endpoint, expect.anything());
      }
      base.href = 'https://other.invalid/app/';
      fetchFn.mockClear();
      const tool = createRuntimeDiagnosticsWebMcpTool(fetchFn, 'diagnostics');
      expect(await tool.execute({})).toBe(unavailable);
      expect(fetchFn).not.toHaveBeenCalled();
    } finally {
      base.remove();
    }
  });

  it.each([
    { url: 'https://other.invalid/diagnostics', status: 200 },
    { url: 'https://other.invalid/diagnostics', status: 401 },
    { url: 'unresolved response URL', status: 200 },
    { url: '', redirected: true, status: 200 },
    { url: '', type: 'opaque', status: 200 },
    { url: '', type: 'opaqueredirect', status: 200 },
  ])('does not read JSON from an untrusted response (%o)', async ({
    url,
    redirected = false,
    status,
    type = 'default',
  }) => {
    const response = new Response('{}', { status });
    Object.defineProperties(response, {
      url: { value: url },
      redirected: { value: redirected },
      type: { value: type },
    });
    const json = vi.spyOn(response, 'json');
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(response);
    const tool = createRuntimeDiagnosticsWebMcpTool(fetchFn);
    expect(await tool.execute({})).toBe(unavailable);
    expect(json).not.toHaveBeenCalled();
  });

  it('preserves local 403 and keeps fetch and JSON exceptions out of the response', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('{}', { status: 403 }))
      .mockRejectedValueOnce(new Error('host-only details'))
      .mockResolvedValueOnce(new Response('malformed local JSON'));
    const tool = createRuntimeDiagnosticsWebMcpTool(fetchFn);
    expect(await tool.execute({})).toBe(
      JSON.stringify({ ok: false, error: { code: 'authorization_denied' } }),
    );
    expect(await tool.execute({})).toBe(unavailable);
    expect(await tool.execute({})).toBe(unavailable);
  });

  it('passes the registered component request to native Fetch with the validated absolute target', async () => {
    const registerTool = vi.fn();
    const response = new Response('{"local":true}');
    const endpoint = new URL(RUNTIME_DIAGNOSTICS_ENDPOINT, location.href).href;
    Object.defineProperty(response, 'url', { value: endpoint });
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response)
      .mockResolvedValueOnce(new Response('{}'));
    vi.stubGlobal('fetch', fetchFn);
    Object.defineProperty(document, 'modelContext', {
      value: { registerTool },
      configurable: true,
    });
    const component = mount(RuntimeDiagnosticsWebMcp, {
      target: document.createElement('div'),
    });
    try {
      await tick();
      const [tool] = registerTool.mock.calls[0];
      expect(await tool.execute({})).toBe('{"local":true}');
      expect(fetchFn).toHaveBeenCalledExactlyOnceWith(endpoint, {
        method: 'GET',
        mode: 'same-origin',
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
      });
      const unclassified = await tool.execute({});
      expect(unclassified).toBe(unavailable);
    } finally {
      await unmount(component);
      Reflect.deleteProperty(document, 'modelContext');
      vi.unstubAllGlobals();
    }
  });

  it('skips the fetcher when the mounted component receives a foreign endpoint', async () => {
    const registerTool = vi.fn();
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetchFn);
    Object.defineProperty(document, 'modelContext', {
      value: { registerTool },
      configurable: true,
    });
    const component = mount(RuntimeDiagnosticsWebMcp, {
      target: document.createElement('div'),
      props: { endpoint: 'https://other.invalid/diagnostics' },
    });
    try {
      await tick();
      expect(registerTool).toHaveBeenCalledOnce();
      const [tool] = registerTool.mock.calls[0];
      expect(await tool.execute({})).toBe(unavailable);
      expect(fetchFn).not.toHaveBeenCalled();
    } finally {
      await unmount(component);
      Reflect.deleteProperty(document, 'modelContext');
      vi.unstubAllGlobals();
    }
  });

  it('component registers only while enabled and disposes on unmount', async () => {
    const registerTool = vi.fn();
    Object.defineProperty(document, 'modelContext', {
      value: { registerTool },
      configurable: true,
    });
    try {
      const target = document.createElement('div');
      const off = mount(RuntimeDiagnosticsWebMcp, {
        target,
        props: { enabled: false },
      });
      await tick();
      expect(registerTool).not.toHaveBeenCalled();
      unmount(off);
      const on = mount(RuntimeDiagnosticsWebMcp, {
        target,
        props: { enabled: true },
      });
      await tick();
      expect(registerTool).toHaveBeenCalledOnce();
      const signal = registerTool.mock.calls[0][1].signal as AbortSignal;
      unmount(on);
      await tick();
      expect(signal.aborted).toBe(true);
    } finally {
      Reflect.deleteProperty(document, 'modelContext');
    }
  });
});
