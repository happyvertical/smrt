import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  connectNativeDevice,
  createDeviceMedia,
  parseDeviceFile,
} from './index.ts';

const id = 'c84bcbce-d035-45ea-8d45-7f1283d40001';
const origin = 'http://127.0.0.1:40322';
const file = {
  id,
  name: 'clip.mp4',
  mimeType: 'video/mp4',
  size: 4,
  lastModified: null,
};

test('validates portable file handles', () => {
  assert.deepEqual(parseDeviceFile(file), file);
  assert.deepEqual(
    parseDeviceFile({ ...file, relativePath: 'DCIM/clip.mp4' }),
    {
      ...file,
      relativePath: 'DCIM/clip.mp4',
    },
  );
  for (const value of [
    { ...file, id: '../outside' },
    { ...file, size: Number.MAX_SAFE_INTEGER + 1 },
    { ...file, relativePath: 'DCIM/../clip.mp4' },
    { ...file, relativePath: 'DCIM\\clip.mp4' },
  ])
    assert.throws(() => parseDeviceFile(value), { code: 'invalid_response' });
});

test('uses the native request envelope and propagates denial and unsupported', async () => {
  const port = new (class extends EventTarget {
    postMessage(value: string) {
      const request = JSON.parse(value);
      this.dispatchEvent(
        new MessageEvent('message', {
          data: JSON.stringify({
            id: request.id,
            error: { code: 'denied', message: 'Camera denied' },
          }),
        }),
      );
    }
  })();
  const client = connectNativeDevice(port);
  await assert.rejects(client.request('media.capturePhoto'), {
    code: 'denied',
  });
  client.close();
  await assert.rejects(client.request('media.capturePhoto'), {
    code: 'unsupported',
  });
  await assert.rejects(connectNativeDevice().request('files.pick'), {
    code: 'unsupported',
  });
});

test('packaged clients can correlate replies without secure-context randomUUID', async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  assert.ok(descriptor);
  t.after(() => Object.defineProperty(globalThis, 'crypto', descriptor));
  const requests: string[] = [];
  const port = new (class extends EventTarget {
    postMessage(value: string) {
      const { id } = JSON.parse(value);
      requests.push(id);
      this.dispatchEvent(
        new MessageEvent('message', {
          data: JSON.stringify({ id, result: id }),
        }),
      );
    }
  })();
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: { getRandomValues },
  });
  const first = connectNativeDevice(port);
  const second = connectNativeDevice(port);
  const replies = await Promise.all([
    first.request('files.pick'),
    first.request('files.pick'),
    second.request('files.pick'),
  ]);
  assert.deepEqual(replies, requests);
  assert.equal(new Set(requests).size, 3);
  first.close();
  second.close();
  Object.defineProperty(globalThis, 'crypto', { value: undefined });
  assert.throws(() => connectNativeDevice(port), { code: 'unsupported' });
  assert.equal(requests.length, 3);
});

test('shares opaque handles through the native chooser and reports denial', async () => {
  const payload = { fileId: id, text: 'Notes', url: 'https://app.example/' };
  const requests: unknown[] = [];
  const media = createDeviceMedia(
    async (method, params) => {
      requests.push({ method, params });
      return true;
    },
    { origin },
  );
  await media.share(payload);
  for (const invalid of [
    {},
    { title: 'Only a title' },
    { fileId: '../private' },
    { fileId: 'content://other/file' },
    { text: 'x'.repeat(16_001) },
  ]) {
    await assert.rejects(media.share(invalid), { code: 'invalid' });
  }
  assert.deepEqual(requests, [{ method: 'share', params: payload }]);
  await assert.rejects(
    createDeviceMedia(async () => false, { origin }).share(payload),
    { code: 'invalid_response' },
  );
  await assert.rejects(
    createDeviceMedia(connectNativeDevice().request, { origin }).share(payload),
    { code: 'unsupported' },
  );
});

test('opens bytes as a restricted stream using a durable handle', async () => {
  const url = `${origin}/__smrt/device-file/${id}`;
  let requests = 0;
  const app = createDeviceMedia(
    async (method, params) => {
      assert.equal(method, 'files.open');
      assert.deepEqual(params, { id });
      return { url };
    },
    {
      origin,
      fetch: async (address, init) => {
        requests++;
        assert.equal(String(address), url);
        assert.equal(init?.redirect, 'error');
        assert.equal(init?.credentials, 'omit');
        return new Response(new Uint8Array([1, 2, 3, 4]));
      },
    },
  );
  const stream = await app.open(id);
  assert.equal(requests, 1);
  assert.deepEqual(
    (await stream.getReader().read()).value,
    new Uint8Array([1, 2, 3, 4]),
  );
  for (const bad of [
    url.replace(origin, 'https://other.example'),
    `${url}?x=1`,
    `${origin}/ordinary-app-route`,
  ]) {
    await assert.rejects(
      createDeviceMedia(async () => ({ url: bad }), { origin }).open(id),
      { code: 'invalid_response' },
    );
  }
});
