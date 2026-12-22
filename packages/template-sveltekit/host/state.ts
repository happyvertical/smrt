/** Local host persistence. Cookbook publication and its audit share one SQLite transaction. */
import { createHash, randomUUID } from 'node:crypto';
import {
  type CookbookEngine,
  coveredModels,
  createCookbookEngine,
  type EngineState,
} from '@happyvertical/smrt-core/cookbook/engine';
import type { CookbookToolOptions } from '@happyvertical/smrt-core/cookbook/tools';
import { notifyRuntimeExposureChanged } from '@happyvertical/smrt-core/runtime-exposure';
import type { InferenceEngineId } from '@happyvertical/smrt-inference/server';
import type { Cookbook } from '@happyvertical/smrt-types';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { NativeRecipeApproval } from './native-recipes.js';

const TABLE = '_smrt_cookbook_host';
const AUDIT = '_smrt_cookbook_host_audit';

export interface CookbookManagedTarget {
  id: string;
  revision: string;
}

function isManagedTarget(value: unknown): value is CookbookManagedTarget {
  if (!value || typeof value !== 'object') return false;
  const { id, revision } = value as Partial<CookbookManagedTarget>;
  return (
    Object.keys(value).length === 2 &&
    typeof id === 'string' &&
    // As smrt-desktop's model catalogue: an ID may hold a version, `qwen3.5-4b`.
    /^[a-z0-9][a-z0-9._-]{0,95}$/.test(id) &&
    typeof revision === 'string' &&
    /^[a-zA-Z0-9._-]{1,150}$/.test(revision)
  );
}

type SavedCookbookState = EngineState & {
  nativeApproval?: NativeRecipeApproval;
};

function nativeRecipeIds(
  catalog: CookbookToolOptions['catalog'],
  cookbook: Cookbook,
) {
  return catalog.recipes
    .filter(
      (recipe) => recipe.relationships && cookbook.recipes.includes(recipe.id),
    )
    .map((recipe) => recipe.id)
    .sort();
}

/** A selected engine and the local target revision explicitly accepted with it. */
export async function readCookbookEngineBinding(
  db: DatabaseInterface,
  tenantId: string,
  userId: string,
): Promise<{
  engine: InferenceEngineId | null;
  localRevision?: string;
  managedTarget?: CookbookManagedTarget;
  /** The owner chose to use no AI: nothing may answer, not even a default. */
  stopped?: true;
}> {
  const row = (
    await db.query(
      `SELECT state FROM ${TABLE} WHERE tenant_id = ? AND user_id = ?`,
      tenantId,
      userId,
    )
  ).rows[0];
  if (!row) return { engine: null };
  return parseEngineBinding(String(row.state));
}

function parseEngineBinding(
  state: string,
): Awaited<ReturnType<typeof readCookbookEngineBinding>> {
  const { engine, localRevision, managedTarget, stopped } = JSON.parse(state);
  if (
    engine !== undefined &&
    !['api', 'chatgpt', 'claude-code', 'codex'].includes(engine)
  )
    throw new Error('Invalid saved engine');
  if (
    localRevision != null &&
    (engine !== 'api' ||
      typeof localRevision !== 'string' ||
      !/^[a-f0-9]{64}$/.test(localRevision))
  )
    throw new Error('Invalid saved local engine revision');
  if (
    managedTarget != null &&
    (engine !== 'api' ||
      localRevision != null ||
      !isManagedTarget(managedTarget))
  )
    throw new Error('Invalid saved managed model');
  return {
    engine: engine ?? null,
    ...(localRevision ? { localRevision } : {}),
    ...(managedTarget
      ? {
          managedTarget: {
            id: managedTarget.id,
            revision: managedTarget.revision,
          },
        }
      : {}),
    ...(stopped && !engine ? { stopped: true as const } : {}),
  };
}

/** Names the saved choice, so stopping it cannot stop a newer one. */
function selectionRevision(
  binding: Awaited<ReturnType<typeof readCookbookEngineBinding>>,
): string | null {
  const { engine, localRevision, managedTarget } = binding;
  return engine
    ? createHash('sha256')
        .update(
          JSON.stringify([
            engine,
            localRevision,
            managedTarget?.id,
            managedTarget?.revision,
          ]),
        )
        .digest('hex')
    : null;
}

