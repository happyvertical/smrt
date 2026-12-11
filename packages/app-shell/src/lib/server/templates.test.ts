import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCatalog } from './templates.ts';

const entry = (id: string, name = 'Mine') => ({
  id,
  name,
  description: 'x',
  icon: 'list',
  template: {
    format: 1,
    definition: {
      format: 1,
      name,
      recipes: [],
      models: { Thing: { fields: { title: { type: 'text' } } } },
    },
  },
});

describe('the product catalog', () => {
  it('is the shipped list with no configuration', () => {
    expect(
      buildCatalog({})
        .list()
        .map((t) => t.id),
    ).toContain('contacts');
  });

  it('adds a product directory of templates, lets one replace a shipped id, and hides by id', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tpl-'));
    writeFileSync(
      join(dir, 'a.template.json'),
      JSON.stringify(entry('garden')),
    );
    writeFileSync(
      join(dir, 'b.template.json'),
      JSON.stringify(entry('contacts', 'Neighbours')),
    );
    writeFileSync(join(dir, 'broken.template.json'), '{ nope');
    writeFileSync(join(dir, 'notes.txt'), 'ignored');
    const warnings: string[] = [];
    const catalog = buildCatalog(
      {
        SMRT_APP_SHELL_TEMPLATES_DIR: dir,
        SMRT_APP_SHELL_TEMPLATES_HIDE: 'appointments, jobs-quotes',
      },
      (m) => warnings.push(m),
    );
    const list = catalog.list();
    expect(list.map((t) => t.id)).toContain('garden');
    expect(list.find((t) => t.id === 'contacts')).toMatchObject({
      name: 'Neighbours',
      source: 'product',
    });
    expect(list.map((t) => t.id)).not.toContain('appointments');
    expect(list.map((t) => t.id)).not.toContain('jobs-quotes');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('broken.template.json');
  });

  it('says so when the directory cannot be read and still lists the shipped set', () => {
    const warnings: string[] = [];
    const list = buildCatalog(
      { SMRT_APP_SHELL_TEMPLATES_DIR: '/nope/missing' },
      (m) => warnings.push(m),
    ).list();
    expect(list.length).toBeGreaterThan(0);
    expect(warnings[0]).toContain('not readable');
  });
});
