/**
 * The Switch row and the TagsInput remove button declare 44px touch targets.
 * Button and field targets are measured by the preset density browser tests.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd().endsWith('packages/smrt-ui')
  ? process.cwd()
  : join(process.cwd(), 'packages/smrt-ui');
const read = (path: string) =>
  readFileSync(join(root, 'src/components', path), 'utf8');

describe('phone touch targets', () => {
  it('Switch is at least 44px tall on phones', () => {
    expect(read('forms/Switch.svelte')).toMatch(
      /@media \(max-width: 48rem\)\s*\{\s*\.smrt-switch__root\s*\{\s*min-block-size:\s*2\.75rem/,
    );
  });

  it('TagsInput remove buttons are 44px on phones and touch screens', () => {
    const source = read('forms/TagsInput.svelte');
    const start = source.indexOf(
      '@media (max-width: 48rem), (pointer: coarse)',
    );
    expect(start).toBeGreaterThan(-1);
    const block = source.slice(start, source.indexOf('\n  }', start));
    expect(block).toMatch(
      /\.smrt-tags-input__tag button\s*\{[^}]*min-inline-size:\s*2\.75rem/,
    );
    expect(block).toMatch(
      /\.smrt-tags-input__tag button\s*\{[^}]*min-block-size:\s*2\.75rem/,
    );
  });

  it('Dropdown menu rows are at least 44px tall', () => {
    expect(read('ui/Dropdown.svelte')).toMatch(
      /\.smrt-dropdown__item\s*\{[^}]*min-block-size:\s*2\.75rem/,
    );
  });
});