/** Host system schema only; application models still require ordinary migrations. */
export async function createCookbookHostState(
  db: DatabaseInterface,
  catalog: CookbookToolOptions['catalog'],
  cookbook: Cookbook,
) {
  await db.query(
    `CREATE TABLE IF NOT EXISTS ${TABLE} (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, state TEXT NOT NULL, PRIMARY KEY (tenant_id, user_id))`,
  );
  await db.query(
    `CREATE TABLE IF NOT EXISTS ${AUDIT} (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, event TEXT NOT NULL)`,
  );
  const engines = new Map<string, CookbookEngine>();
  const initial = createCookbookEngine({ catalog, cookbook }).state();
  const audit = async (event: unknown, tenantId: string, executor = db) => {
    await executor.query(
      `INSERT INTO ${AUDIT} (tenant_id, event) VALUES (?, ?)`,
      tenantId,
      JSON.stringify(event),
    );
  };
  async function refresh(tenantId: string) {
    try {
      await db.query(
        `INSERT INTO ${TABLE} (tenant_id, user_id, state) VALUES (?, '', ?) ON CONFLICT DO NOTHING`,
        tenantId,
        JSON.stringify(initial),
      );
      const row = (
        await db.query(
          `SELECT state FROM ${TABLE} WHERE tenant_id = ? AND user_id = ''`,
          tenantId,
        )
      ).rows[0];
      if (!row) throw new Error('Cookbook state unavailable');
      const { nativeApproval: _approval, ...saved } = JSON.parse(
        String(row.state),
      ) as SavedCookbookState;
      if (
        JSON.stringify(engines.get(tenantId)?.state()) !== JSON.stringify(saved)
      ) {
        engines.set(tenantId, createCookbookEngine({ catalog, state: saved }));
        notifyRuntimeExposureChanged();
      }
    } catch (error) {
      engines.delete(tenantId);
      notifyRuntimeExposureChanged();
      throw error;
    }
  }
  async function readState(tenantId: string, executor = db) {
    const row = (
      await executor.query(
        `SELECT state FROM ${TABLE} WHERE tenant_id = ? AND user_id = ''`,
        tenantId,
      )
    ).rows[0];
    if (!row) return null;
    const raw = String(row.state);
    return { raw, state: JSON.parse(raw) as SavedCookbookState };
  }

  return {
    refresh,
    async nativeState(tenantId: string, executor?: DatabaseInterface) {
      const row = await readState(tenantId, executor);
      if (!row) return null;
      const engine = createCookbookEngine({
        catalog,
        state: row.state,
      }).state();
      return {
        cookbook: engine.cookbook,
        revision: engine.revision,
        approval: row.state.nativeApproval,
      };
    },
    async saveNativeApproval(
      tenantId: string,
      event: { actor: string; revision: number; expectedId: string | null },
      approval: NativeRecipeApproval | null,
      authorize: (tx: DatabaseInterface) => Promise<boolean>,
    ) {
      if (!db.transaction)
        throw new Error('Native recipe approval requires SQLite transactions');
      const saved = await db.transaction(async (tx) => {
        if (!(await authorize(tx))) return false;
        const found = await readState(tenantId, tx);
        if (
          !found ||
          found.state.revision !== event.revision ||
          (found.state.nativeApproval?.id ?? null) !== event.expectedId
        )
          return false;
        const updated = { ...found.state };
        if (approval) updated.nativeApproval = approval;
        else delete updated.nativeApproval;
        const changed = await tx.query(
          `UPDATE ${TABLE} SET state = ? WHERE tenant_id = ? AND user_id = '' AND state = ? RETURNING tenant_id`,
          JSON.stringify(updated),
          tenantId,
          found.raw,
        );
        if (changed.rows.length !== 1) return false;
        await audit(
          {
            tool: 'cookbook.native-recipes',
            actor: event.actor,
            revision: event.revision,
            outcome: approval ? 'approved' : 'revoked',
            approvalId: approval?.id ?? event.expectedId,
          },
          tenantId,
          tx,
        );
        return true;
      });
      if (saved) notifyRuntimeExposureChanged();
      return saved;
    },
    async enabledModelUnion(
      historyFor?: (tenantId: string) => Promise<Cookbook | undefined>,
    ) {
      const rows = (
        await db.query(
          `SELECT tenant_id, state FROM ${TABLE} WHERE user_id = ''`,
        )
      ).rows;
      const documents = rows.length
        ? await Promise.all(
            rows.map(
              async (r) =>
                (await historyFor?.(String(r.tenant_id))) ??
                (JSON.parse(String(r.state)) as EngineState).cookbook,
            ),
          )
        : [cookbook];
      return [
        ...new Set(
          documents.flatMap((doc) => {
            const custom = new Set(
              Object.keys(doc.models?.lists ?? {}).map(
                (name) => `${doc.models!.packageName}:${name}`,
              ),
            );
            return [...coveredModels(catalog, doc)].filter(
              (id) => !custom.has(id),
            );
          }),
        ),
      ];
    },
    async publishModels(
      tenantId: string,
      document: Cookbook,
      revision: number,
    ) {
      const before = engines.get(tenantId)?.state();
      if (!before) throw new Error('Cookbook unavailable');
      const changed =
        JSON.stringify(before.cookbook) !== JSON.stringify(document);
      const nextRevision = Math.max(
        before.revision + (changed ? 1 : 0),
        revision,
      );
      if (!changed && before.revision === nextRevision) return;
      const after = createCookbookEngine({
        catalog,
        cookbook: document,
      }).state();
      after.revision = nextRevision;
      await this.commit({
        context: { surface: 'assistant', tenantId },
        before,
        after,
        audit: {
          context: { surface: 'assistant', tenantId },
          tool: 'cookbook.apply',
          outcome: 'changed',
          summary: 'Published app model definitions.',
        },
      });
    },
    engineFor: ({ tenantId }: { tenantId?: string | null }) =>
      tenantId ? engines.get(tenantId) : undefined,
    async commit(change: Parameters<CookbookToolOptions['commit']>[0]) {
      const tenantId = change.context.tenantId;
      if (!tenantId || !db.transaction)
        throw new Error(
          'Local cookbook needs a tenant and SQLite transactions',
        );
      await db.transaction(async (tx) => {
        const row = (
          await tx.query(
            `SELECT state FROM ${TABLE} WHERE tenant_id = ? AND user_id = ''`,
            tenantId,
          )
        ).rows[0];
        // Hydration can add required recipe dependencies from the current catalog.
        // Compare logical snapshots, then CAS against the exact bytes observed.
        const raw = row && String(row.state);
        if (
          !raw ||
          JSON.stringify(
            createCookbookEngine({
              catalog,
              state: JSON.parse(raw) as EngineState,
            }).state(),
          ) !== JSON.stringify(change.before)
        )
          throw new Error('Cookbook changed; refresh and try again');
        const prior = JSON.parse(raw) as SavedCookbookState;
        const keepApproval =
          JSON.stringify(nativeRecipeIds(catalog, change.before.cookbook)) ===
          JSON.stringify(nativeRecipeIds(catalog, change.after.cookbook));
        const next =
          keepApproval && prior.nativeApproval
            ? { ...change.after, nativeApproval: prior.nativeApproval }
            : change.after;
        const changed = await tx.query(
          `UPDATE ${TABLE} SET state = ? WHERE tenant_id = ? AND user_id = '' AND state = ? RETURNING tenant_id`,
          JSON.stringify(next),
          tenantId,
          raw,
        );
        if (changed.rows.length !== 1)
          throw new Error('Cookbook changed; refresh and try again');
        await audit(change.audit, tenantId, tx);
      });
      await refresh(tenantId);
    },
    async audit(event: Parameters<CookbookToolOptions['audit']>[0]) {
      if (event.context.tenantId) await audit(event, event.context.tenantId);
    },
    async auditNativeSetup(
      tenantId: string,
      event: {
        actor: string;
        revision: number;
        recipeId: string;
        operation: string;
      },
      executor: DatabaseInterface,
    ) {
      await audit(
        { tool: 'cookbook.native-setup', outcome: 'executed', ...event },
        tenantId,
        executor,
      );
    },
    /** Persistent fallback memo; identity and connection generation are host-bound. */
    fallbackStore(tenantId: string) {
      const key = (
        ownerId: string,
        engine: string,
        requested: string,
        connection: string,
      ) =>
        `work-model:${JSON.stringify([ownerId, engine, requested, connection])}`;
      return {
        async read(
          ownerId: string,
          engine: string,
          requested: string,
          connection: string,
        ) {
          const row = (
            await db.query(
              `SELECT state FROM ${TABLE} WHERE tenant_id = ? AND user_id = ?`,
              tenantId,
              key(ownerId, engine, requested, connection),
            )
          ).rows[0];
          if (!row) return undefined;
          const saved = JSON.parse(String(row.state));
          return typeof saved.model === 'string' ? saved.model : undefined;
        },
        async write(
          ownerId: string,
          engine: string,
          requested: string,
          connection: string,
          model: string,
        ) {
          await db.query(
            `INSERT INTO ${TABLE} (tenant_id, user_id, state) VALUES (?, ?, ?) ON CONFLICT(tenant_id,user_id) DO UPDATE SET state = excluded.state`,
            tenantId,
            key(ownerId, engine, requested, connection),
            JSON.stringify({ model }),
          );
        },
      };
    },
    async engineGeneration(tenantId: string, userId: string) {
      const row = (
        await db.query(
          `SELECT state FROM ${TABLE} WHERE tenant_id = ? AND user_id = ?`,
          tenantId,
          userId,
        )
      ).rows[0];
      return row
        ? (JSON.parse(String(row.state)).generation ?? 'initial')
        : 'initial';
    },
    async engine(tenantId: string, userId: string) {
      return (await readCookbookEngineBinding(db, tenantId, userId)).engine;
    },
    async select(
      tenantId: string,
      userId: string,
      engine: InferenceEngineId,
      local?: string | CookbookManagedTarget,
      /** The caller's open transaction, when the choice is part of a larger save. */
      transaction: DatabaseInterface = db,
    ) {
      const localRevision = typeof local === 'string' ? local : undefined;
      const managedTarget = typeof local === 'object' ? local : undefined;
      if (
        !userId ||
        !['api', 'chatgpt', 'claude-code', 'codex'].includes(engine) ||
        (managedTarget !== undefined &&
          (engine !== 'api' || !isManagedTarget(managedTarget))) ||
        (localRevision !== undefined &&
          (engine !== 'api' || !/^[a-f0-9]{64}$/.test(localRevision)))
      )
        throw new Error('Invalid engine');
      // Update engine and intent together. A later explicit ordinary choice clears the pin.
      await transaction.query(
        `INSERT INTO ${TABLE} (tenant_id, user_id, state) VALUES (?, ?, ?) ON CONFLICT(tenant_id, user_id) DO UPDATE SET state = json_remove(json_set(${TABLE}.state, '$.engine', json_extract(excluded.state, '$.engine'), '$.localRevision', json_extract(excluded.state, '$.localRevision'), '$.managedTarget', json_extract(excluded.state, '$.managedTarget')), '$.stopped')`,
        tenantId,
        userId,
        JSON.stringify({
          engine,
          localRevision: localRevision ?? null,
          managedTarget: managedTarget
            ? { id: managedTarget.id, revision: managedTarget.revision }
            : null,
          generation: randomUUID(),
        }),
      );
    },
    async selection(tenantId: string, userId: string) {
      return selectionRevision(
        await readCookbookEngineBinding(db, tenantId, userId),
      );
    },
    /** Use no AI. Only the choice goes; false when it has changed. */
    async stop(tenantId: string, userId: string, selection: string) {
      const row = (
        await db.query(
          `SELECT state FROM ${TABLE} WHERE tenant_id = ? AND user_id = ?`,
          tenantId,
          userId,
        )
      ).rows[0];
      const raw = row && String(row.state);
      if (!raw || selectionRevision(parseEngineBinding(raw)) !== selection)
        return false;
      const changed = await db.query(
        `UPDATE ${TABLE} SET state = json_set(json_remove(state, '$.engine', '$.localRevision', '$.managedTarget'), '$.stopped', json('true')) WHERE tenant_id = ? AND user_id = ? AND state = ? RETURNING tenant_id`,
        tenantId,
        userId,
        raw,
      );
      return changed.rows.length === 1;
    },
    async embed(tenantId: string, userId: string): Promise<boolean> {
      const row = (
        await db.query(
          `SELECT state FROM ${TABLE} WHERE tenant_id = ? AND user_id = ?`,
          tenantId,
          userId,
        )
      ).rows[0];
      const value = row ? JSON.parse(String(row.state)).embed : false;
      return value === true || value === 1;
    },
    async setEmbed(tenantId: string, userId: string, embed: boolean) {
      await db.query(
        `INSERT INTO ${TABLE} (tenant_id, user_id, state) VALUES (?, ?, ?) ON CONFLICT(tenant_id, user_id) DO UPDATE SET state = json_set(${TABLE}.state, '$.embed', json_extract(excluded.state, '$.embed'))`,
        tenantId,
        userId,
        JSON.stringify({ embed }),
      );
    },
  };
}
