/** Node-only, opt-in activation. Application DDL stays in the migration tracker. */
import { randomUUID } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  type ActivationManifest,
  activationClosure,
} from './activation/manifest.js';
import { journalListTables } from './cookbook/app-model-claims.js';
import { registeredBuildSchema } from './migrations/build-schema.js';
import { resolveMigrationEngine } from './migrations/differ.js';
import {
  assertMigrationAccepted,
  migrateSmrtSchemas,
} from './migrations/orchestrate.js';
import {
  acceptActivatedDatabase,
  revokeActivatedDatabase,
} from './migrations/runtime-managed-database.js';
import { isFrameworkBaseClass } from './registry/framework-base-classes.js';
import type { RegisteredClass } from './registry/types.js';
import { ObjectRegistry } from './registry.js';
import {
  COOKBOOK_TOOLS_MODEL,
  getRuntimeModelReadiness,
  notifyRuntimeExposureChanged,
  type RuntimeExposureGate,
  type RuntimeExposureModel,
} from './runtime-exposure.js';
import { runSerializedAgainstSystemTableBootstrap } from './system/bootstrap.js';

export type {
  ActivationManifest,
  ActivationModule,
} from './activation/manifest.js';
export { activationClosure } from './activation/manifest.js';

export interface ActivationCoordinatorOptions {
  /** One stable process slot per application's database. Reuse its database handle. */
  scope: string;
  db: DatabaseInterface;
  packageName: string;
  manifest: ActivationManifest;
  loaders: Record<string, () => Promise<unknown>>;
  alwaysOn?: readonly string[];
  /**
   * This process provisions `db` by activation alone (a local app no one can
   * run `smrt db:migrate` for). After a successful `boot()` the startup check
   * accepts this handle for the registered build without a migrate record
   * (a build found only by file is not accepted, and the build must be
   * registered before the coordinator is created);
   * nothing is written. SQLite only: a deployed database is migrated by
   * `smrt db:migrate`.
   */
  provisionsDatabase?: boolean;
  /** Read the persisted enabled-model union over ALL tenants. Failure aborts boot. */
  readEnabled(): Promise<Iterable<string>>;
}

export interface ActivationCoordinator {
  /** Recover the persisted union before accepting requests. Safe to retry after failure. */
  boot(): Promise<void>;
  /** Await BEFORE publishing/persisting cookbook enablement. Never unloads or drops on disable. */
  activate(models: Iterable<string>): Promise<void>;
  isReady(model: RuntimeExposureModel | string): boolean;
  /**
   * The installed graph, loaded or not. The app model editor reads its model
   * ids and tables so a custom list never takes an installed model's name or
   * table while that model's recipe is off.
   */
  readonly manifest?: ActivationManifest;
  /** AND readiness with the host's live tenant gate. Install before boot, never per request. */
  gate(exposure: RuntimeExposureGate): RuntimeExposureGate;
}

interface ActivationProcess {
  tail: Promise<void>;
  slots: Map<
    string,
    {
      db: DatabaseInterface;
      signature: string;
      coordinator: ActivationCoordinator;
    }
  >;
}
declare global {
  var __smrtActivation: ActivationProcess | undefined;
}

/** Serialize explicit runtime schema writers sharing the process-wide registry. */
export function withRuntimeSchemaActivation<T>(
  work: () => Promise<T>,
): Promise<T> {
  globalThis.__smrtActivation ??= { tail: Promise.resolve(), slots: new Map() };
  const process = globalThis.__smrtActivation;
  const operation = process.tail.then(work);
  process.tail = operation.then(
    () => {},
    () => {},
  );
  return operation;
}

