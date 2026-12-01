import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)
      ? [path]
      : [];
  });
}

describe('kit source', () => {
  it('names no product or game in code or comments', () => {
    // Products are configured by variables; none may be baked in.
    const banned = /boxbones|warrior|in-game|\bbb-|bbg1/i;
    for (const file of sources(root)) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(banned);
    }
  });

  it('reads support settings only through the three binding variables', () => {
    const names = new Set<string>();
    for (const file of sources(root)) {
      for (const match of readFileSync(file, 'utf8').matchAll(
        /WORK_[A-Z_]+/g,
      )) {
        names.add(match[0]);
      }
    }
    expect([...names].sort()).toEqual([
      'WORK_SUPPORT_PRODUCT_KEY',
      'WORK_SUPPORT_SECRET',
      'WORK_SUPPORT_URL',
    ]);
  });
});
