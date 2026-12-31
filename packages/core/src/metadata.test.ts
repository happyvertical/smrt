import { describe, expect, it } from 'vitest';
import {
  type MetadataDefinition,
  type MetadataObservation,
  readMetadata,
} from './metadata';

const subject = {
  tenantId: 'tenant-a',
  type: '@example/places:Place',
  id: 'town',
};
const field: MetadataDefinition = {
  id: 'population',
  type: 'number',
  subjectType: subject.type,
  unit: 'people',
};
const asOf = '2026-01-01T00:00:00Z';
const row: MetadataObservation = {
  subject,
  field: field.id,
  value: 10001,
  unit: 'people',
  evidence: ['e1'],
};
const request = { subject, field, asOf };
const greater = {
  kind: 'condition',
  field: 'population',
  operator: 'gt',
  value: 10000,
} as const;

describe('metadata from authorized owner observations', () => {
  it('uses numeric comparisons on text and native values without modifying storage', () => {
    for (const value of [9999, 10000, 10001]) {
      const text = { ...row, encoding: 'text' as const, value: String(value) };
      const result = readMetadata({ ...request, condition: greater }, [
        text,
        { ...row, value, evidence: ['e2', 'e1'] },
      ]);
      expect(result).toEqual(
        value > 10000 ? [{ value, evidence: ['e1', 'e2'] }] : [],
      );
      expect(text.value).toBe(String(value));
    }
  });
  it('separates present false, zero and empty text from absence', () => {
    for (const [type, value] of [
      ['boolean', false],
      ['number', 0],
      ['string', ''],
    ] as const) {
      const input = {
        ...request,
        field: { ...field, type, unit: undefined },
        condition: {
          kind: 'condition',
          operator: 'isNotNull',
          field: field.id,
        } as const,
      };
      expect(readMetadata(input, [])).toEqual([]);
      expect(
        readMetadata(input, [
          { ...row, value: String(value), unit: undefined, encoding: 'text' },
        ]),
      ).toEqual([{ value, evidence: ['e1'] }]);
    }
  });
  it('keeps an effective-dated correction separate at the exclusive end', () => {
    const history = [
      { ...row, until: asOf },
      {
        ...row,
        from: '2025-12-31T19:00:00-05:00',
        value: 10000,
        evidence: ['e2'],
      },
    ];
    expect(
      readMetadata({ ...request, asOf: '2025-12-31T23:59:59Z' }, history),
    ).toEqual([{ value: 10001, evidence: ['e1'] }]);
    expect(readMetadata(request, history)).toEqual([
      { value: 10000, evidence: ['e2'] },
    ]);
    expect(readMetadata({ ...request, condition: greater }, history)).toEqual(
      [],
    );
  });
  it('rejects unresolved conflicts before filtering and permits distinct repeated values', () => {
    const rows = [row, { ...row, value: 2, evidence: ['other'] }];
    expect(() =>
      readMetadata({ ...request, condition: greater }, rows),
    ).toThrow(/conflict/i);
    expect(
      readMetadata({ ...request, field: { ...field, multiple: true } }, rows),
    ).toHaveLength(2);
  });
  it('reads a repeated professional designation and returns only matching evidence', () => {
    const person = { ...subject, type: '@example/profiles:Person' };
    const definition = {
      id: 'designation',
      type: 'string',
      multiple: true,
      subjectType: person.type,
    } as const;
    const values = ['A', 'B'].map((value) => ({
      subject: person,
      field: definition.id,
      value,
      evidence: [value],
    }));
    expect(
      readMetadata(
        {
          field: definition,
          subject: person,
          asOf,
          condition: {
            kind: 'condition',
            operator: 'eq',
            field: definition.id,
            value: 'B',
          },
        },
        values,
      ),
    ).toEqual([{ value: 'B', evidence: ['B'] }]);
  });
  it('rejects a foreign row even with identical value or expired evidence', () => {
    for (const other of [
      { tenantId: 'tenant-b' },
      { id: 'second' },
      { type: '@example/org:Branch' },
    ]) {
      expect(() =>
        readMetadata(request, [
          row,
          { ...row, subject: { ...subject, ...other }, until: asOf },
        ]),
      ).toThrow(/subject/i);
    }
    expect(() => readMetadata(request, [{ ...row, field: 'area' }])).toThrow();
    expect(() =>
      readMetadata({ ...request, subject: { ...subject, tenantId: '' } }, []),
    ).toThrow();
  });
  it('rejects invalid units, encodings, times, scalars and evidence', () => {
    for (const patch of [
      { unit: 'km' },
      { unit: undefined },
      { value: null },
      { value: false },
      { value: Infinity },
      { value: '42' },
      { value: ' ', encoding: 'text' },
      { value: '0x10', encoding: 'text' },
      { value: '1e999', encoding: 'text' },
      { value: '1e-999', encoding: 'text' },
      { value: '9007199254740993', encoding: 'text' },
      { from: '2025-02-29T00:00:00Z' },
      { from: asOf, until: asOf },
      { evidence: [''] },
      { encoding: 'bogus' },
    ]) {
      expect(() =>
        readMetadata(request, [{ ...row, ...patch } as MetadataObservation]),
      ).toThrow();
    }
    expect(() =>
      readMetadata(
        { ...request, field: { ...field, type: 'boolean', unit: undefined } },
        [{ ...row, unit: undefined, encoding: 'text', value: 'TRUE' }],
      ),
    ).toThrow();
  });
  it('compares normalized instants rather than local clock readings', () => {
    const when = {
      ...field,
      id: 'opened',
      type: 'datetime' as const,
      unit: undefined,
    };
    const observations = [
      { subject, field: when.id, value: '2025-12-31T19:00:00-05:00' },
    ];
    for (const operator of ['eq', 'gte', 'lte', 'gt', 'lt'] as const) {
      const condition = {
        kind: 'condition' as const,
        field: when.id,
        operator,
        value: asOf,
      };
      const values = readMetadata(
        { ...request, field: when, condition },
        observations,
      );
      expect(values).toEqual(
        ['lt', 'gt'].includes(operator)
          ? []
          : [{ value: '2026-01-01T00:00:00.000Z', evidence: [] }],
      );
    }
  });
  it('requires an exact scope even for explicitly shared records', () => {
    const shared = { ...subject, tenantId: null };
    const read = { ...request, subject: shared };
    const globalRow = { ...row, subject: shared };
    expect(readMetadata(read, [globalRow])).toEqual([
      { value: 10001, evidence: ['e1'] },
    ]);
    expect(() => readMetadata(request, [globalRow])).toThrow(/subject/i);
    expect(() => readMetadata(read, [row])).toThrow(/subject/i);
    expect(() =>
      readMetadata(
        {
          ...read,
          subject: {
            ...shared,
            tenantId: undefined,
          } as unknown as MetadataObservation['subject'],
        },
        [],
      ),
    ).toThrow(/identifier/i);
  });
  it('keeps normalized dates within the range the reader can consume', () => {
    const when = {
      id: 'opened',
      type: 'datetime',
      subjectType: subject.type,
    } as const;
    const read = { subject, field: when, asOf };
    const observation = {
      subject,
      field: when.id,
      value: '9999-12-31T23:00:00Z',
    };
    const [latest] = readMetadata(read, [observation]);
    const condition = {
      ...greater,
      field: when.id,
      operator: 'eq',
      value: latest.value,
    } as const;
    expect(readMetadata({ ...read, condition }, [observation])).toEqual([
      latest,
    ]);
    for (const value of [
      '9999-12-31T23:00:00-02:00',
      '0000-01-01T00:00:00+01:00',
    ]) {
      expect(() => readMetadata(read, [{ ...observation, value }])).toThrow(
        /year/i,
      );
      expect(() =>
        readMetadata({ ...read, condition: { ...condition, value } }, []),
      ).toThrow(/year/i);
      expect(() => readMetadata({ ...read, asOf: value }, [])).toThrow(/year/i);
      for (const bound of ['from', 'until']) {
        expect(() =>
          readMetadata(read, [{ ...observation, [bound]: value }]),
        ).toThrow(/year/i);
      }
    }
  });
  it('validates the predicate even on empty input', () => {
    for (const patch of [
      { field: 'other' },
      { operator: 'like' },
      { value: '10000' },
      { value: Number.MAX_SAFE_INTEGER + 1 },
      { value: null },
    ]) {
      expect(() =>
        readMetadata(
          { ...request, condition: { ...greater, ...patch } as typeof greater },
          [],
        ),
      ).toThrow();
    }
  });
});
