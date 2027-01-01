import { afterEach, expect, it, vi } from 'vitest';
import type { ApplicationData } from './application-data.js';
import { registerApplicationInspection } from './application-inspection.js';
import { viewDiagnostics } from './view-diagnostics.js';
import {
  type WebMcpBespokeToolSpec,
  WebMcpToolNameCollisionError,
} from './webmcp.js';

const secret = 'PRIVATE_SENTINEL';
function owner() {
  let closed = false;
  const listeners = new Set<() => void>();
  const views = [
    {
      name: 'orders.summary',
      dependencies: ['orders'],
      policy: 'protected',
      status: 'error',
      subscribers: 1,
      inFlight: false,
      failure: 'load',
      key: secret,
      trace: secret,
      value: secret,
      params: { id: secret },
    },
  ] as const;
  const data = {
    scope: { tenant: secret },
    diagnostics: vi.fn(() => viewDiagnostics(views)),
    onDispose(listener: () => void) {
      if (closed) listener();
      else listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      closed = true;
      for (const listener of listeners) listener();
      listeners.clear();
    },
  };
  return { data: data as unknown as ApplicationData, listeners };
}

function install() {
  const registerTool =
    vi.fn<
      (
        tool: WebMcpBespokeToolSpec,
        options: { signal: AbortSignal },
      ) => void | Promise<void>
    >();
  vi.stubGlobal('document', { modelContext: { registerTool } });
  return registerTool;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it('reads only the current bounded snapshot and rejects arguments before inspecting', async () => {
  const { data } = owner();
  const register = install();
  const dispose = registerApplicationInspection(data);
  await dispose.ready;
  const [[tool, { signal }]] = register.mock.calls;
  expect(tool.name).toBe('smrt_application_data_inspect');
  expect(tool.annotations).toMatchObject({
    readOnlyHint: true,
    destructiveHint: false,
  });
  expect(tool.inputSchema).toEqual({
    type: 'object',
    properties: {},
    additionalProperties: false,
  });
  for (const args of [
    { tenant: secret },
    { key: secret },
    { params: {} },
    [],
    new Date(),
    Object.create({ tenant: secret }),
  ]) {
    expect(() => Reflect.apply(tool.execute, undefined, [args])).toThrow(
      'takes no arguments',
    );
  }
  expect(data.diagnostics).not.toHaveBeenCalled();
  const result = await tool.execute({});
  expect(result).not.toContain(secret);
  expect(JSON.parse(result)).toEqual(data.diagnostics());
  await data.dispose();
  expect(signal.aborted).toBe(true);
  expect(() => tool.execute({})).toThrow('no longer registered');
  dispose();
});

it('skips missing hosts, excluded effects and disposed owners', async () => {
  const { data } = owner();
  vi.stubGlobal('document', undefined);
  const absent = registerApplicationInspection(data);
  await absent.ready;
  absent();
  const register = install();
  const excluded = registerApplicationInspection(data, { effects: ['write'] });
  await excluded.ready;
  excluded();
  await data.dispose();
  await registerApplicationInspection(data).ready;
  expect(register).not.toHaveBeenCalled();
});

it('releases the fixed name and owner listener on disposal and registration failure', async () => {
  const { data, listeners } = owner();
  const register = install();
  const dispose = registerApplicationInspection(data);
  expect(() => registerApplicationInspection(data)).toThrow(
    WebMcpToolNameCollisionError,
  );
  expect(listeners.size).toBe(1);
  dispose();
  dispose();
  expect(listeners.size).toBe(0);
  register.mockRejectedValueOnce(new Error('Browser rejected registration'));
  const failed = registerApplicationInspection(data);
  await expect(failed.ready).rejects.toThrow('Browser rejected registration');
  expect(listeners.size).toBe(0);
  const retry = registerApplicationInspection(data);
  await retry.ready;
  retry();
});

it('revokes a tool when the host disposes its owner during registration', async () => {
  const { data } = owner();
  const register = install();
  register.mockImplementationOnce(() => data.dispose());
  const dispose = registerApplicationInspection(data);
  await dispose.ready;
  expect(register.mock.calls[0][1].signal.aborted).toBe(true);
});
