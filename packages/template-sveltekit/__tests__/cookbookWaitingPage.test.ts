import { describe, expect, it } from 'vitest';
import {
  byUrgencyThenAge,
  externalHost,
  raiserKind,
} from '../cookbook-template/src/lib/waiting.js';

const row = (id: string, urgency: string, askedAt: string | null) => ({
  id,
  urgency,
  askedAt,
});

describe('the waiting page order and links', () => {
  it('sorts by urgency, then oldest first, then id, whatever order the rows arrive in', () => {
    const rows = [
      row('e', 'low', '2026-01-01T00:00:00Z'),
      row('d', 'normal', '2026-01-03T00:00:00Z'),
      row('c', 'normal', '2026-01-02T00:00:00Z'),
      row('b', 'urgent', '2026-01-05T00:00:00Z'),
      row('a', 'high', '2026-01-04T00:00:00Z'),
      row('f', 'normal', '2026-01-02T00:00:00Z'),
      row('g', 'unheard-of', null),
    ];
    const expected = ['b', 'a', 'g', 'c', 'f', 'd', 'e'];
    expect([...rows].sort(byUrgencyThenAge).map((r) => r.id)).toEqual(expected);
    expect(
      [...rows]
        .reverse()
        .sort(byUrgencyThenAge)
        .map((r) => r.id),
    ).toEqual(expected);
  });

  it('names the host of an https link and nothing for an in-app or unusable one', () => {
    expect(externalHost('https://Example.com/a/b?c=1')).toBe('example.com');
    expect(externalHost('https://xn--bcher-kva.example:8443/x')).toBe(
      'xn--bcher-kva.example:8443',
    );
    for (const link of [
      '',
      '/m/customers',
      'http://example.com',
      'javascript:alert(1)',
      'https://',
    ])
      expect(externalHost(link), link).toBe('');
  });

  it('labels an item from before per-conversation roots neutrally', () => {
    expect(raiserKind('assistant:thread-1')).toBe('assistant');
    expect(raiserKind('client:Claude Desktop#tok-1')).toBe('client');
    for (const root of [
      'assistant',
      'assistant:',
      'client:Claude Desktop',
      'client:',
      '',
      undefined,
    ])
      expect(raiserKind(root), String(root)).toBe('earlier');
  });
});