export function createActivationCoordinator(
  options: ActivationCoordinatorOptions,
): ActivationCoordinator {
  const engine = resolveMigrationEngine(options.db);
  if (engine !== 'sqlite' && engine !== 'postgres') {
    throw new Error(
      'SMRT lazy activation supports SQLite and PostgreSQL only; keep eager registration and operator migrations for DuckDB.',
    );
  }
  if (options.provisionsDatabase && engine !== 'sqlite') {
    throw new Error(
      'SMRT activation provisions only a local SQLite database; migrate a deployed database with smrt db:migrate.',
    );
  }
  activationClosure(options.manifest, Object.keys(options.manifest.models));
  for (const id of Object.keys(options.manifest.modules)) {
    if (typeof options.loaders[id] !== 'function')
      throw new Error(`Missing activation loader: ${id}`);
  }
  globalThis.__smrtActivation ??= {
    tail: Promise.resolve(),
    slots: new Map(),
  };
  const process = globalThis.__smrtActivation;
  const signature = JSON.stringify([
    options.manifest,
    options.alwaysOn ?? [],
    options.packageName,
    options.provisionsDatabase === true,
  ]);
  const previous = process.slots.get(options.scope);
  if (previous) {
    if (previous.db !== options.db || previous.signature !== signature) {
      throw new Error(
        `Conflicting SMRT activation coordinator: ${options.scope}`,
      );
    }
    return previous.coordinator;
  }
  // `ready` models were migrated under this build, so the coordinator vouches
  // for no other one: a different registered build needs a new process.
  const provisionedBuild = options.provisionsDatabase
    ? registeredBuildSchema()?.fingerprint
    : undefined;
  const ready = new Set<string>();
  const loaded = new Set<string>();
  const pending = new Map<string, Promise<void>>();
  let invalidGraph: Error | undefined;
  let lastBoot: Promise<unknown> = Promise.resolve();
  const bootOnce = async () => {
    // A failed or refused boot leaves nothing accepted, also on a retry.
    if (options.provisionsDatabase) revokeActivatedDatabase(options.db);
    await coordinator.activate(await options.readEnabled());
    // Only a boot that migrated every enabled table gets here. Only a
    // registered, stamped build is accepted (what the app's bundle loads):
    // the startup check compares it on each query without reading files.
    if (
      provisionedBuild &&
      registeredBuildSchema()?.fingerprint === provisionedBuild
    )
      acceptActivatedDatabase(
        options.db,
        options.packageName,
        provisionedBuild,
      );
  };
  const coordinator: ActivationCoordinator = {
    manifest: options.manifest,
    boot() {
      // One boot at a time, so the newest one decides what stays accepted.
      const attempt = lastBoot.then(bootOnce);
      lastBoot = attempt.catch(() => {});
      return attempt;
    },
    activate(requested) {
      // Validate before scheduling or importing anything. Capture iterators now.
      const closure = activationClosure(options.manifest, [
        ...(options.alwaysOn ?? []),
        ...requested,
      ]);
      const key = JSON.stringify(closure.models);
      const existing = pending.get(key);
      if (existing) return existing;
      const work = withRuntimeSchemaActivation(async () => {
        if (closure.models.every((id) => ready.has(id))) return;
        if (invalidGraph) throw invalidGraph;
        // A standalone run-time model (an app editor list: `runtime-model:`,
        // extending nothing, replacing nothing) can already hold one of these
        // tables. Refuse before importing anything, so the process keeps one
        // class family per table. Run-time subclasses and replacements of a
        // model share its table legitimately and are not refused (the same
        // rule as the migrate's buildOwnedTables).
        const tables = new Set(closure.tables);
        for (const entry of ObjectRegistry.getAllClasses().values()) {
          const id = entry.qualifiedName ?? entry.name;
          const standaloneRuntime =
            entry.sourceFilePath?.startsWith('runtime-model:') === true &&
            (!entry.extends || entry.extends === 'SmrtObject') &&
            !entry.replacedQualifiedNames?.length;
          if (!standaloneRuntime) continue;
          // A list holding a closure model's own identity is refused too.
          if (closure.models.includes(id))
            throw new Error(
              `Activation model ${id} is already registered as a run-time list; it cannot also be loaded as an installed model`,
            );
          const table = ObjectRegistry.getTableName(id);
          if (table && tables.has(table))
            throw new Error(
              `Activation table ${table} is already used by the run-time model ${id}; it cannot also hold ${closure.models.join(', ')}`,
            );
        }
        // Durable ownership, independent of boot order and of what this
        // process has registered: a list any app model journal declares
        // keeps its table.
        // Read through the serialized system-table executor, never the pool.
        const journalled = await runSerializedAgainstSystemTableBootstrap(
          options.db,
          engine,
          (db) => journalListTables(db, undefined, engine),
        );
        for (const [table, list] of journalled)
          if (tables.has(table))
            throw new Error(
              `Activation table ${table} is already used by the run-time model ${list}; it cannot also hold ${closure.models.join(', ')}`,
            );
        // Manifest lookup can seed metadata for inactive models while an
        // installed loader runs. Track executable and app-defined models so
        // promoting a pre-existing metadata stub still counts as a new load.
        const isRuntimeRegistration = (id: string, entry: RegisteredClass) =>
          entry.runtimeModel || ObjectRegistry.hasRuntimeConstructor(id);
        const before = new Set<string>();
        for (const [id, entry] of ObjectRegistry.getAllClasses())
          if (isRuntimeRegistration(id, entry)) before.add(id);
        const allowed = new Set([
          ...closure.models,
          ...closure.modules.flatMap(
            (id) => options.manifest.modules[id].collections ?? [],
          ),
        ]);
        try {
          for (const id of closure.modules) {
            if (loaded.has(id)) continue;
            await options.loaders[id]();
            loaded.add(id);
          }
        } finally {
          for (const [id, entry] of ObjectRegistry.getAllClasses()) {
            if (
              !before.has(id) &&
              !allowed.has(id) &&
              isRuntimeRegistration(id, entry) &&
              !isFrameworkBaseClass(entry.name, entry.packageName)
            ) {
              invalidGraph = new Error(
                `Activation imported an undeclared model: ${id}; regenerate the activation manifest and restart`,
              );
            }
          }
        }
        if (invalidGraph) throw invalidGraph;
        for (const id of closure.models) {
          // Provider identities can resolve to manifest-backed app
          // replacements restored from the journal.
          const effective = options.manifest.models[id].effective;
          const entry = ObjectRegistry.getClass(effective);
          if (!entry || !isRuntimeRegistration(effective, entry))
            throw new Error(`Activation loader did not register ${id}`);
        }
        // A stale/incomplete graph must never silently migrate an extra table.
        const schemas = ObjectRegistry.getAllSchemasAsDefinitions({
          tables: closure.tables,
        });
        const expected = new Set(closure.tables);
        if (
          Object.keys(schemas).some((table) => !expected.has(table)) ||
          closure.tables.some((table) => !schemas[table])
        ) {
          throw new Error(
            'SMRT activation manifest disagrees with registered physical tables; regenerate it',
          );
        }
        await runSerializedAgainstSystemTableBootstrap(
          options.db,
          engine,
          async (db) =>
            // A refused run applies nothing; never publish readiness on it.
            assertMigrationAccepted(
              await migrateSmrtSchemas({
                db,
                packageName: options.packageName,
                engineHint: engine,
                ...(engine === 'postgres'
                  ? {
                      atomic: true,
                      postgresSafe: false,
                      useConcurrentIndexes: false,
                    }
                  : {}),
                name: `smrt_activation_${randomUUID()}`,
                tables: closure.tables,
                requireComplete: true,
              }),
            ),
        );
        // No await between successful migration and publication. A failed import,
        // diff or transaction never publishes readiness. Retry re-diffs committed DDL.
        for (const id of closure.models) ready.add(id);
        notifyRuntimeExposureChanged();
      });
      // Rejection must not poison the process queue or the next retry.
      pending.set(key, work);
      void work.finally(() => pending.delete(key)).catch(() => {});
      return work;
    },
    isReady(model) {
      const id = typeof model === 'string' ? model : model.qualifiedName;
      if (!id) return false;
      const runtimeReady = getRuntimeModelReadiness(id);
      if (runtimeReady !== undefined) return runtimeReady;
      const effective = options.manifest.models[id]?.effective;
      return !!effective && ready.has(effective);
    },
    gate(exposure) {
      return {
        isEnabled: (model, context) =>
          (model.qualifiedName === COOKBOOK_TOOLS_MODEL ||
            coordinator.isReady(model)) &&
          exposure.isEnabled(model, context) === true,
        subscribe: exposure.subscribe?.bind(exposure),
      };
    },
  };
  process.slots.set(options.scope, { db: options.db, signature, coordinator });
  return coordinator;
}
