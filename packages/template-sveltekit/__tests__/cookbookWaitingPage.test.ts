import { describe, expect, it } from 'vitest';
import {
  externalHost,
  raiserKind,
} from '../cookbook-template/src/lib/waiting.js';

describe('question links and raisers', () => {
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
