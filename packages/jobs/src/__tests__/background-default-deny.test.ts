/**
 * Background execution is default-deny (S5 audit #1402): only a marked method
 * may be enqueued, scheduled or dispatched, and a job or schedule written
 * before the mark existed fails visibly instead of retrying or vanishing.
 */
import {
  applyPendingDecoratorRegistrations,
  getTestDatabase,
  ObjectRegistry,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BackgroundMethodNotEligibleError,
  backgroundEligible,
  isBackgroundEligibleMethod,
} from '../background-policy.js';
import { McpTaskStore, taskFromJob } from '../mcp-task.js';
import { withBackgroundJobs } from '../object-extension.js';
import { createTaskRunner, type TaskRunner } from '../runner.js';
import { createScheduleRunner } from '../schedule-runner.js';
import { SmrtJobCollection } from '../smrt-job.js';
import { enablePgliteJobs } from '../worker-liveness.js';

let constructed = 0;
let calls = 0;

@smrt({ api: false, cli: false, mcp: false })
class DenyProbe extends SmrtObject {
  constructor(options: SmrtObjectOptions = {}) {
    super(options);
    constructed++;
  }

  @backgroundEligible()
  async allowed(): Promise<void> {
    calls++;
  }

  async unmarked(): Promise<void> {
    calls++;
  }
}

const ENGINES = ['sqlite', 'pglite'] as const;
type Engine = (typeof ENGINES)[number];

let db: DatabaseInterface | undefined;
let runner: TaskRunner | undefined;

afterEach(async () => {
  await runner?.stop();
  runner = undefined;
  await (db as { close?: () => Promise<void> } | undefined)?.close?.();
  db = undefined;
  constructed = 0;
  calls = 0;
});

async function openDb(engine: Engine): Promise<DatabaseInterface> {
  db =
    engine === 'sqlite'
      ? await getTestDatabase({ type: 'sqlite', url: ':memory:' })
      : await getTestDatabase({
          type: 'pglite',
          classes: [
            'SmrtJob',
            'SmrtJobEvent',
            'SmrtJobDedupeSlot',
            'SmrtWorker',
            'DenyProbe',
          ],
        });
  if (engine === 'pglite') enablePgliteJobs(db);
  return db;
}

function probeType(): string {
  return ObjectRegistry.getClass('DenyProbe')?.qualifiedName ?? DenyProbe.name;
}

