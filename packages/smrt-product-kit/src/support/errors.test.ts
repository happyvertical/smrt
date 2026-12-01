import { SupportApiError } from '@happyvertical/smrt-support-contract';
import { describe, expect, it } from 'vitest';
import { mapUpstreamError } from './errors.js';

function messageFor(status: number, code: string): string {
  try {
    mapUpstreamError(new SupportApiError(status, code));
  } catch (err) {
    return (err as Error).message;
  }
  return '';
}

describe('mapUpstreamError', () => {
  it('passes a well-formed 400/422 code through', () => {
    expect(messageFor(400, 'title_required')).toBe(
      'Support request rejected: title_required',
    );
    expect(messageFor(422, 'bad_field')).toContain('bad_field');
  });

  it('replaces a malformed code with a generic message', () => {
    for (const code of ['Has Spaces & <b>', 'a'.repeat(41), 'x-y', '']) {
      const message = messageFor(400, code);
      expect(message).toBe('Support request rejected');
    }
  });
});
