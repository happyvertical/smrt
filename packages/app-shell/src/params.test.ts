import { describe, expect, it } from 'vitest';
import { params } from './params.js';

describe('Kit 3 settings route matcher', () => {
  it.each([
    'appearance',
    'account',
    'layout',
    'shortcuts',
  ])('preserves the accepted section %s as the route parameter', async (value) => {
    expect(await params.settingsSection['~standard'].validate(value)).toEqual({
      value,
    });
  });
  it.each([
    '',
    'unknown',
    '../account',
    'ACCOUNT',
  ])('rejects invalid section %s', async (value) => {
    expect(
      await params.settingsSection['~standard'].validate(value),
    ).toHaveProperty('issues');
  });
});
