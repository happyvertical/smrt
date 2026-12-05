import { describe, expect, it } from 'vitest';
import { enumValueLabelMessageKey } from '../ui-metadata';

const objectRef = '@happyvertical/smrt-analytics:AnalyticsDataStream';
describe('enum caption key conventions', () => {
  it('preserves exact canonical tokens and npm namespace while keeping case and punctuation distinct', () => {
    expect(
      enumValueLabelMessageKey(objectRef, 'streamType', 'WEB_DATA_STREAM'),
    ).toBe(
      'analytics.fields.AnalyticsDataStream.streamType.values.WEB_DATA_STREAM.label',
    );
    expect(
      enumValueLabelMessageKey(
        '@happyvertical/smrt-human-resources:Employee',
        'status',
        'full-time',
      ),
    ).toBe('human_resources.fields.Employee.status.values.full-time.label');
    const tokens = ['A', 'a', 'a-b', 'a_b', 'singleDevice', 'singledevice'];
    const keys = tokens.map((value) =>
      enumValueLabelMessageKey(objectRef, 'streamType', value),
    );
    expect(new Set(keys).size).toBe(tokens.length);
    tokens.forEach((value, index) => {
      expect(keys[index]).toContain(`.values.${value}.label`);
    });
  });
  it('rejects blank sentinels, nonstring enums and malformed keys without coercion', () => {
    for (const value of [
      '',
      ' ',
      '\t',
      'a.b',
      'a b',
      'a/b',
      'é',
      'a$',
      1,
      true,
      null,
      undefined,
      {},
      [],
    ]) {
      expect(
        enumValueLabelMessageKey(objectRef, 'streamType', value),
      ).toBeUndefined();
    }
    for (const identity of [
      'AnalyticsDataStream',
      'analytics:AnalyticsDataStream',
      '@app/store:AnalyticsDataStream',
      '@other/smrt-analytics:AnalyticsDataStream',
      '@happyvertical/smrt-analytics:Bad.Class',
    ]) {
      expect(
        enumValueLabelMessageKey(identity, 'streamType', 'active'),
      ).toBeUndefined();
    }
    for (const field of ['', 'bad.field', 'bad-field', 'white space'])
      expect(
        enumValueLabelMessageKey(objectRef, field, 'active'),
      ).toBeUndefined();
  });
  it('returns a convention for future valid tokens without claiming enum membership or translation availability', () => {
    expect(
      enumValueLabelMessageKey(objectRef, 'streamType', 'future_TOKEN'),
    ).toBe(
      'analytics.fields.AnalyticsDataStream.streamType.values.future_TOKEN.label',
    );
  });
});
