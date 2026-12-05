import { randomUUID } from 'node:crypto';
import { getTestDatabase, recordAiTranscript } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InferenceSettingsHost } from '../server.js';
import {
  createInferenceHistoryMcpTools,
  createInferenceSettingsController,
  InferenceSettingsService,
  inferenceHistoryResponse,
  inferenceTranscriptResponse,
  parseInferenceHistoryRequest,
} from '../server.js';

let db: DatabaseInterface | undefined;
afterEach(async () => {
  await (db as { close?: () => Promise<void> } | undefined)?.close?.();
});
const request = {
  promptKey: 'test.prompt',
  a: { templateHash: 'one' },
  b: { model: 'openai:two' },
};
const own = { userId: 'actor', tenantId: 'tenant-one', can: () => true };
function controller() {
  const compare = vi.fn(async (input) => input);
  const history = vi.fn(async (input) => input);
  const host = {
    settingsService: vi.fn(async () => ({ compare, history })),
  } as unknown as InferenceSettingsHost;
  return {
    reader: createInferenceSettingsController({
      host,
      preferenceStore: vi.fn(),
    }),
    compare,
    history,
    host,
  };
}
describe('recorded prompt readers (#5055)', () => {
  it('MCP executes the same scoped controller and refuses malformed authority and missing permission', async () => {
    const { reader, compare } = controller();
    const tools = createInferenceHistoryMcpTools(reader);
    expect(tools.map((tool) => tool.name)).toEqual([
      'inference_prompt_history',
      'inference_prompt_compare',
    ]);
    const tool = tools[1];
    const principal = {
      id: 'actor',
      tenantId: 'tenant-one',
      scopes: ['inference.customize'],
    };
    await tool.execute({ principal, arguments: request });
    expect(compare).toHaveBeenCalledWith({
      ...request,
      tenantId: 'tenant-one',
    });
    await expect(
      tool.execute({ principal: null, arguments: request }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      tool.execute({
        principal: { ...principal, scopes: [] },
        arguments: request,
      }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      tool.execute({
        principal,
        arguments: { ...request, allowCrossTenant: true },
      }),
    ).rejects.toThrow('Unknown history request field');
  });

  it('binds every allowed request to the verified session tenant', async () => {
    const { reader, compare, history } = controller();
    await reader.compare(own, request);
    await reader.history(own, {
      promptKey: 'test.prompt',
      since: '2026-01-01T00:00:00Z',
    });
    expect(compare).toHaveBeenCalledWith({
      ...request,
      tenantId: 'tenant-one',
    });
    expect(history).toHaveBeenCalledWith({
      promptKey: 'test.prompt',
      tenantId: 'tenant-one',
      since: new Date('2026-01-01T00:00:00Z'),
    });
    await reader.compare({ ...own, tenantId: 'tenant-two' }, request);
    expect(compare.mock.calls[1][0].tenantId).toBe('tenant-two');
  });
  it.each([
    { tenantId: '', can: () => true },
    { tenantId: 'tenant-one', can: () => false },
  ])('refuses before database access for unauthorized context', async (session) => {
    const { reader, host } = controller();
    await expect(reader.compare(session, request)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      reader.history(session, { promptKey: 'test.prompt' }),
    ).rejects.toMatchObject({ status: 403 });
    expect(host.settingsService).not.toHaveBeenCalled();
  });
  it.each([
    { ...request, tenantId: 'other' },
    { ...request, allowCrossTenant: true },
    { ...request, a: { tier: 'good', model: 'bad' } },
    { ...request, a: { unknown: 'bad' } },
    { ...request, b: null },
    { ...request, since: 'bad' },
    { ...request, until: '2025-01-01', since: '2026-01-01' },
    { ...request, transcriptLimit: 501 },
    { ...request, promptKey: '' },
    null,
  ])('rejects malformed inputs and authority fields', (input) => {
    expect(() => parseInferenceHistoryRequest(input, true)).toThrow();
  });
  it('HTTP uses the same controller and returns safe errors', async () => {
    const { reader } = controller();
    const post = (input: unknown) =>
      new Request('https://host/api/inference/compare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
    const success = await inferenceHistoryResponse(reader, own, post(request));
    expect(await success.json()).toMatchObject({ tenantId: 'tenant-one' });
    expect(
      (
        await inferenceHistoryResponse(
          reader,
          own,
          post({ ...request, tenantId: 'other' }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await inferenceHistoryResponse(
          reader,
          { ...own, can: () => false },
          post(request),
        )
      ).status,
    ).toBe(403);
    const failed = await inferenceHistoryResponse(
      {
        ...reader,
        compare: async () => {
          throw new Error('private database host');
        },
      },
      own,
      post(request),
    );
    expect(failed.status).toBe(503);
    expect(await failed.text()).not.toContain('private database');
  });
  it('service delegates to core tenant predicates, global opt-in and missing scope refusal', async () => {
    db = await getTestDatabase({ classes: ['InferenceOverride'] });
    const service = await InferenceSettingsService.create({ db });
    for (const [tenantId, hash] of [
      ['tenant-one', 'one'],
      ['tenant-two', 'secret'],
      [null, 'global'],
    ] as const) {
      await db.query(
        `INSERT INTO _smrt_ai_usage (id, class_name, operation, provider, model, prompt_tokens, completion_tokens, total_tokens, duration, tenant_id, prompt_key, tags, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ...[
          randomUUID(),
          'Test',
          'chat',
          'openai',
          'two',
          1,
          2,
          3,
          10,
          tenantId,
          'test.prompt',
          JSON.stringify({ templateHash: hash }),
          new Date().toISOString(),
        ],
      );
    }
    expect(
      (
        await service.history({
          promptKey: 'test.prompt',
          tenantId: 'tenant-one',
        })
      ).hashes.map((entry) => entry.templateHash),
    ).toEqual(['one']);
    expect(
      (
        await service.history({ promptKey: 'test.prompt', tenantId: null })
      ).hashes.map((entry) => entry.templateHash),
    ).toEqual(['global']);
    expect(
      (
        await service.history({
          promptKey: 'test.prompt',
          allowCrossTenant: true,
        })
      ).hashes,
    ).toHaveLength(3);
    expect(
      (await service.compare({ ...request, tenantId: 'tenant-one' })).a.calls,
    ).toBe(1);
    expect(
      (await service.compare({ ...request, tenantId: 'tenant-two' })).a.calls,
    ).toBe(0);
    await expect(
      service.history({ promptKey: 'test.prompt' }),
    ).rejects.toMatchObject({ code: 'AI_USAGE_TENANT_REQUIRED' });
    await expect(service.compare(request)).rejects.toMatchObject({
      code: 'AI_USAGE_TENANT_REQUIRED',
    });
  });
  it('transcript destination filters by the verified tenant and rejects authority overrides', async () => {
    db = await getTestDatabase({ classes: ['InferenceOverride'] });
    for (const tenantId of ['tenant-one', 'tenant-two'])
      await recordAiTranscript(db, {
        callId: 'shared-call',
        promptKey: 'fusion.entry',
        tenantId,
        operation: 'chat',
        request: JSON.stringify({ tenantId }),
        response: '{}',
        toolEvents: null,
        truncated: false,
        bytes: 2,
      });
    // Fusion seat usage has its own prompt while capture belongs to the entry.
    // Exact-call links must not narrow the transcript by the seat's prompt.
    const seatFiltered = await inferenceTranscriptResponse(
      db,
      own,
      'actor',
      new Request(
        'https://host/api/inference/transcripts?callId=shared-call&promptKey=fusion.seat',
      ),
    );
    expect(await seatFiltered.text()).not.toContain('fusion.entry');
    const response = await inferenceTranscriptResponse(
      db,
      own,
      'actor',
      new Request('https://host/api/inference/transcripts?callId=shared-call'),
    );
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('tenant-one');
    expect(text).toContain('fusion.entry');
    expect(text).not.toContain('tenant-two');
    expect(
      (
        await inferenceTranscriptResponse(
          db,
          own,
          'actor',
          new Request(
            'https://host/api/inference/transcripts?tenantId=tenant-two',
          ),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await inferenceTranscriptResponse(
          db,
          { ...own, can: () => false },
          'actor',
          new Request('https://host/api/inference/transcripts'),
        )
      ).status,
    ).toBe(403);
  });
});
