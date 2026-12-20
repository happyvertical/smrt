import { createSheet, createWorkbook, getSpreadsheets } from '@happyvertical/spreadsheets';
import type { EngineCatalog } from '@happyvertical/smrt-core/cookbook/engine';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createCompositionProposal, resolveCompositionProposal, type CompositionSource, type StoredComposition } from '../host/workbook-composition.js';
import { reviseWorkbookComposition, type WorkbookRevisionGrant } from '../host/workbook-revision.js';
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

function fixture(content = JSON.stringify(valid)) {
  const chat = vi.fn(async (..._args: Parameters<WorkbookRevisionGrant['ai']['chat']>) => ({ content, finishReason: 'stop' as const }));
  const grant = { revision: 'local-choice', ai: { chat } };
  const authorize = vi.fn(async () => grant as typeof grant | null);
  return { chat, grant, authorize, run: (note = 'Add scheduling') => reviseWorkbookComposition({ catalog, stored, source, note, authorize }) };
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
    '{ partial',
    JSON.stringify({ ...valid, tools: [] }),
    JSON.stringify({ ...valid, recipes: [{ id: 'not-installed', selected: true }] }),
    JSON.stringify({ ...valid, recipes: [{ id: 'events.calendar', selected: 'yes' }] }),
    JSON.stringify({ ...valid, recipes: [...valid.recipes, ...valid.recipes] }),
    JSON.stringify({ ...valid, mappings: [{ hint: 0, field: 'unapproved', column: 1 }] }),
    JSON.stringify({ ...valid, mappings: [{ hint: 0, field: 'status', column: 999 }] }),
    JSON.stringify({ ...valid, mappings: [{ hint: 999, field: 'status', column: 1 }] }),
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
  });
});
