import { describe, expect, it, vi } from 'vitest';
import {
  createOperationSurface,
  createOperationWebMcpTools,
  type HostOperationDefinition,
  parseOperationCommand,
  validateOperationInput,
} from './operation-surface.js';

const operation = {
  name: 'set',
  tool: 'settings_set',
  description: 'Save a settings key.',
  permission: 'settings.write',
  effect: 'write',
  idempotent: true,
  openWorld: false,
  http: { method: 'POST', path: '/set' },
  cli: { command: ['settings', 'set'] },
  inputSchema: {
    type: 'object',
    properties: { apiKey: { type: 'string', minLength: 1 } },
    required: ['apiKey'],
  },
  secretFields: ['apiKey'],
} as const satisfies HostOperationDefinition;

const operations: readonly HostOperationDefinition<'set'>[] = [operation];
const caller = {
  tenantId: 'tenant-1',
  actor: { id: 'user-1', type: 'user' },
} as const;

function request(body: string) {
  return new Request('https://app.test/set', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });
}

describe('operation surface', () => {
  it('uses the trusted context and redacts audit input', async () => {
    const run = vi.fn(async () => ({ stored: true }));
    const audit = vi.fn();
    const surface = createOperationSurface({
      operations,
      permit: ({ context, operation }) =>
        context.actor.id === 'user-1' &&
        operation.permission === 'settings.write',
      run,
      around(call, next) {
        audit(call.input);
        return next();
      },
    });
    const apiKey = 'sample-value';
    await expect(
      surface
        .rest(request(JSON.stringify({ apiKey })), {
          path: '/set',
          context: caller,
        })
        .then((response) => response.json()),
    ).resolves.toEqual({ stored: true });
    expect(run).toHaveBeenCalledWith('set', caller, { apiKey });
    expect(audit).toHaveBeenCalledWith({ apiKey: '[redacted]' });

    const rejected = await surface.rest(
      request(
        JSON.stringify({
          apiKey,
          tenantId: 'other-tenant',
        }),
      ),
      { path: '/set', context: caller },
    );
    expect(rejected.status).toBe(400);
    expect(await rejected.text()).not.toContain(apiKey);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('fails closed by default and bounds the bytes read over REST', async () => {
    const run = vi.fn();
    const closed = createOperationSurface({ operations, run });
    await expect(
      closed.invoke('set', caller, { apiKey: 'value' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const surface = createOperationSurface({
      operations,
      run,
      permit: () => true,
    });
    await expect(
      surface.invoke('set', null, { apiKey: 'value' }),
    ).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(surface.invoke('set', caller, null)).rejects.toMatchObject({
      code: 'invalid',
    });
    const large = await surface.rest(
      request(JSON.stringify({ apiKey: 'é'.repeat(40_000) })),
      { path: '/set', context: caller },
    );
    expect(large.status).toBe(400);
    expect(await large.json()).toMatchObject({
      error: { message: 'The request is too large.' },
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('uses CLI secret sources and requires approval for a WebMCP write', async () => {
    await expect(
      parseOperationCommand(operations, ['set', '--api-key', 'value']),
    ).rejects.toThrow(/--api-key-env/);
    const read = vi.fn(() => 'sample-value');
    const parsed = await parseOperationCommand(
      operations,
      ['set', '--api-key-env', 'SETTINGS_SECRET'],
      read,
    );
    expect(read).toHaveBeenCalledWith({
      from: 'env',
      variable: 'SETTINGS_SECRET',
    });
    const send = vi.fn(async () => ({ stored: true }));
    const confirm = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const [tool] = createOperationWebMcpTools(operations, {
      call: send,
      confirm,
    });
    await expect(tool.execute(parsed.input)).rejects.toMatchObject({
      code: 'forbidden',
    });
    expect(send).not.toHaveBeenCalled();
    await expect(tool.execute(parsed.input)).resolves.toBe('{"stored":true}');
    expect(confirm).toHaveBeenCalledWith(
      { operation: 'set', input: { apiKey: '[redacted]' } },
      undefined,
    );
    expect(send).toHaveBeenCalledWith('set', { apiKey: 'sample-value' });
  });

  it('only accepts unknown keys on objects declared open', () => {
    const closed = { type: 'object', properties: {} };
    expect(validateOperationInput(closed, { extra: 1 })).not.toBeNull();
    expect(
      validateOperationInput(
        { ...closed, additionalProperties: true },
        { extra: 1 },
      ),
    ).toBeNull();
    expect(validateOperationInput({ type: 'number' }, Infinity)).not.toBeNull();
  });
});
