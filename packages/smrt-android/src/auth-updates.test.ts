import { describe, expect, it, vi } from 'vitest';
import { createNativeAuth } from './auth.js';
import { NativeDeviceError } from './media.js';
import { createNativeUpdates } from './updates.js';

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

describe('createNativeAuth', () => {
  it('wraps auth lifecycle operations without passing extra params', async () => {
    const calls: Array<{ method: string; params: unknown }> = [];
    const auth = createNativeAuth(async (method, params) => {
      calls.push({ method, params });
      if (method === 'auth.start') return { status: 'pending' };
      if (method === 'auth.status') {
        return {
          status: 'signedIn',
          signedIn: true,
          owner: 'opaque-owner-1',
          uploadBinding: {
            owner: 'opaque-owner-1',
            destination: 'dest-1',
            authorized: true,
          },
        };
      }
      return { status: 'signedOut', signedIn: false };
    });

    await expect(auth.start()).resolves.toEqual({ status: 'pending' });
    await expect(auth.status()).resolves.toEqual({
      status: 'signedIn',
      signedIn: true,
      owner: 'opaque-owner-1',
      uploadBinding: {
        owner: 'opaque-owner-1',
        destination: 'dest-1',
        authorized: true,
      },
    });
    await expect(auth.cancel()).resolves.toEqual({
      status: 'signedOut',
      signedIn: false,
    });
    await expect(auth.signOut()).resolves.toEqual({
      status: 'signedOut',
      signedIn: false,
    });
    expect(calls).toEqual([
      { method: 'auth.start', params: undefined },
      { method: 'auth.status', params: undefined },
      { method: 'auth.cancel', params: undefined },
      { method: 'auth.signOut', params: undefined },
    ]);
  });

  it('rejects malformed auth replies and unsupported calls without a bridge', async () => {
    await expect(createNativeAuth().status()).rejects.toMatchObject({
      code: 'unsupported',
    });
    const badStatus = createNativeAuth(async () => ({
      status: 'unknown',
      signedIn: true,
    }));
    await expect(badStatus.status()).rejects.toBeInstanceOf(NativeDeviceError);
    await expect(badStatus.status()).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });

  it('executes createFetch for JSON, URLSearchParams, binary bodies, and Request objects', async () => {
    const mock = vi.fn(async (method: string, params?: object) => {
      expect(method).toBe('auth.request');
      const payload = params as Record<string, unknown>;
      if (payload.url === 'https://api.example.com/binary') {
        return {
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'application/octet-stream' },
          body: null,
          bodyBase64: toBase64(new Uint8Array([0, 1, 127, 254, 255])),
        };
      }
      if (payload.url === 'https://api.example.com/empty') {
        return {
          status: 204,
          statusText: 'No Content',
          headers: {},
          body: '',
          bodyBase64: '',
        };
      }
      return {
        status: 201,
        statusText: 'Created',
        headers: {
          'content-type': 'application/json',
          'x-echo': 'present',
        },
        body: '{"ok":true}',
        bodyBase64: toBase64(new TextEncoder().encode('{"ok":true}')),
      };
    });

    const ownerRef = { current: 'owner-a' as string | undefined };
    const authFetch = createNativeAuth(mock).createFetch({
      baseOrigin: 'https://api.example.com',
      expectedOwner: () => ownerRef.current,
    });

    const jsonResponse = await authFetch('/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"name":"item"}',
    });
    expect(jsonResponse.status).toBe(201);
    expect(jsonResponse.statusText).toBe('Created');
    expect(jsonResponse.headers.get('x-echo')).toBe('present');
    await expect(jsonResponse.json()).resolves.toEqual({ ok: true });
    expect(mock).toHaveBeenLastCalledWith('auth.request', {
      url: 'https://api.example.com/items',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"name":"item"}',
      expectedOwner: 'owner-a',
    });

    await authFetch(new URL('https://api.example.com/form'), {
      method: 'POST',
      body: new URLSearchParams({ a: '1', b: 'two' }),
    });
    expect(mock).toHaveBeenLastCalledWith('auth.request', {
      url: 'https://api.example.com/form',
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
      },
      body: 'a=1&b=two',
      expectedOwner: 'owner-a',
    });

    const view = new Uint8Array([9, 8, 7, 6]).subarray(1, 3);
    await authFetch('/view', { method: 'PUT', body: view });
    expect(mock).toHaveBeenLastCalledWith('auth.request', {
      url: 'https://api.example.com/view',
      method: 'PUT',
      bodyBase64: toBase64(new Uint8Array([8, 7])),
      expectedOwner: 'owner-a',
    });

    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    await authFetch('/blob', { method: 'POST', body: blob });
    expect(mock).toHaveBeenLastCalledWith('auth.request', {
      url: 'https://api.example.com/blob',
      method: 'POST',
      headers: { 'content-type': 'image/png' },
      bodyBase64: toBase64(new Uint8Array([1, 2, 3])),
      expectedOwner: 'owner-a',
    });

    const req = new Request('https://api.example.com/req', {
      method: 'POST',
      headers: new Headers({ 'X-From-Request': '1' }),
      body: new TextEncoder().encode('from-request'),
    });
    await authFetch(req);
    expect(mock).toHaveBeenLastCalledWith('auth.request', {
      url: 'https://api.example.com/req',
      method: 'POST',
      headers: {
        'x-from-request': '1',
      },
      bodyBase64: toBase64(new TextEncoder().encode('from-request')),
      expectedOwner: 'owner-a',
    });

    const binary = await authFetch('/binary');
    expect(new Uint8Array(await binary.arrayBuffer())).toEqual(
      new Uint8Array([0, 1, 127, 254, 255]),
    );

    const empty = await authFetch('/empty', { method: 'DELETE' });
    expect(empty.status).toBe(204);
    expect(empty.body).toBeNull();

    const head = await authFetch('/items', { method: 'HEAD' });
    expect(head.body).toBeNull();

    await expect(
      authFetch('https://other.example.com/items'),
    ).rejects.toMatchObject({ code: 'invalid_params' });
  });

  it('honors AbortSignal before dispatch and mid-flight, and forwards bridge errors', async () => {
    const preAborted = new AbortController();
    preAborted.abort(new Error('cancelled-early'));
    const neverCalled = vi.fn();
    const authFetch = createNativeAuth(neverCalled).createFetch();
    await expect(
      authFetch('/api/test', { signal: preAborted.signal }),
    ).rejects.toThrow('cancelled-early');
    expect(neverCalled).not.toHaveBeenCalled();

    const midFlight = new AbortController();
    const hangingFetch = createNativeAuth(
      () => new Promise(() => {}),
    ).createFetch();
    const pending = hangingFetch('/api/test', { signal: midFlight.signal });
    midFlight.abort(new Error('cancelled-midflight'));
    await expect(pending).rejects.toThrow('cancelled-midflight');

    const errorFetch = createNativeAuth(async () => {
      throw new NativeDeviceError('owner_mismatch', 'Wrong owner');
    }).createFetch();
    await expect(errorFetch('/api/test')).rejects.toMatchObject({
      code: 'owner_mismatch',
    });

    await expect(
      authFetch('/api/test', { method: 'GET', body: 'nope' }),
    ).rejects.toBeInstanceOf(TypeError);
  });

  it('captures expectedOwner before async body reads and base64-encodes escaping-heavy text bodies', async () => {
    const mock = vi.fn(async () => ({
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      bodyBase64: toBase64(new TextEncoder().encode('{}')),
    }));

    const ownerRef = { current: 'owner-a' };
    let resolveBody!: (value: ArrayBuffer) => void;
    const delayedBlob = new Blob([new Uint8Array([1, 2, 3])], {
      type: 'application/octet-stream',
    });
    vi.spyOn(delayedBlob, 'arrayBuffer').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveBody = resolve;
        }),
    );

    const auth = createNativeAuth(mock);
    const pending = auth.createFetch({
      expectedOwner: () => ownerRef.current,
    })('/api/upload', { method: 'POST', body: delayedBlob });

    ownerRef.current = 'owner-b';
    resolveBody(new Uint8Array([1, 2, 3]).buffer);
    await pending;

    expect(mock).toHaveBeenLastCalledWith('auth.request', {
      url: '/api/upload',
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      bodyBase64: toBase64(new Uint8Array([1, 2, 3])),
      expectedOwner: 'owner-a',
    });

    const authCalls: Array<Record<string, unknown>> = [];
    const escapingAuth = createNativeAuth(async (_method, params) => {
      authCalls.push(params as Record<string, unknown>);
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        body: '',
        bodyBase64: '',
      };
    });
    const escapingText = '\u0000'.repeat(2 * 1024 * 1024);
    await escapingAuth.request({
      url: '/api/nul',
      method: 'POST',
      body: escapingText,
    });
    expect(authCalls[0]?.body).toBeUndefined();
    expect(typeof authCalls[0]?.bodyBase64).toBe('string');
    expect(
      Buffer.from(authCalls[0]?.bodyBase64 as string, 'base64').byteLength,
    ).toBe(2 * 1024 * 1024);
  });

  it('rechecks AbortSignal after async body read and preserves Request body when init.body is null', async () => {
    const abortAfterBody = new AbortController();
    let resolveBlob!: (value: ArrayBuffer) => void;
    const blob = new Blob([new Uint8Array([4, 5])], {
      type: 'application/octet-stream',
    });
    vi.spyOn(blob, 'arrayBuffer').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveBlob = resolve;
        }),
    );
    const dispatchSpy = vi.fn(async (_method: string, _params?: object) => ({
      status: 200,
      statusText: 'OK',
      headers: {},
      body: '',
      bodyBase64: '',
    }));
    const pending = createNativeAuth(dispatchSpy).createFetch()('/api/mutate', {
      method: 'POST',
      body: blob,
      signal: abortAfterBody.signal,
    });
    resolveBlob(new Uint8Array([4, 5]).buffer);
    abortAfterBody.abort(new Error('aborted-after-read'));
    await expect(pending).rejects.toThrow('aborted-after-read');
    expect(dispatchSpy).not.toHaveBeenCalled();

    const requestWithBody = new Request('https://api.example.com/keep', {
      method: 'POST',
      body: 'important payload',
    });
    await createNativeAuth(dispatchSpy).createFetch()(requestWithBody, {
      body: null,
    });
    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    const lastParams = dispatchSpy.mock.calls[0]?.[1] as Record<
      string,
      unknown
    >;
    expect(
      Buffer.from(lastParams.bodyBase64 as string, 'base64').toString('utf8'),
    ).toBe('important payload');
  });
});