async function until(check: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('Condition did not settle');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function expectHowToMark(text: unknown): void {
  expect(text).toContain(`${probeType()}.unmarked`);
  expect(text).toContain('@backgroundEligible()');
  expect(text).toContain('@happyvertical/smrt-jobs');
}

for (const engine of ENGINES) {
  describe.skipIf(engine === 'pglite' && !process.env.SMRT_TEST_PGLITE_MODULE)(
    `background default-deny (${engine})`,
    () => {
      it('refuses an unmarked method at enqueue and queues nothing', async () => {
        const jobs = await SmrtJobCollection.create({
          db: await openDb(engine),
        });
        for (const method of ['unmarked', 'delete', 'save']) {
          await expect(
            jobs.enqueueJob({ objectType: probeType(), method }),
          ).rejects.toBeInstanceOf(BackgroundMethodNotEligibleError);
        }
        const refusal = await jobs
          .enqueueJob({ objectType: probeType(), method: 'unmarked' })
          .catch((error: Error) => error.message);
        expectHowToMark(refusal);
        expect(await jobs.count({})).toBe(0);
        await expect(
          jobs.enqueueJob({ objectType: probeType(), method: 'allowed' }),
        ).resolves.toMatchObject({ method: 'allowed' });
      });

      it('refuses bg() and an MCP task', async () => {
        const database = await openDb(engine);
        const Probe = withBackgroundJobs(DenyProbe);
        const probe = new Probe({ db: database });
        await probe.initialize();
        await expect(probe.bg('unmarked')).rejects.toBeInstanceOf(
          BackgroundMethodNotEligibleError,
        );
        const tasks = await McpTaskStore.create(database);
        const refusal = await tasks
          .createTask({
            objectType: probeType(),
            objectId: 'probe-1',
            method: 'unmarked',
            invocationArgs: [],
          })
          .catch((error: Error) => error.message);
        // The caller of a tool is not told the class, the method or the fix.
        expect(refusal).toBe('This action cannot run as a task.');
      });

      it('hides the class and method from a task whose job was refused', async () => {
        const jobs = await SmrtJobCollection.create({
          db: await openDb(engine),
        });
        const job = await jobs.create({
          objectType: probeType(),
          method: 'unmarked',
          status: 'failed',
          lastError: new BackgroundMethodNotEligibleError(
            probeType(),
            'unmarked',
          ).message,
        });
        const task = taskFromJob(job, { pollIntervalMs: 1, ttlMs: 1 });
        expect(task.error?.message).toBe('This action cannot run as a task.');
        expect(JSON.stringify(task)).not.toContain('unmarked');
      });

      it('fails an already-queued unmarked row once, without constructing it', async () => {
        const database = await openDb(engine);
        const jobs = await SmrtJobCollection.create({ db: database });
        // A row written before the policy existed, or around enqueueJob().
        const row = await jobs.create({
          objectType: probeType(),
          method: 'unmarked',
          maxAttempts: 3,
        });
        await row.save();

        runner = createTaskRunner({ concurrency: 1, pollInterval: 10 });
        await runner.initialize(database);
        await runner.start();
        const read = async () => jobs.get({ id: row.id as string });
        await until(async () => (await read())?.status === 'failed');

        const failed = await read();
        expect(failed?.attempts).toBe(1);
        expectHowToMark(failed?.lastError);
        expect(constructed).toBe(0);
        expect(calls).toBe(0);
      });

      it('parks a schedule targeting an unmarked method in error', async () => {
        const database = await openDb(engine);
        await SmrtJobCollection.create({ db: database });
        await database.query(`
        CREATE TABLE _smrt_agent_schedules (
          id TEXT PRIMARY KEY, agent_type TEXT, agent_id TEXT, tenant_id TEXT,
          agent_config TEXT, cron TEXT, timezone TEXT DEFAULT 'UTC',
          method TEXT, method_args TEXT, timeout INTEGER,
          enabled BOOLEAN DEFAULT TRUE, status TEXT DEFAULT 'active',
          next_run TEXT, running_count INTEGER DEFAULT 0,
          max_concurrent INTEGER DEFAULT 1, last_run TEXT, last_status TEXT,
          last_error TEXT, run_count INTEGER DEFAULT 0,
          success_count INTEGER DEFAULT 0, failure_count INTEGER DEFAULT 0
        )`);
        const nextRun = '2026-06-22T00:00:00.000Z';
        await database.query(
          `INSERT INTO _smrt_agent_schedules (id, agent_type, cron, method, next_run)
         VALUES (?, ?, ?, ?, ?)`,
          'sched-unmarked',
          probeType(),
          '0 * * * *',
          'unmarked',
          nextRun,
        );

        const scheduler = createScheduleRunner({});
        await scheduler.initialize(database);
        const errors: Error[] = [];
        scheduler.on('schedule:error', (_schedule, error: Error) =>
          errors.push(error),
        );
        const poll = () =>
          (scheduler as unknown as { poll: () => Promise<void> }).poll();
        await poll();
        await poll();

        const { rows } = await database.query(
          'SELECT status, last_error, next_run, running_count FROM _smrt_agent_schedules',
        );
        expect(rows[0].status).toBe('error');
        expectHowToMark(rows[0].last_error);
        expect(rows[0].next_run).toBe(nextRun);
        expect(Number(rows[0].running_count)).toBe(0);
        expect(errors).toHaveLength(1);
        expect(
          (await database.query('SELECT id FROM _smrt_jobs')).rows,
        ).toEqual([]);
      });
    },
  );
}

describe('background marks and inheritance', () => {
  class Parent {
    @backgroundEligible()
    run(): void {}
    other(): void {}
  }

  it('is inherited, and a subclass mark never widens its parent', () => {
    class Child extends Parent {
      override run(): void {}
      @backgroundEligible()
      extra(): void {}
    }
    expect(isBackgroundEligibleMethod(Child, 'run')).toBe(true);
    expect(isBackgroundEligibleMethod(Child, 'extra')).toBe(true);
    expect(isBackgroundEligibleMethod(Child, 'other')).toBe(false);
    expect(isBackgroundEligibleMethod(Parent, 'extra')).toBe(false);
  });

  it('is replaced by a subclass that declares its own static list', () => {
    class Child extends Parent {
      static backgroundEligibleMethods = ['other'];
    }
    expect(isBackgroundEligibleMethod(Child, 'other')).toBe(true);
    expect(isBackgroundEligibleMethod(Child, 'run')).toBe(false);
  });

  it('follows a same-name subclass, which keeps the inherited marks', () => {
    const Base = Parent;
    const Replacement = (() => class Parent extends Base {})();
    expect(Replacement.name).toBe('Parent');
    expect(isBackgroundEligibleMethod(Replacement, 'run')).toBe(true);
    expect(isBackgroundEligibleMethod(Replacement, 'other')).toBe(false);
  });

  it('does not follow a class name to an unrelated class', () => {
    const Unrelated = (() => class Parent {})();
    expect(Unrelated.name).toBe('Parent');
    expect(isBackgroundEligibleMethod(Unrelated, 'run')).toBe(false);
  });

  it('works as a standard decorator, before the class is constructed', () => {
    class Report {
      run(): void {}
      other(): void {}
    }
    const metadata = {};
    const context = (isStatic: boolean) =>
      ({
        kind: 'method',
        name: 'run',
        static: isStatic,
        private: false,
        addInitializer: () => {},
        metadata,
      }) as unknown as ClassMethodDecoratorContext<
        unknown,
        typeof Report.prototype.run
      >;

    backgroundEligible()(Report.prototype.run, context(false));
    applyPendingDecoratorRegistrations(Report, {
      kind: 'class',
      name: 'Report',
      addInitializer: () => {},
      metadata,
    });

    expect(isBackgroundEligibleMethod(Report, 'run')).toBe(true);
    expect(isBackgroundEligibleMethod(Report, 'other')).toBe(false);
    expect(isBackgroundEligibleMethod(class {}, 'run')).toBe(false);
    expect(() =>
      backgroundEligible()(Report.prototype.run, context(true)),
    ).toThrow(/instance methods/);
  });

  it('fails closed in a standard build that emits no decorator metadata', () => {
    const { outputText } = ts.transpileModule(
      `class Report {
         @backgroundEligible() run() {}
         other() {}
       }
       return Report;`,
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    );
    // TypeScript emits metadata only where the host has `Symbol.metadata`.
    expect((Symbol as { metadata?: symbol }).metadata).toBeUndefined();
    const Report = new Function('backgroundEligible', outputText)(
      backgroundEligible,
    ) as new () => object;
    expect(isBackgroundEligibleMethod(Report, 'run')).toBe(false);
    expect(isBackgroundEligibleMethod(Report, 'other')).toBe(false);
    expect(
      new BackgroundMethodNotEligibleError('Report', 'run').message,
    ).toContain('the build emits no decorator metadata');

    new Report();
    expect(isBackgroundEligibleMethod(Report, 'run')).toBe(true);
    expect(isBackgroundEligibleMethod(Report, 'other')).toBe(false);
    expect(isBackgroundEligibleMethod(class {}, 'run')).toBe(false);
  });

  it('rejects a static method, which would mark every class', () => {
    expect(() => {
      class Static {
        @backgroundEligible()
        static sweep(): void {}
      }
      return Static;
    }).toThrow(/instance methods/);
    expect(isBackgroundEligibleMethod(class {}, 'sweep')).toBe(false);
  });

  // One source, compiled as each decorator build a consumer may use. `@model`
  // stands in for `@smrt()`, which is what applies the queued marks.
  const FAMILY = `
    class Base {
      @backgroundEligible() shared() {}
      purge() {}
    }
    @model class First extends Base {
      @backgroundEligible() purge() {}
    }
    @model class Second extends Base {
      purge() {}
    }
    @model class Replaced extends Base {
      static backgroundEligibleMethods = ['purge'];
    }
    @model class BelowReplaced extends Replaced {}
    @model class Overriding extends Base {
      shared() {}
    }
    return { Base, First, Second, Replaced, BelowReplaced, Overriding };`;

  type FamilyClass = new () => object;
  type Family = Record<
    'Base' | 'First' | 'Second' | 'Replaced' | 'BelowReplaced' | 'Overriding',
    FamilyClass
  >;

  function compileFamily(build: 'legacy' | 'standard'): Family {
    const { outputText } = ts.transpileModule(FAMILY, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        experimentalDecorators: build === 'legacy',
        useDefineForClassFields: false,
      },
    });
    const model = (ctor: Function, context?: ClassDecoratorContext) =>
      applyPendingDecoratorRegistrations(ctor, context);
    return new Function('backgroundEligible', 'model', outputText)(
      backgroundEligible,
      model,
    ) as Family;
  }

  function withMetadataSymbol<T>(run: () => T): T {
    const holder = Symbol as { metadata?: symbol };
    expect(holder.metadata).toBeUndefined();
    holder.metadata = Symbol('Symbol.metadata');
    try {
      return run();
    } finally {
      delete holder.metadata;
    }
  }

  function marksOf(family: Family): Record<string, string[]> {
    return Object.fromEntries(
      Object.entries(family).map(([name, ctor]) => [
        name,
        ['shared', 'purge'].filter((method) =>
          isBackgroundEligibleMethod(ctor, method),
        ),
      ]),
    );
  }

  const OWN_MARKS_ONLY = {
    Base: ['shared'],
    First: ['shared', 'purge'],
    Second: ['shared'],
    Replaced: ['purge'],
    BelowReplaced: ['purge'],
    Overriding: ['shared'],
  };

  it('keeps marks on their own class under legacy decorators', () => {
    expect(marksOf(compileFamily('legacy'))).toEqual(OWN_MARKS_ONLY);
  });

  it('keeps marks on their own class under standard decorators with metadata', () => {
    expect(
      marksOf(withMetadataSymbol(() => compileFamily('standard'))),
    ).toEqual(OWN_MARKS_ONLY);
  });

  it('leaves a parent queue in place for a class registered without a context', () => {
    withMetadataSymbol(() => {
      const { outputText } = ts.transpileModule(
        `class Base {
           @backgroundEligible() shared() {}
         }
         return { Base, First: class extends Base {}, Second: class extends Base {} };`,
        { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
      );
      const { Base, First, Second } = new Function(
        'backgroundEligible',
        outputText,
      )(backgroundEligible) as Record<string, FamilyClass>;
      for (const Class of [First, Second]) {
        applyPendingDecoratorRegistrations(Class);
        expect(isBackgroundEligibleMethod(Class, 'shared')).toBe(true);
        expect(Object.hasOwn(Class, 'backgroundEligibleMethods')).toBe(false);
      }
      expect(isBackgroundEligibleMethod(Base, 'shared')).toBe(true);
    });
  });

  it('keeps marks on their own class under standard decorators without metadata', () => {
    for (const reverse of [false, true]) {
      const family = compileFamily('standard');
      const classes = Object.values(family);
      for (const Class of reverse ? classes.reverse() : classes) new Class();
      expect(marksOf(family)).toEqual(OWN_MARKS_ONLY);
    }
  });

  it('marks the declaring class of a method another decorator wraps', () => {
    const { outputText } = ts.transpileModule(
      `class Wrapped {
         @wrap @backgroundEligible() run() {}
       }
       class Replaced extends Wrapped {
         static backgroundEligibleMethods = [];
       }
       return { Wrapped, Replaced };`,
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    );
    const { Wrapped, Replaced } = new Function(
      'backgroundEligible',
      'wrap',
      outputText,
    )(backgroundEligible, () => () => {}) as Record<string, FamilyClass>;
    new Replaced();
    expect(isBackgroundEligibleMethod(Wrapped, 'run')).toBe(true);
    expect(isBackgroundEligibleMethod(Replaced, 'run')).toBe(false);
  });
});
