import { describe, expect, it } from 'vitest';
import {
  approvalHeading,
  describeApproval,
  failureText,
  splitApprovals,
  statusLabel,
} from './approvals.ts';
import type { ApprovalView } from './types.ts';

const view = (over: Partial<ApprovalView>): ApprovalView => ({
  id: 'a',
  status: 'pending',
  summary: 's',
  preview: {},
  action: null,
  requestedBy: 'u',
  decidedBy: '',
  decidedAt: '',
  result: null,
  createdAt: '2026-01-01T00:00:00Z',
  ...over,
});

describe('approval descriptions', () => {
  it('counts archived values for a removed field', () => {
    const d = describeApproval(
      view({
        action: { kind: 'command', command: { type: 'removeField' } },
        preview: { model: 'Chore', field: 'notes', valuesArchived: 1 },
      }),
    );
    expect(d.lines.join(' ')).toContain('Notes from Chore');
    expect(d.lines.join(' ')).toContain('1 stored value will be archived');
    expect(d.destructive).toBe(false);
  });

  it('warns about values that will not convert', () => {
    const d = describeApproval(
      view({
        action: { kind: 'command', command: { type: 'changeFieldType' } },
        preview: {
          model: 'M',
          field: 'f',
          from: 'text',
          to: 'integer',
          withValue: 5,
          convertible: 3,
          failingCount: 2,
        },
      }),
    );
    expect(d.lines.join(' ')).toContain('2 values cannot convert');
  });

  it('carries the code of a new method', () => {
    const d = describeApproval(
      view({
        action: { kind: 'command', command: { type: 'addMethod' } },
        preview: {
          model: 'Chore',
          method: 'complete',
          description: 'Marks done',
          code: 'return 1;',
        },
      }),
    );
    expect(d.blocks).toEqual([
      { title: 'Complete in Chore', code: 'return 1;' },
    ]);
  });

  it('shows every method of an imported template in full', () => {
    const d = describeApproval(
      view({
        action: { kind: 'command', command: { type: 'importTemplate' } },
        preview: {
          models: ['Chore', 'Errand'],
          records: 0,
          methods: [
            {
              model: 'Chore',
              name: 'done',
              description: 'Marks done',
              params: {},
              code: 'return 1;',
            },
            {
              model: 'Errand',
              name: 'wipe',
              description: '',
              params: {},
              code: 'return 2;',
            },
          ],
        },
      }),
    );
    expect(d.lines.join(' ')).toContain('2 code methods');
    expect(d.blocks.map((b) => b.code)).toEqual(['return 1;', 'return 2;']);
    expect(d.blocks[0].title).toContain('Done in Chore');
  });

  it('describes an undo that overwrites newer values', () => {
    const d = describeApproval(
      view({
        action: { kind: 'command', command: { type: 'undo', version: 3 } },
        preview: {
          version: 3,
          undoKinds: [
            {
              kind: 'convertColumn',
              modelLabel: 'Chores',
              fieldLabel: 'Points',
            },
          ],
          replaced: 2,
        },
      }),
    );
    expect(d.lines.join(' ')).toContain('Points in Chores');
    expect(d.lines.join(' ')).toContain(
      'Values written since the type change can be overwritten',
    );
    expect(d.destructive).toBe(false);
  });

  it('flags cleanUp and deletes as permanent', () => {
    const clean = describeApproval(
      view({
        action: { kind: 'command', command: { type: 'cleanUp' } },
        preview: { versions: [1, 2], archivedValues: 7, archivedTables: 1 },
      }),
    );
    expect(clean.destructive).toBe(true);
    expect(clean.lines.join(' ')).toContain('2 older changes');
    expect(
      describeApproval(
        view({ action: { kind: 'record-delete', model: 'Chore', id: 'x' } }),
      ).destructive,
    ).toBe(true);
  });

  it('says which backup a restore uses, what was claimed for it, and that it replaces everything', () => {
    const restore = view({
      action: {
        kind: 'restore-backup',
        choice: {
          source: 'folder',
          folder: '/drive/backups',
          snapshot: 'snap-7',
          originRetired: true,
        },
      },
    });
    expect(approvalHeading(restore)).toBe(
      'Replace everything with this backup?',
    );
    const { destructive, lines } = describeApproval(restore);
    expect(destructive).toBe(true);
    expect(lines).toEqual([
      'Restore from: /drive/backups',
      'snap-7',
      'The computer that made this backup is no longer used with this app',
      'Changes made after the backup are not in it. The replaced data is kept on this computer.',
    ]);
  });

  it('describes a decided apply-batch approval instead of crashing (#6059)', () => {
    const d = describeApproval(
      view({
        status: 'approved',
        action: {
          kind: 'apply-batch',
          batchId: 'b',
          draftId: 'd',
          generation: 1,
          digest: 'x',
          engineDigest: 'y',
        },
        preview: { changes: ['Adds Chore', 'Adds Room'], overwrites: [] },
      }),
    );
    expect(d.lines).toEqual(['Adds Chore', 'Adds Room']);
  });

  it('never returns undefined for an unrecognised action kind', () => {
    const d = describeApproval(
      view({ action: { kind: 'future-kind' } as never }),
    );
    expect(d.lines).toEqual([]);
    expect(d.blocks).toEqual([]);
  });

  it('handles a missing action and splits by status', () => {
    expect(describeApproval(view({})).lines).toEqual([]);
    const s = splitApprovals([view({}), view({ status: 'denied' })]);
    expect(s.pending).toHaveLength(1);
    expect(s.decided).toHaveLength(1);
  });

  it('reads a failure message from the result', () => {
    expect(
      failureText(view({ status: 'failed', result: { error: 'boom' } })),
    ).toBe('boom');
    expect(failureText(view({ status: 'approved' }))).toBeNull();
    // An approval left executing (#5486) is neither done nor failed.
    expect(statusLabel('unknown')).toBe('Outcome unknown');
    expect(failureText(view({ status: 'unknown' }))).toMatch(/not known/);
  });
});

