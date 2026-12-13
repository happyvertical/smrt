import { describe, expect, it } from 'vitest';
import { validateOperationInput } from './operation-surface.js';

describe('validateOperationInput', () => {
  it('accepts unknown keys only on an object that declares itself open', () => {
    const closed = { type: 'object', properties: {} };
    expect(validateOperationInput(closed, { extra: 1 })).not.toBeNull();
    expect(
      validateOperationInput(
        { ...closed, additionalProperties: false },
        { extra: 1 },
      ),
    ).not.toBeNull();
    expect(
      validateOperationInput(
        { ...closed, additionalProperties: true },
        { extra: 1 },
      ),
    ).toBeNull();
  });
});