describe('createNativeUpdates', () => {
  it('wraps updates.check and updates.install with strict response checks', async () => {
    const calls: string[] = [];
    const updates = createNativeUpdates(async (method) => {
      calls.push(method);
      if (method === 'updates.check') {
        return { status: 'available', build: 1002003, versionName: '1.2.3' };
      }
      return { status: 'permissionRequired' };
    });

    await expect(updates.check()).resolves.toEqual({
      status: 'available',
      build: 1002003,
      versionName: '1.2.3',
    });
    await expect(updates.install()).resolves.toEqual({
      status: 'permissionRequired',
    });
    expect(calls).toEqual(['updates.check', 'updates.install']);

    await expect(createNativeUpdates().check()).rejects.toMatchObject({
      code: 'unsupported',
    });
    await expect(
      createNativeUpdates(async () => ({
        status: 'available',
        build: 2,
      })).check(),
    ).rejects.toMatchObject({ code: 'invalid_response' });
    await expect(
      createNativeUpdates(async () => ({
        status: 'current',
        build: 5,
      })).install(),
    ).resolves.toEqual({ status: 'current', build: 5 });
    await expect(
      createNativeUpdates(async () => ({
        status: 'installerOpened',
      })).install(),
    ).resolves.toEqual({ status: 'installerOpened' });
    await expect(
      createNativeUpdates(async () => ({ status: 'bad' })).install(),
    ).rejects.toMatchObject({ code: 'invalid_response' });
  });
});
