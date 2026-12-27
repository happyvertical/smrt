/**
 * Colour palette (smrt#6137): the cookbook `theme.palette` is the same choice
 * as smrt-ui's `ThemeProvider` palette, set through the same names as
 * `set_theme`'s `palette` input. It round-trips through the store, the plan
 * snapshot, the export and the import; the assistant may set it; and the
 * assistant's Undo puts it back.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { parseChange } from '../src/lib/assistant/change.ts';
import { ThemeUndos } from '../src/lib/assistant/theme-undo.svelte.ts';
import { describeTheme as describeThemeParts } from '../src/lib/cookbook/describe.ts';
import { serializeCookbook } from '../src/lib/cookbook/file.ts';
import { cookbookStore } from '../src/lib/cookbook/store.svelte.ts';
import {
  parseCookbook,
  parseCookbookText,
} from '../src/lib/cookbook/validate.ts';
import { libraryState } from '../src/lib/library/state.svelte.ts';
import {
  commandTools,
  createPlannerController,
} from '../src/lib/planner/commands/index.ts';
import { recipes } from '../src/lib/recipes/index.ts';
import { recipeState } from '../src/lib/recipes/state.svelte.ts';
import {
  compactTheme,
  describeTheme,
  parseTheme,
  THEME_PALETTES,
  themeEquals,
} from '../src/lib/theme/theme.ts';

function fresh() {
  recipeState.clear();
  cookbookStore.reset();
  libraryState.active = null;
  return createPlannerController(cookbookStore);
}

beforeEach(() => {
  fresh();
});

describe('theme palette', () => {
  it('lists the shipped palettes and validates against them', () => {
    expect(THEME_PALETTES).toEqual([
      'blue',
      'violet',
      'teal',
      'green',
      'orange',
      'rose',
      'charcoal-gold',
    ]);
    expect(parseTheme({ preset: 'glass', palette: 'charcoal-gold' })).toEqual({
      ok: true,
      theme: { preset: 'glass', palette: 'charcoal-gold' },
    });
    expect(parseTheme({ preset: 'glass', palette: 'teal' })).toEqual({
      ok: true,
      theme: { preset: 'glass', palette: 'teal' },
    });
    for (const bad of [{ palette: 'neon' }, { palette: 3 }, { palette: '' }]) {
      expect(parseTheme(bad).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(compactTheme({ palette: 'rose' })).toEqual({ palette: 'rose' });
    expect(themeEquals({ palette: 'teal' }, undefined)).toBe(false);
    expect(themeEquals({ palette: 'teal' }, { palette: 'teal' })).toBe(true);
    expect(describeTheme({ palette: 'teal', colorScheme: 'dark' })).toBe(
      'glass, teal palette, dark',
    );
    expect(describeThemeParts({ palette: 'teal' })).toContain('Teal palette');
  });

  it('set_theme writes it, keeps it across presets, and reports it', () => {
    const controller = fresh();
    const set = controller.run({
      name: 'set_theme',
      input: { preset: 'studio', palette: 'violet' },
    });
    if (!set.ok) throw new Error(set.error.message);
    expect(cookbookStore.theme).toEqual({
      preset: 'studio',
      palette: 'violet',
    });
    expect(set.snapshot.theme).toMatchObject({ palette: 'violet' });
    expect(set.receipt.summaryPresentation?.parts.map((p) => p.key)).toEqual([
      'cookbook.receipts.theme.preset',
      'cookbook.receipts.theme.palette',
    ]);
    const next = controller.run({
      name: 'set_theme',
      input: { preset: 'material' },
    });
    expect(next.ok).toBe(true);
    expect(cookbookStore.theme?.palette).toBe('violet');
    const unknown = controller.run({
      name: 'set_theme',
      input: { palette: 'neon' },
    });
    expect(unknown.ok).toBe(false);
    expect(cookbookStore.theme?.palette).toBe('violet');
    const cleared = controller.run({
      name: 'set_theme',
      input: { palette: null },
    });
    expect(cleared.ok).toBe(true);
    expect(cookbookStore.theme?.palette).toBeUndefined();
    expect(controller.snapshot().theme.palette).toBeNull();
  });

  it('an absent palette leaves it untouched', () => {
    const controller = fresh();
    controller.run({ name: 'set_theme', input: { palette: 'green' } });
    controller.run({ name: 'set_theme', input: { colorScheme: 'dark' } });
    expect(cookbookStore.theme).toEqual({
      palette: 'green',
      colorScheme: 'dark',
    });
  });

  it('round-trip: store -> snapshot -> export -> import', () => {
    const controller = fresh();
    cookbookStore.setTheme({ preset: 'studio', palette: 'orange' });
    expect(controller.snapshot().theme).toMatchObject({ palette: 'orange' });
    const exported = controller.run({ name: 'export_cookbook', input: {} });
    if (!exported.ok) throw new Error(exported.error.message);
    const text = (exported.data as { text: string }).text;
    expect(JSON.parse(text).theme).toEqual({
      preset: 'studio',
      palette: 'orange',
    });
    const other = fresh();
    expect(other.snapshot().theme.palette).toBeNull();
    const imported = other.run({
      name: 'import_cookbook',
      input: { document: JSON.parse(text), replace: true },
    });
    if (!imported.ok) throw new Error(imported.error.message);
    expect(cookbookStore.theme).toEqual({
      preset: 'studio',
      palette: 'orange',
    });
    const parsed = parseCookbook(
      JSON.parse(serializeCookbook(cookbookStore.snapshot())),
    );
    expect(parsed.ok && parsed.cookbook.theme).toEqual({
      preset: 'studio',
      palette: 'orange',
    });
  });

  it('a saved cookbook naming a palette this build lacks still loads, without the theme', () => {
    const text = JSON.stringify({
      version: 1,
      recipes: ['commerce.sales'],
      policies: [],
      theme: { preset: 'glass', palette: 'from-the-future' },
    });
    expect(parseCookbookText(text).ok).toBe(false);
    const loaded = parseCookbookText(text, { dropUnknownRecipes: true });
    expect(loaded.ok && loaded.cookbook.recipes).toContain('commerce.sales');
    expect(loaded.ok && loaded.cookbook.theme).toBeUndefined();
  });

  it("applying a library cookbook with no theme keeps the person's palette", () => {
    const controller = fresh();
    controller.run({ name: 'set_theme', input: { palette: 'rose' } });
    const applied = controller.run({
      name: 'apply_cookbook',
      input: { id: 'mechanic', replace: true },
    });
    expect(applied.ok).toBe(true);
    expect(cookbookStore.theme?.palette).toBe('rose');
  });

  it('exposes palette on the set_theme tool schema as a catalog enum', () => {
    const tool = commandTools.find((t) => t.name === 'set_theme');
    if (!tool) throw new Error('set_theme is not a tool');
    const props = (
      tool.inputSchema as {
        properties: Record<string, { enum?: unknown[] }>;
      }
    ).properties;
    expect(props.palette.enum).toEqual([...THEME_PALETTES, null]);
  });

  it('the assistant may set a known palette; unknown ids are dropped', () => {
    const change = parseChange(
      JSON.stringify({
        reply: 'ok',
        add: [],
        remove: [],
        theme: { palette: 'teal' },
      }),
      recipes,
    );
    expect(change.theme).toEqual({ palette: 'teal' });
    const bad = parseChange(
      JSON.stringify({
        reply: 'ok',
        add: [],
        remove: [],
        theme: { palette: 'neon' },
      }),
      recipes,
    );
    expect(bad.theme).toEqual({});
  });

  it('Undo puts the previous palette back, or none', () => {
    const controller = fresh();
    const store = {
      read: () => {
        const { palette } = controller.snapshot().theme;
        return palette ? { palette } : undefined;
      },
      write: (next: Parameters<typeof cookbookStore.setTheme>[0]) =>
        cookbookStore.setTheme(next),
    };
    const undos = new ThemeUndos(store);
    controller.run({ name: 'set_theme', input: { palette: 'green' } });
    const ref = undos.record(store.read());
    controller.run({ name: 'set_theme', input: { palette: 'rose' } });
    expect(cookbookStore.theme?.palette).toBe('rose');
    undos.undo(ref.undoId);
    expect(cookbookStore.theme?.palette).toBe('green');
    const none = undos.record(undefined);
    undos.undo(none.undoId);
    expect(cookbookStore.theme).toBeUndefined();
  });
});
