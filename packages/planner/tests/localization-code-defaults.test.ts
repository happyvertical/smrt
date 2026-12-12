import { expect, it, vi } from 'vitest';
import { messageCatalog } from '../src/lib/i18n/catalog.ts';

const { absent } = vi.hoisted(() => ({ absent: new Set<string>() }));
vi.mock('@happyvertical/smrt-ui/i18n/registry', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@happyvertical/smrt-ui/i18n/registry')
    >();
  return {
    ...actual,
    getRegisteredDefault: (key: string) =>
      absent.has(key) ? undefined : actual.getRegisteredDefault(key),
  };
});
const englishRows = messageCatalog.messages.filter(
  (row) => row.locale === 'en',
);
const oldIds = new Set(englishRows.map((row) => row.key));
const oldKeys = new Map(englishRows.map((row) => [row.template, row.key]));

it('keeps all public keys and defaults with exact duplicate-template reverse precedence', async () => {
  const { plannerDefaultKeys, plannerCodeDefault } = await import(
    '../src/lib/i18n/code-defaults.ts'
  );
  const { translatePlannerStock } = await import('../src/lib/i18n/stock.ts');
  const { english } = await import('../src/lib/i18n/translate.ts');
  expect(plannerDefaultKeys).toEqual([...oldIds].sort());
  expect(plannerDefaultKeys).toHaveLength(908);
  for (const row of englishRows) {
    expect(plannerCodeDefault(row.key)).toBe(row.template);
    expect(english(row.key)).toBe(row.template);
    expect(translatePlannerStock(row.key, (key) => `host:${key}`)).toBe(
      `host:${row.key}`,
    );
    expect(translatePlannerStock(row.template, (key) => `host:${key}`)).toBe(
      `host:${oldIds.has(row.template) ? row.template : oldKeys.get(row.template)}`,
    );
  }
  expect(translatePlannerStock('Export tab', (key) => key)).toBe(
    'planner.copy.export_tab_101292',
  );
  const duplicates = englishRows.filter(
    (row, index) =>
      englishRows.findIndex((other) => other.template === row.template) !==
      index,
  );
  expect(duplicates.length).toBeGreaterThan(0);
  for (const row of duplicates)
    expect(translatePlannerStock(row.template, (key) => key)).toBe(
      oldKeys.get(row.template),
    );
});

it('keeps unknown/custom text, literal braces and explicit request overrides exact', async () => {
  const { defineMessages } = await import(
    '@happyvertical/smrt-ui/i18n/registry'
  );
  const { translatePlannerStock, renderPlannerMessage } = await import(
    '../src/lib/i18n/stock.ts'
  );
  const { english } = await import('../src/lib/i18n/translate.ts');
  defineMessages({
    'custom.host.literal': 'A custom {name} label',
    'custom.host.same_english': 'AI models',
  });
  const t = (key: string) =>
    key === 'planner.copy.ai_models_35b8cb' ? '' : `host:${key}`;
  for (const text of [
    'Custom {name} untouched',
    'custom.host.literal',
    'custom.host.same_english',
    'A custom {name} label',
    'unknown.key',
    '',
  ]) {
    expect(translatePlannerStock(text, t)).toBe(text);
    expect(english(text)).toBe(text);
  }
  expect(translatePlannerStock('AI models', t)).toBe('');
  expect(renderPlannerMessage('AI models', t)).toBe('AI models');
  expect(
    renderPlannerMessage({ key: 'planner.copy.ai_models_35b8cb' }, t),
  ).toBe('');
  expect(
    english('planner.captions.cookbook_title', { name: 'Mi café {name}' }),
  ).toBe('Mi café {name} cookbook');
  expect(english('planner.captions.cookbook_title', { name: null })).toBe(
    ' cookbook',
  );
});

it('does not invent reverse matches when a finite registered default is absent', async () => {
  absent.add('planner.copy.ai_models_35b8cb');
  vi.resetModules();
  try {
    const { plannerCodeDefault } = await import(
      '../src/lib/i18n/code-defaults.ts'
    );
    const { english } = await import('../src/lib/i18n/translate.ts');
    const { translatePlannerStock } = await import('../src/lib/i18n/stock.ts');
    expect(plannerCodeDefault('planner.copy.ai_models_35b8cb')).toBeUndefined();
    expect(english('planner.copy.ai_models_35b8cb')).toBe(
      'planner.copy.ai_models_35b8cb',
    );
    // A finite key still delegates to the request translator; absence only removes its reverse match.
    expect(
      translatePlannerStock('planner.copy.ai_models_35b8cb', () => 'Host AI'),
    ).toBe('Host AI');
    expect(translatePlannerStock('AI models', (key) => key)).toBe('AI models');
  } finally {
    absent.clear();
    vi.resetModules();
  }
});
