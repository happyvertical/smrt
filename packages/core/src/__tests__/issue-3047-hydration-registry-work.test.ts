/**
 * smrt#3047: hydrating a SmrtObject must not redo per-class registry work per
 * instance.
 *
 * Reported profile (anytown, ~9,800 hydrated rows per permission resolution):
 * every instance re-imported the manifest loader, re-ran manifest discovery
 * and reconciliation in `ensureManifestLoaded()`, and resolved its class by a
 * linear scan of every registered class. These guards pin the fix:
 *
 * - manifest discovery runs once per class per registry generation, not once
 *   per hydrated row;
 * - simple-name lookups are indexed, not O(registered classes) per call;
 * - both memos are invalidated by registry changes.
 */

import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SmrtCollection } from '../collection.js';
import { field } from '../decorators/index.js';
import { SmrtObject, smrt } from '../index.js';
import { getRegistryGeneration } from '../registry/generation.js';
import { getClasses } from '../registry/shared-state.js';
import type { RegisteredClass } from '../registry/types.js';
import { ObjectRegistry } from '../registry.js';
import { getTestDatabase } from '../testing/database.js';

const discovery = vi.hoisted(() => ({ calls: 0 }));

vi.mock('../manifest/manifest-loader.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../manifest/manifest-loader.js')>();
  return {
    ...actual,
    discoverManifestEntry: (
      ...args: Parameters<typeof actual.discoverManifestEntry>
    ) => {
      discovery.calls++;
      return actual.discoverManifestEntry(...args);
    },
  };
});

@smrt({ idType: 'text' })
class Issue3047Widget extends SmrtObject {
  label: string = '';
  weight: number = 0;
}

class Issue3047WidgetCollection extends SmrtCollection<Issue3047Widget> {
  static readonly _itemClass = Issue3047Widget;
}

@smrt({ tableStrategy: 'sti', idType: 'text' })
class Issue3047Lesson extends SmrtObject {
  @field({ type: 'text' }) label = '';
}

@smrt()
class Issue3047VideoLesson extends Issue3047Lesson {
  @field({ type: 'json' }) payload: { tags: string[] } = { tags: [] };
}

class Issue3047LessonCollection extends SmrtCollection<Issue3047Lesson> {
  static readonly _itemClass = Issue3047Lesson;
}

const ROWS = 1_000;

describe('smrt#3047: per-class registry work is not repeated per instance', () => {
  let db: DatabaseInterface;
  let widgets: Issue3047WidgetCollection;

  beforeEach(async () => {
    db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['Issue3047Widget'],
    });
    widgets = await Issue3047WidgetCollection.create({ db });
  });

  afterEach(async () => {
    await db.close?.();
  });

  it('hydrating many rows reconciles the manifest once, not per row', async () => {
    for (let index = 0; index < ROWS; index++) {
      await db.query(
        `INSERT INTO ${widgets.tableName} (id, slug, context, label, weight) VALUES (?, ?, '', ?, ?)`,
        `w-${index}`,
        `w-${index}`,
        `Widget ${index}`,
        index,
      );
    }

    // Warm: first touch may legitimately discover and reconcile.
    await widgets.list({ limit: 1 });

    discovery.calls = 0;
    const generation = getRegistryGeneration();
    const rows = await widgets.list({});

    expect(rows).toHaveLength(ROWS);
    expect(rows[ROWS - 1]?.label).toBe(`Widget ${ROWS - 1}`);
    // Pre-#3047: one discovery per hydrated row (>= ROWS).
    expect(discovery.calls).toBeLessThanOrEqual(2);
    // Steady-state hydration must not churn the registry.
    expect(getRegistryGeneration()).toBe(generation);
  });

  it('a registry change re-runs reconciliation on the next hydration', async () => {
    await widgets.create({ label: 'one', weight: 1 });
    await widgets.list({});
    discovery.calls = 0;
    await widgets.list({});
    const steady = discovery.calls;

    ObjectRegistry.invalidateInheritanceCache('Issue3047Widget');
    await widgets.list({});
    expect(discovery.calls).toBeGreaterThan(steady);
  });
});

