import { createSheet, createWorkbook, getSpreadsheets } from '@happyvertical/spreadsheets';
import type { EngineCatalog } from '@happyvertical/smrt-core/cookbook/engine';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createCompositionProposal, resolveCompositionProposal, type CompositionSource, type StoredComposition } from '../host/workbook-composition.js';
import { reviseWorkbookComposition, type WorkbookRevisionGrant, workbookRevisionPayload } from '../host/workbook-revision.js';
import { inspectNativeWorkbook } from '../host/workbook.js';

const catalog: EngineCatalog = {
  recipes: [
    { id: 'projects.tracker', label: 'Track projects', models: ['@fixture/owner:Project'], nav: [], requires: [] },
    { id: 'events.calendar', label: 'Schedule events', models: ['@fixture/owner:Event'], nav: [], requires: [] },
  ],
  models: ['Project', 'Event'].map((name) => ({ id: `@fixture/owner:${name}`, name, packageId: 'fixture' })),
};
let source: CompositionSource;
let stored: StoredComposition;

beforeAll(async () => {
  const sheet = createSheet('Projects');
  [['Task', 'Status', 'Assignee'], ['PRIVATE_TASK_SAMPLE', 'Open', 'Person A'], ['Task B', 'Closed', 'Person B']].forEach((row, r) => row.forEach((value, c) => sheet.cells.set(r + 1, c + 1, { type: 'text', value })));
  const bytes = await (await getSpreadsheets({ type: 'xlsx' })).write(createWorkbook([sheet]));
  source = { inspection: await inspectNativeWorkbook(bytes), draftDigest: 'draft-secret' };
  stored = createCompositionProposal(catalog, 'provider-secret', 'upload-secret', source)!;
  expect(stored.proposal.mappingHints.length).toBeGreaterThan(0);
});

const valid = { status: 'revise', recipes: [{ id: 'events.calendar', selected: true }], mappings: [] };

function fixture(content = JSON.stringify(valid), format?: WorkbookRevisionGrant['format']) {
  const chat = vi.fn<WorkbookRevisionGrant['ai']['chat']>(async () => ({ content, finishReason: 'stop' }));
  const grant = { revision: 'local-choice', ai: { chat }, format };
  const authorize = vi.fn<() => Promise<WorkbookRevisionGrant | null>>(async () => grant);
  return { chat, grant, authorize, run: (note: string | null = 'Add scheduling') => reviseWorkbookComposition({ catalog, stored, source, note: note ?? undefined, authorize }) };
}

