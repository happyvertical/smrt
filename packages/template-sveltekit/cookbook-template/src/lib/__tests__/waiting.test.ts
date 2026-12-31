import { describe, expect, it } from 'vitest';
import { externalHost, raiserKind } from '../waiting.js';

describe('cookbook waiting helpers', () => {
  it('extracts HTTPS hosts and rejects non-HTTPS links', () => {
    expect(externalHost('https://example.com/review')).toBe('example.com');
    expect(externalHost('http://example.com/review')).toBe('');
  });

  it('classifies assistant, client, and earlier question raisers', () => {
    expect(raiserKind('assistant:conv-1')).toBe('assistant');
    expect(raiserKind('client:desktop#cred-1')).toBe('client');
    expect(raiserKind('assistant')).toBe('earlier');
  });
});