describe('STI hydration field names', () => {
  const size = 250;
  const type = '@happyvertical/smrt-core:Issue3047VideoLesson';
  let db: DatabaseInterface;
  let lessons: Issue3047LessonCollection;

  beforeEach(async () => {
    db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['Issue3047Lesson', 'Issue3047VideoLesson'],
    });
    lessons = await Issue3047LessonCollection.create({ db });
    for (let index = 0; index < size; index++) {
      const key = `lesson-${index.toString().padStart(3, '0')}`;
      await db.query(
        `INSERT INTO ${lessons.tableName} (id, slug, context, label, _meta_type, payload) VALUES (?, ?, '', ?, ?, ?)`,
        key,
        key,
        key,
        type,
        JSON.stringify({ tags: ['lesson'] }),
      );
    }
  });

  afterEach(async () => {
    await db?.close?.();
  });

  it('resolves subtype fields once per warm list and returns distinct hydrated instances', async () => {
    await lessons.list({ limit: 1 });
    const getAllFields = vi.spyOn(ObjectRegistry, 'getAllFields');
    try {
      const rows = await lessons.list({ orderBy: 'id ASC' });
      expect(rows).toHaveLength(size);
      expect(rows.every((row) => row instanceof Issue3047VideoLesson)).toBe(
        true,
      );
      const videoRows = rows as Issue3047VideoLesson[];
      expect(videoRows[0]?.label).toBe('lesson-000');
      expect(videoRows[size - 1]?.label).toBe('lesson-249');
      expect(
        getAllFields.mock.calls.filter(([name]) =>
          name.endsWith('Issue3047VideoLesson'),
        ).length,
      ).toBeLessThanOrEqual(2);

      videoRows[0]?.payload.tags.push('edited');
      expect(videoRows[1]?.payload.tags).toEqual(['lesson']);
      const freshRows = await lessons.list({ orderBy: 'id ASC', limit: 1 });
      expect(freshRows[0]).not.toBe(videoRows[0]);
      expect((freshRows[0] as Issue3047VideoLesson).payload.tags).toEqual([
        'lesson',
      ]);
    } finally {
      getAllFields.mockRestore();
    }
  });

  it.runIf(process.env.SMRT_BENCH_HYDRATION === '1')(
    'reports warmed STI list timings',
    async () => {
      const list = () => lessons.list({ orderBy: 'id ASC' });
      for (let index = 0; index < 3; index++) await list();

      const times: number[] = [];
      for (let index = 0; index < 9; index++) {
        const start = performance.now();
        const rows = await list();
        times.push(performance.now() - start);
        expect(rows).toHaveLength(size);
      }
      times.sort((a, b) => a - b);
      console.info(
        `Hydrating ${size} STI rows took ${times[4]?.toFixed(2)} ms (median of 9 warmed lists)`,
      );
    },
  );
});

describe('smrt#3047: simple-name lookups are indexed', () => {
  const FILLERS = 3_000;
  const fillerKeys: string[] = [];

  function fakeRegistration(name: string): RegisteredClass {
    return {
      name,
      fields: new Map(),
      methods: new Map(),
    } as unknown as RegisteredClass;
  }

  beforeEach(() => {
    const classes = getClasses();
    for (let index = 0; index < FILLERS; index++) {
      const key = `@issue-3047/fillers:Filler${index}`;
      classes.set(key, fakeRegistration(`Filler${index}`));
      fillerKeys.push(key);
    }
  });

  afterEach(() => {
    const classes = getClasses();
    for (const key of fillerKeys.splice(0)) {
      classes.delete(key);
    }
    classes.delete('@issue-3047/late:Issue3047Late');
  });

  it('resolves simple names without scanning every registered class', () => {
    const lookups = 40_000;
    const names = new Array<string | undefined>(lookups);
    const started = performance.now();
    for (let index = 0; index < lookups; index++) {
      names[index] = ObjectRegistry.getClass('issue3047widget')?.name;
    }
    const elapsed = performance.now() - started;
    // Check every result outside the timer so matcher overhead is excluded.
    for (const name of names) {
      expect(name).toBe('Issue3047Widget');
    }
    // Pre-#3047: 40,000 x 3,000+ lowercase comparisons (seconds). Indexed,
    // this is a few ms; the budget leaves wide headroom for slow runners.
    expect(elapsed).toBeLessThan(600);
    expect(ObjectRegistry.findClassesByName('FILLER17')).toHaveLength(1);
    expect(ObjectRegistry.hasClass('filler2999')).toBe(true);
  });

  it('sees registrations and removals made after the index was built', () => {
    expect(ObjectRegistry.getClass('Issue3047Late')).toBeUndefined();

    const classes = getClasses();
    classes.set(
      '@issue-3047/late:Issue3047Late',
      fakeRegistration('Issue3047Late'),
    );
    expect(ObjectRegistry.getClass('issue3047late')?.name).toBe(
      'Issue3047Late',
    );
    expect(ObjectRegistry.hasClass('ISSUE3047LATE')).toBe(true);

    classes.delete('@issue-3047/late:Issue3047Late');
    expect(ObjectRegistry.getClass('Issue3047Late')).toBeUndefined();
    expect(ObjectRegistry.findClassesByName('Issue3047Late')).toHaveLength(0);
  });

  it('single-class relationship lookup does not inspect unrelated field metadata', () => {
    const unrelated = getClasses().get(fillerKeys[0])!;
    const fields = unrelated.fields;
    Object.defineProperty(unrelated, 'fields', {
      configurable: true,
      get() {
        throw new Error('unrelated field metadata was inspected');
      },
    });
    try {
      expect(ObjectRegistry.getRelationships('Issue3047Widget')).toEqual([]);
      expect(() => ObjectRegistry.getRelationshipMap()).toThrow(
        'unrelated field metadata was inspected',
      );
    } finally {
      Object.defineProperty(unrelated, 'fields', {
        configurable: true,
        value: fields,
        writable: true,
      });
    }
  });
});