describe('bounded conversational composition revision', () => {
  it('transmits only structural evidence and returns a new reviewable proposal', async () => {
    const f = fixture();
    const before = structuredClone(stored);
    const revised = await f.run();
    expect(revised.status).toBe('revised');
    if (revised.status !== 'revised') throw new Error('revision unavailable');
    expect(revised.composition.proposal.id).not.toBe(stored.proposal.id);
    expect(resolveCompositionProposal(catalog, revised.composition)?.document.recipes).toContain('events.calendar');
    expect(stored).toEqual(before);
    expect(f.authorize).toHaveBeenCalledTimes(2);
    expect(f.chat).toHaveBeenCalledExactlyOnceWith(expect.any(Array), expect.objectContaining({ responseFormat: { type: 'json_schema', json_schema: expect.objectContaining({ name: 'workbook_revision' }) } }));
    const outbound = JSON.stringify(f.chat.mock.calls);
    expect(outbound).toContain('Track projects');
    expect(outbound).toContain('Assignee');
    expect(outbound).toContain('typeCounts');
    for (const secret of ['PRIVATE_TASK_SAMPLE', 'Person A', 'upload-secret', 'provider-secret', 'draft-secret', source.inspection.sourceDigest]) expect(outbound).not.toContain(secret);
    expect(f.chat.mock.calls[0][1]).not.toHaveProperty('tools');
  });

  it('accepts only verified mapping columns and preserves all other fields', async () => {
    const hint = stored.proposal.mappingHints[0];
    const field = Object.keys(hint.fields)[0];
    const column = hint.availableColumns.find((candidate) => candidate.column !== hint.fields[field])!.column;
    const f = fixture(JSON.stringify({ status: 'revise', recipes: [], mappings: [{ hint: 0, field, column }] }));
    const result = await f.run('Use the other column');
    expect(result.status).toBe('revised');
    if (result.status !== 'revised') throw new Error('mapping unavailable');
    expect(result.composition.proposal.mappingHints[0].fields).toEqual({ ...hint.fields, [field]: column });
  });

  it.each([
    ['json_schema', 'json_schema'],
    ['json_object', 'json_object'],
    ['text', undefined],
  ] as const)('uses the authorized %s format for one tool-free call', async (format, expected) => {
    const f = fixture(JSON.stringify(valid), format);
    expect(await f.run()).toMatchObject({ status: 'revised' });
    expect(f.chat).toHaveBeenCalledTimes(1);
    const [messages, options] = f.chat.mock.calls[0];
    expect(messages).toEqual(workbookRevisionPayload({ stored, source, note: '  Add scheduling  ' }));
    expect(options?.responseFormat?.type).toBe(expected);
    expect(options).toMatchObject({ toolChoice: 'none', continueOnLength: false, maxTokens: 2048 });
    expect(options).not.toHaveProperty('tools');
  });

  it('explicitly interprets the same workbook structure shown during disclosure', async () => {
    const f = fixture(JSON.stringify({ status: 'revise', recipes: [], mappings: [] }));
    const disclosed = workbookRevisionPayload({ stored, source });
    expect(disclosed).not.toBeNull();
    const payload = JSON.parse(disclosed![1].content);
    expect(payload).toMatchObject({ operation: 'interpret', workbook: [{ name: 'Projects' }] });
    expect(disclosed![1].content).not.toContain('PRIVATE_TASK_SAMPLE');
    expect(payload).not.toHaveProperty('ownerRequest');
    expect(await f.run(null)).toMatchObject({ status: 'revised' });
    expect(f.chat.mock.calls[0][0]).toEqual(disclosed);
  });

  it('rejects an oversized multi-byte disclosure before asking for a grant', async () => {
    const { authorize, chat } = fixture();
    const oversized = {
      ...stored,
      proposal: {
        ...stored.proposal,
        recipes: stored.proposal.recipes.map((recipe) => ({
          ...recipe,
          label: '你'.repeat(10_000),
        })),
      },
    };
    expect(workbookRevisionPayload({ stored: oversized, source })).toBeNull();
    expect(await reviseWorkbookComposition({ catalog, stored: oversized, source, authorize })).toEqual({ status: 'unsupported' });
    expect(authorize).not.toHaveBeenCalled();
    expect(chat).not.toHaveBeenCalled();
  });

  it('honors the exact selected provider request and output caps without retrying', async () => {
    const f = fixture(undefined, 'text');
    const restricted = { ...f.grant, maxInputBytes: 8, maxOutputTokens: 1024 };
    f.authorize.mockResolvedValue(restricted);
    expect(await f.run()).toEqual({ status: 'unsupported' });
    expect(f.chat).not.toHaveBeenCalled();
    f.authorize.mockResolvedValue({ ...restricted, maxInputBytes: 16 * 1024 });
    expect(await f.run()).toMatchObject({ status: 'revised' });
    expect(f.chat).toHaveBeenCalledExactlyOnceWith(expect.any(Array), expect.objectContaining({ maxTokens: 1024 }));
  });

  it.each([
    '{ partial',
    JSON.stringify({ ...valid, tools: [] }),
    JSON.stringify({ ...valid, recipes: [{ id: 'not-installed', selected: true }] }),
    JSON.stringify({ ...valid, recipes: [{ id: 'events.calendar', selected: 'yes' }] }),
    JSON.stringify({ ...valid, recipes: [...valid.recipes, ...valid.recipes] }),
    JSON.stringify({ ...valid, mappings: [{ hint: 0, field: 'unapproved', column: 1 }] }),
    JSON.stringify({ ...valid, mappings: [{ hint: 0, field: 'status', column: 999 }] }),
    JSON.stringify({ ...valid, mappings: [{ hint: 999, field: 'status', column: 1 }] }),
    '\`\`\`json\n' + JSON.stringify(valid) + '\n\`\`\`',
    ' '.repeat(16000) + JSON.stringify(valid),
  ])('rejects malformed or unoffered changes', async (output) => {
    expect(await fixture(output).run()).toEqual({ status: 'invalid' });
  });

  it('preserves the proposal when the request is unsupported or empty', async () => {
    expect(await fixture(JSON.stringify({ status: 'unsupported', recipes: [], mappings: [] })).run()).toEqual({ status: 'unsupported' });
    expect(await fixture(JSON.stringify({ status: 'revise', recipes: [], mappings: [] })).run()).toEqual({ status: 'unsupported' });
    const f = fixture();
    expect(await f.run('')).toEqual({ status: 'invalid' });
    expect(f.authorize).not.toHaveBeenCalled();
  });

  it('refuses a missing or changed grant and provider failures', async () => {
    const denied = fixture();
    denied.authorize.mockResolvedValue(null);
    expect(await denied.run()).toEqual({ status: 'unavailable' });
    expect(denied.chat).not.toHaveBeenCalled();
    const revoked = fixture();
    revoked.authorize.mockResolvedValueOnce(revoked.grant).mockResolvedValueOnce(null);
    expect(await revoked.run()).toEqual({ status: 'changed' });
    const changed = fixture();
    changed.authorize.mockResolvedValueOnce(changed.grant).mockResolvedValueOnce({ ...changed.grant, revision: 'different' });
    expect(await changed.run()).toEqual({ status: 'changed' });
    const failed = fixture();
    failed.chat.mockRejectedValue(new Error('private provider failure'));
    expect(await failed.run()).toEqual({ status: 'unavailable' });
    expect(failed.chat).toHaveBeenCalledTimes(1);
  });

  it('rejects provider tool calls, refusals, continuation, and incomplete finishes', async () => {
    const content = JSON.stringify(valid);
    const responses: Awaited<ReturnType<WorkbookRevisionGrant['ai']['chat']>>[] = [
      { content, finishReason: 'tool_calls', toolCalls: [{ id: '1', type: 'function', function: { name: 'unoffered', arguments: '{}' } }] },
      { content, finishReason: 'refusal' },
      { content, truncated: true },
      { content, parts: 2 },
      { content, finishReason: 'length' },
    ];
    for (const response of responses) {
      const f = fixture();
      f.chat.mockResolvedValue(response);
      expect(await f.run()).toEqual({ status: 'invalid' });
      expect(f.chat).toHaveBeenCalledTimes(1);
    }
  });

  it('aborts oversized streamed output even if the provider then returns valid JSON', async () => {
    const f = fixture();
    f.chat.mockImplementation(async (_, options) => {
      options?.onProgress?.('你'.repeat(6_000));
      expect(options?.signal?.aborted).toBe(true);
      return { content: JSON.stringify(valid), finishReason: 'stop' };
    });
    expect(await f.run()).toEqual({ status: 'invalid' });
  });

  it('never sends once the request has been cancelled during authorization', async () => {
    const f = fixture();
    const controller = new AbortController();
    f.authorize.mockImplementationOnce(async () => {
      controller.abort();
      return f.grant;
    });
    expect(await reviseWorkbookComposition({
      catalog, stored, source, note: 'Add scheduling', authorize: f.authorize,
      signal: controller.signal,
    })).toEqual({ status: 'unavailable' });
    expect(f.chat).not.toHaveBeenCalled();
  });
});