for (const [type, preview, expected] of [
  [
    'mergeRecords',
    {
      modelLabel: 'Customers',
      keepLabel: 'Acme',
      removed: 2,
      references: { Order: 3 },
      referenceLabels: { Order: 'Orders' },
    },
    ['2 records in Customers', '3 references in Orders'],
  ],
  [
    'extractModel',
    {
      modelLabel: 'Orders',
      fieldLabel: 'Customer name',
      intoLabel: 'Customers',
      rows: 4,
      create: 2,
      matched: 1,
      distinct: 3,
      folded: 1,
    },
    [
      'Customer name',
      '4 records',
      '2 linked records created',
      '1 existing record matched',
    ],
  ],
  [
    'loadRecords',
    { modelLabel: 'Orders', insert: 1, update: 2, unchanged: 3, rejected: 0 },
    [
      'Orders',
      '1 inserted, 2 updated, 3 unchanged, 0 rejected',
      'overwrite stored values',
    ],
  ],
  [
    'setCalculation',
    {
      modelLabel: 'Orders',
      fieldLabel: 'Invoice total',
      rows: 4,
      withValue: 2,
    },
    ['Invoice total', '4 records', '2 stored values will be overwritten'],
  ],
] as const) {
  it(`explains ${type} using reviewed counts and human labels`, () => {
    const description = describeApproval(
      view({ action: { kind: 'command', command: { type } }, preview }),
    );
    for (const text of expected)
      expect(description.lines.join(' ')).toContain(text);
    expect(description.lines.join(' ')).toContain('Undo restores');
  });
}

it('shows every value an operation was asked with, at any depth', async () => {
  const { inputLines } = await import('./approvals.ts');
  const words = (name: string) => name.toUpperCase();
  expect(
    inputLines(
      {
        operationId: 'k',
        note: 'x',
        all: true,
        ids: ['a', 'b'],
        lines: [{ skuId: 's', qty: 3 }],
        empty: '',
        cleared: null,
        none: [],
        absent: undefined,
      },
      words,
    ),
  ).toEqual([
    'NOTE: x',
    'ALL: true',
    'IDS 1: a',
    'IDS 2: b',
    'LINES 1 · SKUID: s',
    'LINES 1 · QTY: 3',
    'EMPTY: —',
    'CLEARED: —',
    'NONE: —',
  ]);
});
