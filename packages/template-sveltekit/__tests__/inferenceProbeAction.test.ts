import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  createInferenceSettingsController,
  createInferenceSettingsHost,
} from '@happyvertical/smrt-inference/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInferenceSettingsPage } from '../template/src/lib/server/inference-settings-page.js';

const requests: string[] = [];
let server: Server;
let baseUrl: string;
let db: Awaited<ReturnType<typeof getTestDatabase>>;

beforeAll(async () => {
  db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
  server = createServer((request, response) => {
    requests.push(request.url ?? '');
    response.setHeader('content-type', 'application/json');
    response.end('{"data":[]}');
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  requests.length = 0;
});

// The real page, controller and settings service over an empty database.
const { actions } = createInferenceSettingsPage(
  createInferenceSettingsController({
    host: createInferenceSettingsHost({
      database: () => Promise.reject(new Error('no secret store here')),
      overrides: () => ({ db }),
    }),
    preferenceStore: () => Promise.reject(new Error('no preferences here')),
  }),
);

function post(permissions: string[], payload: object) {
  const body = new FormData();
  body.set('payload', JSON.stringify(payload));
  return {
    request: new Request('http://localhost/', { method: 'POST', body }),
    locals: { user: { id: 'user-1' }, tenantId: 'tenant-1', permissions },
  } as never;
}

describe.each(['testConnection', 'testCandidate'] as const)(
  'inference settings %s action',
  (name) => {
    const payload = () => ({
      provider: 'openai',
      model: 'local-model',
      baseUrl,
    });

    it('sends nothing for a member without the customize permission', async () => {
      const result = await actions[name](post([], payload()));
      expect(result).toMatchObject({ status: 403 });
      expect(requests).toEqual([]);
    });

    it('reaches a local model server for the owner', async () => {
      const result = await actions[name](
        post(['inference.customize'], payload()),
      );
      expect(result).toMatchObject({ ok: true });
      expect(requests).toEqual(['/v1/models']);
    });

    it('sends nothing for an over-long address', async () => {
      const result = await actions[name](
        post(['inference.customize'], {
          ...payload(),
          baseUrl: `${baseUrl}/${'a'.repeat(2048)}`,
        }),
      );
      expect(result).toMatchObject({ result: { reachable: false } });
      expect(requests).toEqual([]);
    });
  },
);
