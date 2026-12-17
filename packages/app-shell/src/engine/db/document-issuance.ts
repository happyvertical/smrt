import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/sql';
import { TRANSACTION_SCOPE } from '@happyvertical/sql/query';
import {
  assertDocumentAttempt,
  assertDocumentIdentity,
  assertDocumentKey,
  assertDocumentScope,
  copyDocumentLineage,
  type DocumentCounterparty,
  type DocumentDraftOrigin,
  type DocumentIdentity,
  type DocumentScope,
  type IssuableDocumentDraft,
  type IssueDocumentRequest,
  type IssuedDocumentSnapshot,
  makeIssuedDocumentSnapshot,
} from '../document-issuance.ts';
import {
  type DocumentNumbering,
  formatDocumentNumber,
  type IssuableDocumentKind,
  normalizeOfficialNumber,
  officialNumberCounter,
  validateDocumentNumbering,
} from '../document-numbering.ts';
import { EngineError } from '../errors.ts';

export type DocumentDatabase = Pick<DatabaseInterface, 'query' | 'execute'> & {
  readonly [TRANSACTION_SCOPE]?: string;
};

const LOCKS = '_app_document_locks';
const SERIES = '_app_document_series';
const RESERVATIONS = '_app_document_reservations';
const LINES = '_app_document_issued_lines';
const ORIGINS = '_app_document_draft_origins';
// A journal-only stamp, outside the app model/table identifier grammar.
// Recovered attempts share the origin journal's one scoped attempt constraint
// and history fingerprint, but never match an actual model or source lineage.
const RECOVERED_ATTEMPT_STAMP = '@recovered-draft';

const KIND = "CHECK (kind IN ('invoice', 'purchase-order'))";
const SCOPE = 'tenant_id TEXT NOT NULL, app_id TEXT NOT NULL';

/** Additive boot DDL. These runtime-owned tables are copied with the app's
 * generated records. SQL features here are common to SQLite and PostgreSQL. */
export async function prepareDocumentIssuance(
  db: DocumentDatabase,
): Promise<void> {
  const statements = [
    `CREATE TABLE IF NOT EXISTS ${LOCKS} (
      ${SCOPE}, PRIMARY KEY (tenant_id, app_id)
    )`,
    `CREATE TABLE IF NOT EXISTS ${SERIES} (
      ${SCOPE}, business_id TEXT NOT NULL, kind TEXT NOT NULL ${KIND},
      high_water BIGINT NOT NULL CHECK (high_water BETWEEN 1 AND 999999999999),
      PRIMARY KEY (tenant_id, app_id, business_id, kind)
    )`,
    `CREATE TABLE IF NOT EXISTS ${RESERVATIONS} (
      ${SCOPE}, business_id TEXT NOT NULL, kind TEXT NOT NULL ${KIND},
      official_number TEXT NOT NULL, model_name TEXT, model_stamp TEXT, record_id TEXT,
      attempt_id TEXT, source_model TEXT, source_record_id TEXT, payload TEXT NOT NULL,
      PRIMARY KEY (tenant_id, app_id, business_id, kind, official_number),
      UNIQUE (tenant_id, app_id, model_stamp, record_id),
      UNIQUE (tenant_id, app_id, attempt_id),
      UNIQUE (tenant_id, app_id, business_id, kind, source_model, source_record_id),
      CHECK (
        (model_name IS NULL AND model_stamp IS NULL AND record_id IS NULL AND attempt_id IS NULL
          AND source_model IS NOT NULL AND source_record_id IS NOT NULL) OR
        (model_name IS NOT NULL AND model_stamp IS NOT NULL AND record_id IS NOT NULL AND attempt_id IS NOT NULL
          AND source_model IS NULL AND source_record_id IS NULL)
      )
    )`,
    `CREATE INDEX IF NOT EXISTS _app_document_reservation_record
      ON ${RESERVATIONS} (tenant_id, app_id, model_name, record_id)`,
    `CREATE TABLE IF NOT EXISTS ${LINES} (
      ${SCOPE}, line_model TEXT NOT NULL, line_id TEXT NOT NULL,
      PRIMARY KEY (tenant_id, app_id, line_model, line_id)
    )`,
    `CREATE TABLE IF NOT EXISTS ${ORIGINS} (
      ${SCOPE}, model_stamp TEXT NOT NULL, record_id TEXT NOT NULL,
      attempt_id TEXT NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY (tenant_id, app_id, model_stamp, record_id),
      UNIQUE (tenant_id, app_id, attempt_id)
    )`,
  ];
  for (const statement of statements) await db.query(statement);
}

function assertTransaction(db: DocumentDatabase): void {
  if (db[TRANSACTION_SCOPE] === undefined)
    throw new EngineError(
      'Document writes require an app transaction.',
      'refused',
    );
}

/** Take this before reading any writable draft, referenced facts, or ledger
 * data. PostgreSQL contends on one app row. On SQLite this first write takes
 * the writer lock before a read snapshot can go stale. */
export async function lockDocumentIssuance(
  db: DocumentDatabase,
  scope: DocumentScope,
): Promise<void> {
  assertTransaction(db);
  assertDocumentScope(scope);
  await db.query(
    `INSERT INTO _app_document_locks (tenant_id, app_id)
     VALUES (?, ?)
     ON CONFLICT (tenant_id, app_id) DO UPDATE SET app_id = excluded.app_id`,
    [scope.tenantId, scope.appId],
  );
}

function readPayload<T>(value: unknown): T {
  if (typeof value !== 'string')
    throw new EngineError(
      'The document ledger has an invalid record.',
      'refused',
    );
  return JSON.parse(value) as T;
}

/** Caller authorizes current app and model reads before calling this accessor. */
export async function readIssuedDocument(
  db: DocumentDatabase,
  scope: DocumentScope,
  identity: DocumentIdentity,
): Promise<IssuedDocumentSnapshot | undefined> {
  assertDocumentScope(scope);
  assertDocumentIdentity(identity);
  const { rows } = await db.query(
    `
    SELECT payload FROM _app_document_reservations
    WHERE tenant_id = ? AND app_id = ?
      AND model_stamp = ? AND record_id = ?
  `,
    [scope.tenantId, scope.appId, identity.modelStamp, identity.recordId],
  );
  if (!rows.length) return;
  const snapshot = readPayload<IssuedDocumentSnapshot>(rows[0].payload);
  if (
    snapshot.version !== 1 ||
    snapshot.scope.tenantId !== scope.tenantId ||
    snapshot.scope.appId !== scope.appId ||
    snapshot.identity.model !== identity.model ||
    snapshot.identity.modelStamp !== identity.modelStamp ||
    snapshot.identity.recordId !== identity.recordId
  )
    throw new EngineError(
      'The official document identity is inconsistent.',
      'refused',
    );
  return snapshot;
}

/** Project only names and the line ACL key, never full snapshots or origin
 * lineage. The worker bounds and authorizes the visible header ids first. */
export async function readDocumentCounterparties(
  db: DocumentDatabase,
  dialect: 'sqlite' | 'postgres',
  scope: DocumentScope,
  document: Pick<DocumentIdentity, 'model' | 'modelStamp'>,
  ids: readonly string[],
): Promise<(DocumentCounterparty & { lineModel?: string })[]> {
  assertDocumentScope(scope);
  assertDocumentKey(document.model);
  assertDocumentKey(document.modelStamp);
  if (ids.length > 500)
    throw new EngineError('Select at most 500 document records.');
  if (!ids.length) return [];
  ids.forEach(assertDocumentKey);
  const jsonText = (column: 'r.payload' | 'o.payload', path: string) =>
    dialect === 'sqlite'
      ? `json_extract(${column}, '$.${path}')`
      : `(CAST(${column} AS JSONB) #>> '{${path.replaceAll('.', ',')}}')`;
  const placeholders = ids.map(() => '(?)').join(', ');
  const { rows } = await db.query(
    `WITH requested(id) AS (VALUES ${placeholders})
     SELECT requested.id AS id,
       CASE WHEN r.payload IS NOT NULL THEN 1 ELSE 0 END AS issued,
       CASE
         WHEN r.payload IS NOT NULL THEN ${jsonText('r.payload', 'header.counterparty')}
         WHEN ${jsonText('o.payload', 'identity.model')} = ? THEN ${jsonText('o.payload', 'counterpartyLabel')}
       END AS label,
       ${jsonText('r.payload', 'lineModel')} AS line_model
     FROM requested
     LEFT JOIN _app_document_reservations r
       ON r.record_id = requested.id AND r.tenant_id = ? AND r.app_id = ?
       AND r.model_stamp = ? AND r.model_name = ?
     LEFT JOIN _app_document_draft_origins o
       ON o.record_id = requested.id AND o.tenant_id = ? AND o.app_id = ? AND o.model_stamp = ?
     WHERE r.record_id IS NOT NULL OR o.record_id IS NOT NULL`,
    [
      ...ids,
      document.model,
      scope.tenantId,
      scope.appId,
      document.modelStamp,
      document.model,
      scope.tenantId,
      scope.appId,
      document.modelStamp,
    ],
  );
  return rows.flatMap(({ id, issued, label, line_model }) =>
    typeof id === 'string' && typeof label === 'string' && label.trim()
      ? [
          {
            id,
            label: label.trim(),
            source: Number(issued) === 1 ? 'issued' : 'draft',
            ...(typeof line_model === 'string'
              ? { lineModel: line_model }
              : {}),
          },
        ]
      : [],
  );
}

interface DocumentSeries extends DocumentScope {
  businessId: string;
  kind: IssuableDocumentKind;
}

async function highWater(
  db: DocumentDatabase,
  series: DocumentSeries,
): Promise<number> {
  const { rows } = await db.query(
    `
    SELECT high_water FROM _app_document_series
    WHERE tenant_id = ? AND app_id = ?
      AND business_id = ? AND kind = ?
  `,
    [series.tenantId, series.appId, series.businessId, series.kind],
  );
  return rows.length ? Number(rows[0].high_water) : 0;
}

async function advanceCounter(
  db: DocumentDatabase,
  series: DocumentSeries,
  counter?: number,
): Promise<void> {
  if (counter === undefined) return;
  await db.execute`
    INSERT INTO _app_document_series (tenant_id, app_id, business_id, kind, high_water)
    VALUES (${series.tenantId}, ${series.appId}, ${series.businessId}, ${series.kind}, ${counter})
    ON CONFLICT (tenant_id, app_id, business_id, kind) DO UPDATE SET high_water = excluded.high_water
    WHERE _app_document_series.high_water < excluded.high_water
  `;
}

async function numberIsReserved(
  db: DocumentDatabase,
  series: DocumentSeries,
  number: string,
): Promise<boolean> {
  const { rows } = await db.query(
    `
    SELECT 1 FROM _app_document_reservations
    WHERE tenant_id = ? AND app_id = ?
      AND business_id = ? AND kind = ?
      AND official_number = ?
  `,
    [series.tenantId, series.appId, series.businessId, series.kind, number],
  );
  return rows.length !== 0;
}

/**
 * An ordinary reference can contain arbitrary source text. If it has an
 * official-number spelling, compare it against both reservation types in the
 * document kind. The app has one verified business identity. Check all of its
 * persisted reservations even if business settings are missing or being repaired.
 * Caller holds the issuance lock until the ordinary write commits.
 */
export async function isReservedDocumentReference(
  db: DocumentDatabase,
  scope: DocumentScope,
  kind: IssuableDocumentKind,
  reference: string,
): Promise<boolean> {
  assertTransaction(db);
  assertDocumentScope(scope);
  let number: string;
  try {
    number = normalizeOfficialNumber(reference);
  } catch (error) {
    if (error instanceof EngineError) return false;
    throw error;
  }
  const { rows } = await db.query(
    `SELECT 1 FROM _app_document_reservations
     WHERE tenant_id = ? AND app_id = ? AND kind = ? AND official_number = ?
     LIMIT 1`,
    [scope.tenantId, scope.appId, kind, number],
  );
  return rows.length !== 0;
}

async function chooseNumber(
  db: DocumentDatabase,
  series: DocumentSeries,
  draft: IssuableDocumentDraft,
  date: string,
  explicitNumber?: string,
): Promise<{ number: string; counter?: number }> {
  validateDocumentNumbering(draft.numbering);
  if (explicitNumber !== undefined) {
    if (!draft.allowManualNumber)
      throw new EngineError(
        'Permission to assign an official number is required.',
        'forbidden',
      );
    const number = normalizeOfficialNumber(explicitNumber);
    if (await numberIsReserved(db, series, number))
      throw new EngineError(
        'That official number is already reserved.',
        'refused',
      );
    return {
      number,
      counter: officialNumberCounter(draft.numbering, date, number),
    };
  }
  let counter = Math.max(
    draft.numbering.startAt,
    (await highWater(db, series)) + 1,
  );
  // A previous manual number may match a pattern introduced since it was
  // reserved. Uniqueness applies across patterns, so skip occupied spellings.
  for (let checked = 0; checked < 1_000; checked++, counter++) {
    const number = formatDocumentNumber(draft.numbering, date, counter);
    if (!(await numberIsReserved(db, series, number)))
      return { number, counter };
  }
  throw new EngineError(
    'The selected pattern has too many conflicting official numbers.',
    'refused',
  );
}

interface IssueAuthority<DB extends DocumentDatabase> {
  /** Check live owner + document access, and require manual rights when
   * applicable. This runs before any issued snapshot can be returned. */
  authorize(tx: DB): Promise<void>;
  /** Return data resolved from this transaction and the active app definition. */
  readDraft(tx: DB): Promise<IssuableDocumentDraft>;
}

/** One authoritative transaction, owned and committed by AppRuntime. An error
 * from any later app-row write rolls the reservation and counter back too. */
export async function issueDocument<DB extends DocumentDatabase>(
  db: DB,
  request: IssueDocumentRequest,
  authority: IssueAuthority<DB>,
): Promise<IssuedDocumentSnapshot> {
  assertDocumentIdentity(request.identity);
  assertDocumentAttempt(request.attemptId);
  assertDocumentKey(request.actorId);
  await lockDocumentIssuance(db, request.scope);
  await authority.authorize(db);

  const prior = await readIssuedDocument(db, request.scope, request.identity);
  if (prior) return prior;
  const { scope, identity } = request;
  const attempt = await db.query(
    `
    SELECT 1 FROM _app_document_reservations
    WHERE tenant_id = ? AND app_id = ?
      AND attempt_id = ?
  `,
    [scope.tenantId, scope.appId, request.attemptId],
  );
  if (attempt.rows.length)
    throw new EngineError(
      'That issue attempt belongs to another document.',
      'refused',
    );

  const draft = await authority.readDraft(db);
  if (
    draft.revision !== request.expectedDraftRevision ||
    draft.settingsRevision !== request.expectedSettingsRevision
  )
    throw new EngineError(
      'The draft or business settings changed. Review it again before issuing.',
      'refused',
    );
  assertDocumentKey(draft.businessId);
  if (draft.kind !== 'invoice' && draft.kind !== 'purchase-order')
    throw new EngineError('This transaction kind cannot be issued.', 'refused');

  const series = { ...scope, businessId: draft.businessId, kind: draft.kind };
  const issuedAt = new Date().toISOString();
  const { number, counter } = await chooseNumber(
    db,
    series,
    draft,
    issuedAt.slice(0, 10),
    request.officialNumber,
  );
  const snapshot = makeIssuedDocumentSnapshot(request, draft, issuedAt, number);
  await db.execute`
    INSERT INTO _app_document_reservations
      (tenant_id, app_id, business_id, kind, official_number, model_name, model_stamp, record_id, attempt_id, payload)
    VALUES (${scope.tenantId}, ${scope.appId}, ${draft.businessId}, ${draft.kind},
      ${number}, ${identity.model}, ${identity.modelStamp}, ${identity.recordId},
      ${request.attemptId}, ${JSON.stringify(snapshot)})
  `;
  await db.query(
    `INSERT INTO ${LINES} (tenant_id, app_id, line_model, line_id)
      VALUES ${snapshot.lines.map(() => '(?, ?, ?, ?)').join(', ')}`,
    snapshot.lines.flatMap((line) => [
      scope.tenantId,
      scope.appId,
      snapshot.lineModel,
      line.id,
    ]),
  );
  await advanceCounter(db, series, counter);
  return snapshot;
}

export interface DocumentRecord {
  model: string;
  recordId: string;
}

export interface DocumentListLocks {
  lockedIds: string[];
  issuedIds: string[];
}

/** Legacy reservations and issued lines are locked but neither is an issued header. */
export async function listDocumentRecordLocks(
  db: DocumentDatabase,
  scope: DocumentScope,
  model: string,
  ids: readonly string[],
): Promise<DocumentListLocks> {
  assertDocumentScope(scope);
  assertDocumentKey(model);
  if (ids.length > 500)
    throw new EngineError('Select at most 500 document records.');
  if (!ids.length) return { lockedIds: [], issuedIds: [] };
  ids.forEach(assertDocumentKey);
  const values = ids.map(() => '(?)').join(', ');
  const identity = [scope.tenantId, scope.appId, model];
  const { rows } = await db.query(
    `WITH requested(id) AS (VALUES ${values}), locks AS (
       SELECT record_id AS id, 1 AS issued FROM _app_document_reservations
       WHERE tenant_id = ? AND app_id = ? AND model_name = ? AND record_id IN (SELECT id FROM requested)
       UNION ALL
       SELECT source_record_id AS id, 0 AS issued FROM _app_document_reservations
       WHERE tenant_id = ? AND app_id = ? AND source_model = ? AND source_record_id IN (SELECT id FROM requested)
       UNION ALL
       SELECT line_id AS id, 0 AS issued FROM _app_document_issued_lines
       WHERE tenant_id = ? AND app_id = ? AND line_model = ? AND line_id IN (SELECT id FROM requested)
     )
     SELECT id, MAX(issued) AS issued FROM locks GROUP BY id`,
    [...ids, ...identity, ...identity, ...identity],
  );
  return {
    lockedIds: rows.map(({ id }) => String(id)),
    issuedIds: rows
      .filter(({ issued }) => Number(issued) === 1)
      .map(({ id }) => String(id)),
  };
}

export async function isDocumentRecordLocked(
  db: DocumentDatabase,
  scope: DocumentScope,
  { model, recordId }: DocumentRecord,
): Promise<boolean> {
  assertDocumentScope(scope);
  assertDocumentKey(model);
  assertDocumentKey(recordId);
  const { rows } = await db.query(
    `SELECT 1 FROM _app_document_reservations
     WHERE tenant_id = ? AND app_id = ?
       AND ((model_name = ? AND record_id = ?) OR (source_model = ? AND source_record_id = ?))
     UNION ALL
     SELECT 1 FROM _app_document_issued_lines
     WHERE tenant_id = ? AND app_id = ? AND line_model = ? AND line_id = ?
     LIMIT 1`,
    [
      scope.tenantId,
      scope.appId,
      model,
      recordId,
      model,
      recordId,
      scope.tenantId,
      scope.appId,
      model,
      recordId,
    ],
  );
  return rows.length > 0;
}

/** Hold the issuance lock before resolving this list. Include both the
 * changed record and every old/new parent for an affected document line. */
export async function assertDocumentRecordsMutable(
  db: DocumentDatabase,
  scope: DocumentScope,
  records: readonly DocumentRecord[],
): Promise<void> {
  assertTransaction(db);
  for (const record of records) {
    if (await isDocumentRecordLocked(db, scope, record))
      throw new EngineError(
        'Issued documents, reserved legacy records and their lines are immutable.',
        'refused',
      );
  }
}

/** Structural operations must keep the issued header and line models reachable.
 * The same check also covers bulk mutations where exact row IDs are unavailable. */
export async function assertDocumentModelsMutable(
  db: DocumentDatabase,
  scope: DocumentScope,
  models: readonly string[],
): Promise<void> {
  assertTransaction(db);
  assertDocumentScope(scope);
  for (const model of models) {
    assertDocumentKey(model);
    const { rows } = await db.query(
      `
      SELECT 1 FROM _app_document_reservations
      WHERE tenant_id = ? AND app_id = ?
        AND (model_name = ? OR source_model = ?)
      UNION ALL
      SELECT 1 FROM _app_document_issued_lines
      WHERE tenant_id = ? AND app_id = ?
        AND line_model = ?
      LIMIT 1
    `,
      [
        scope.tenantId,
        scope.appId,
        model,
        model,
        scope.tenantId,
        scope.appId,
        model,
      ],
    );
    if (rows.length)
      throw new EngineError(
        'The model contains immutable issued documents, reserved legacy records or lines.',
        'refused',
      );
  }
}

/** Recover the current live invoice without losing the order of deleted drafts.
 * The caller authorizes the source and verifies the selected destination row. */
export async function readInvoiceDraftSource(
  db: DocumentDatabase,
  dialect: 'sqlite' | 'postgres',
  scope: DocumentScope,
  source: DocumentIdentity,
  target: Pick<DocumentIdentity, 'model' | 'modelStamp'>,
): Promise<{ id?: string; highWater: number }> {
  assertDocumentScope(scope);
  assertDocumentIdentity(source);
  assertDocumentKey(target.model);
  assertDocumentKey(target.modelStamp);
  const jsonText = (path: string) =>
    dialect === 'sqlite'
      ? `json_extract(o.payload, '$.${path}')`
      : `(CAST(o.payload AS JSONB) #>> '{${path.replaceAll('.', ',')}}')`;
  const table = `"${target.modelStamp}"`;
  const { rows } = await db.query(
    `WITH matching AS (
       SELECT o.record_id,
         COALESCE(CAST(${jsonText('sourceOrdinal')} AS BIGINT), 0) AS ordinal
       FROM _app_document_draft_origins o
       WHERE o.tenant_id = ? AND o.app_id = ? AND o.model_stamp = ?
         AND ${jsonText('identity.model')} = ?
         AND ${jsonText('source.model')} = ?
         AND ${jsonText('source.recordId')} = ?
     ), latest AS (
       SELECT m.record_id
       FROM matching m
       LEFT JOIN _app_document_reservations r
         ON r.tenant_id = ? AND r.app_id = ? AND r.model_stamp = ?
         AND r.model_name = ? AND r.record_id = m.record_id
       WHERE EXISTS (SELECT 1 FROM ${table} d WHERE CAST(d.id AS TEXT) = m.record_id)
       ORDER BY m.ordinal DESC, CASE WHEN r.record_id IS NULL THEN 1 ELSE 0 END, m.record_id
       LIMIT 1
     )
     SELECT (SELECT record_id FROM latest) AS id,
       COALESCE((SELECT MAX(ordinal) FROM matching), 0) AS high_water`,
    [
      scope.tenantId,
      scope.appId,
      target.modelStamp,
      target.model,
      source.model,
      source.recordId,
      scope.tenantId,
      scope.appId,
      target.modelStamp,
      target.model,
    ],
  );
  const { id, high_water } = rows[0];
  const highWater = Number(high_water);
  if (!Number.isSafeInteger(highWater) || highWater < 0)
    throw new EngineError('The draft origin order is inconsistent.', 'refused');
  if (id == null) return { highWater };
  if (typeof id !== 'string')
    throw new EngineError(
      'The draft origin identity is inconsistent.',
      'refused',
    );
  assertDocumentKey(id);
  return { id, highWater };
}

interface RecoveredDraftAttempt {
  identity: DocumentIdentity;
  attemptId: string;
  requestDigest: string;
  generation: number;
  reused: true;
}

export async function readDocumentDraftAttempt(
  db: DocumentDatabase,
  scope: DocumentScope,
  attemptId: string,
): Promise<DocumentDraftOrigin | RecoveredDraftAttempt | undefined> {
  assertDocumentScope(scope);
  assertDocumentAttempt(attemptId);
  const { rows } = await db.query(
    `
    SELECT model_stamp, payload FROM _app_document_draft_origins
    WHERE tenant_id = ? AND app_id = ?
      AND attempt_id = ?
  `,
    [scope.tenantId, scope.appId, attemptId],
  );
  if (!rows.length) return;
  if (rows[0].model_stamp !== RECOVERED_ATTEMPT_STAMP)
    return readPayload<DocumentDraftOrigin>(rows[0].payload);
  const attempt = readPayload<RecoveredDraftAttempt>(rows[0].payload);
  if (
    attempt.reused !== true ||
    attempt.attemptId !== attemptId ||
    !Number.isSafeInteger(attempt.generation) ||
    attempt.generation < 0
  )
    throw new EngineError(
      'The recovered draft attempt is inconsistent.',
      'refused',
    );
  assertDocumentIdentity(attempt.identity);
  return attempt;
}

/** Record the already authorized destination before returning a recovered
 * save. Called while holding the same issuance lock as origin creation. */
export async function recordRecoveredDraftAttempt(
  db: DocumentDatabase,
  scope: DocumentScope,
  receipt: Omit<RecoveredDraftAttempt, 'reused'>,
): Promise<void> {
  assertTransaction(db);
  assertDocumentScope(scope);
  assertDocumentIdentity(receipt.identity);
  assertDocumentAttempt(receipt.attemptId);
  assertDraftRequestDigest(receipt.requestDigest);
  if (!Number.isSafeInteger(receipt.generation) || receipt.generation < 0)
    throw new EngineError('The recovered draft generation is invalid.');
  const payload: RecoveredDraftAttempt = { ...receipt, reused: true };
  await db.execute`
    INSERT INTO _app_document_draft_origins (tenant_id, app_id, model_stamp, record_id, attempt_id, payload)
    VALUES (${scope.tenantId}, ${scope.appId}, ${RECOVERED_ATTEMPT_STAMP}, ${receipt.attemptId},
      ${receipt.attemptId}, ${JSON.stringify(payload)})
  `;
}

function assertDraftRequestDigest(digest: string): void {
  if (!/^[a-f0-9]{64}$/.test(digest))
    throw new EngineError('The draft request digest is invalid.');
}

export async function readDocumentDraftOrigin(
  db: DocumentDatabase,
  scope: DocumentScope,
  identity: DocumentIdentity,
): Promise<DocumentDraftOrigin | undefined> {
  assertDocumentScope(scope);
  assertDocumentIdentity(identity);
  const { rows } = await db.query(
    `
    SELECT payload FROM _app_document_draft_origins
    WHERE tenant_id = ? AND app_id = ?
      AND model_stamp = ? AND record_id = ?
  `,
    [scope.tenantId, scope.appId, identity.modelStamp, identity.recordId],
  );
  if (!rows.length) return;
  const origin = readPayload<DocumentDraftOrigin>(rows[0].payload);
  if (origin.identity.model !== identity.model)
    throw new EngineError(
      'The draft origin identity is inconsistent.',
      'refused',
    );
  return origin;
}

/** Called once the authoritative header and lines are inserted, before their
 * transaction commits. The same lock fences the attempt check and insertion. */
export async function recordDocumentDraftOrigin(
  db: DocumentDatabase,
  scope: DocumentScope,
  origin: DocumentDraftOrigin,
): Promise<void> {
  assertTransaction(db);
  assertDocumentScope(scope);
  assertDocumentIdentity(origin.identity);
  assertDocumentAttempt(origin.attemptId);
  assertDraftRequestDigest(origin.requestDigest);
  if (
    origin.sourceOrdinal !== undefined &&
    (!Number.isSafeInteger(origin.sourceOrdinal) || origin.sourceOrdinal < 1)
  )
    throw new EngineError('The draft origin order is invalid.');
  const payload = {
    identity: origin.identity,
    attemptId: origin.attemptId,
    requestDigest: origin.requestDigest,
    sourceOrdinal: origin.sourceOrdinal,
    source: copyDocumentLineage(origin.source),
    counterpartyLabel: origin.counterpartyLabel,
  } satisfies DocumentDraftOrigin;
  await db.execute`
    INSERT INTO _app_document_draft_origins (tenant_id, app_id, model_stamp, record_id, attempt_id, payload)
    VALUES (${scope.tenantId}, ${scope.appId}, ${origin.identity.modelStamp}, ${origin.identity.recordId},
      ${origin.attemptId}, ${JSON.stringify(payload)})
  `;
}

export interface OfficialImportAuthority {
  businessId: string;
  kind: IssuableDocumentKind;
  numbering: DocumentNumbering;
  source: { model: string; recordId: string; reference: string; date: string };
}

export type OfficialImportPreview =
  | { ok: true; number: string; counter: number }
  | {
      ok: false;
      reason: 'pattern-conflict' | 'number-conflict' | 'source-conflict';
    };

/** A legacy reference alone never writes to this ledger. This preview is
 * advisory: the reviewed import validates it again while holding the lock. */
export async function previewOfficialDocumentImport(
  db: DocumentDatabase,
  scope: DocumentScope,
  facts: OfficialImportAuthority,
): Promise<OfficialImportPreview> {
  assertDocumentScope(scope);
  assertDocumentKey(facts.businessId);
  assertDocumentKey(facts.source.model);
  assertDocumentKey(facts.source.recordId);
  if (facts.kind !== 'invoice' && facts.kind !== 'purchase-order')
    throw new EngineError(
      'This transaction kind cannot reserve official numbers.',
      'refused',
    );
  validateDocumentNumbering(facts.numbering);
  const date = new Date(facts.source.date);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(facts.source.date) ||
    !Number.isFinite(date.valueOf()) ||
    date.toISOString().slice(0, 10) !== facts.source.date
  )
    throw new EngineError('An official import needs a verified source date.');
  let number: string;
  try {
    number = normalizeOfficialNumber(facts.source.reference);
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    return { ok: false, reason: 'pattern-conflict' };
  }
  const counter = officialNumberCounter(
    facts.numbering,
    facts.source.date,
    number,
  );
  if (counter === undefined) return { ok: false, reason: 'pattern-conflict' };
  const series = { ...scope, businessId: facts.businessId, kind: facts.kind };
  if (await numberIsReserved(db, series, number))
    return { ok: false, reason: 'number-conflict' };
  const { rows } = await db.query(
    `SELECT 1 FROM _app_document_reservations
     WHERE tenant_id = ? AND app_id = ? AND business_id = ? AND kind = ?
       AND source_model = ? AND source_record_id = ?`,
    [
      scope.tenantId,
      scope.appId,
      facts.businessId,
      facts.kind,
      facts.source.model,
      facts.source.recordId,
    ],
  );
  if (rows.length) return { ok: false, reason: 'source-conflict' };
  return { ok: true, number, counter };
}

/** Limited to the app's intentionally approved import lane. readReviewedSource
 * verifies live owner approval and the exact source row inside the lock. */
export async function reserveOfficialDocumentImport<
  DB extends DocumentDatabase,
>(
  db: DB,
  scope: DocumentScope,
  actorId: string,
  readReviewedSource: (tx: DB) => Promise<OfficialImportAuthority>,
): Promise<string> {
  assertDocumentKey(actorId);
  await lockDocumentIssuance(db, scope);
  const facts = await readReviewedSource(db);
  const preview = await previewOfficialDocumentImport(db, scope, facts);
  if (!preview.ok)
    throw new EngineError(
      'Retain this legacy reference separately or select a compatible series.',
      'refused',
      preview,
    );
  const { businessId, kind, source, numbering } = facts;
  const payload = {
    version: 1,
    actorId,
    source,
    numbering,
    reservedAt: new Date().toISOString(),
  };
  await db.execute`
    INSERT INTO _app_document_reservations
      (tenant_id, app_id, business_id, kind, official_number, source_model, source_record_id, payload)
    VALUES (${scope.tenantId}, ${scope.appId}, ${businessId}, ${kind},
      ${preview.number}, ${source.model}, ${source.recordId}, ${JSON.stringify(payload)})
  `;
  await advanceCounter(db, { ...scope, businessId, kind }, preview.counter);
  return preview.number;
}

const BUSINESS_IDENTITY_KEY = 'document_business_identity';
const BUSINESS_IDENTITY = /^business-[a-f0-9]{32}$/u;

/** Store a seed in the app database so copy/rehearsal and path/schema moves share it. */
export async function prepareOfficialBusinessIdentity(
  db: DocumentDatabase,
): Promise<void> {
  const identity = `business-${randomUUID().replaceAll('-', '')}`;
  await db.execute`
    INSERT INTO _app_meta (key, value) VALUES (${BUSINESS_IDENTITY_KEY}, ${identity})
    ON CONFLICT (key) DO NOTHING
  `;
}

/** Only the engine owner lane may call this. An allocated series takes
 * precedence over the seed, including for pre-seed apps after settings undo. */
export async function readOfficialBusinessIdentity(
  db: DocumentDatabase,
  dialect: 'sqlite' | 'postgres',
  scope: DocumentScope,
): Promise<{ initial: string; official: string | null }> {
  assertDocumentScope(scope);
  const { rows: meta } = await db.query(
    'SELECT value FROM _app_meta WHERE key = ?',
    [BUSINESS_IDENTITY_KEY],
  );
  const initial: unknown = meta[0]?.value;
  if (typeof initial !== 'string' || !BUSINESS_IDENTITY.test(initial))
    throw new EngineError(
      'The app business identity is unavailable.',
      'refused',
    );
  if (!(await documentLedgerPresent(db, dialect)))
    return { initial, official: null };
  return { initial, official: await readOfficialNumberedBusinessId(db, scope) };
}

/** Resolve the one existing business in the scoped official series. */
export async function readOfficialNumberedBusinessId(
  db: DocumentDatabase,
  scope: DocumentScope,
): Promise<string | null> {
  assertDocumentScope(scope);
  const { rows } = await db.query(
    `SELECT business_id FROM _app_document_series WHERE tenant_id = ? AND app_id = ?
     UNION
     SELECT business_id FROM _app_document_reservations WHERE tenant_id = ? AND app_id = ?
     LIMIT 2`,
    [scope.tenantId, scope.appId, scope.tenantId, scope.appId],
  );
  if (rows.length > 1)
    throw new EngineError(
      'The app has multiple official business identities. Its numbering cannot be changed.',
      'refused',
    );
  const official: unknown = rows[0]?.business_id ?? null;
  if (
    official !== null &&
    (typeof official !== 'string' || !BUSINESS_IDENTITY.test(official))
  )
    throw new EngineError(
      'The official business identity is invalid.',
      'refused',
    );
  return official;
}

const HISTORY_TABLES = [SERIES, RESERVATIONS, LINES, ORIGINS] as const;

/** Empty before this feature's boot migration, complete afterward. Catalog
 * introspection avoids a failed table read aborting a PostgreSQL transaction. */
export async function documentLedgerPresent(
  db: DocumentDatabase,
  dialect: 'sqlite' | 'postgres',
): Promise<boolean> {
  const tables = [LOCKS, ...HISTORY_TABLES];
  const placeholders = tables.map(() => '?').join(', ');
  const { rows } = await db.query(
    dialect === 'sqlite'
      ? `SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN (${placeholders})`
      : `SELECT table_name FROM information_schema.tables
          WHERE table_schema = current_schema() AND table_name IN (${placeholders})`,
    tables,
  );
  if (rows.length === 0) return false;
  if (rows.length !== tables.length)
    throw new EngineError('The app document ledger is incomplete.', 'refused');
  return true;
}

/** A history fingerprint for before/after copy publication or restore. Read
 * while holding the live app lifecycle fence. Compare existing history in the
 * replacement before swapping; a legacy copy without tables has empty history
 * only after additive initialization of the isolated copy. */
export async function documentIssuanceState(
  db: DocumentDatabase,
): Promise<string> {
  const hash = createHash('sha256');
  const batches = [
    [SERIES, 'tenant_id, app_id, business_id, kind, high_water'],
    [
      RESERVATIONS,
      'tenant_id, app_id, business_id, kind, official_number, model_name, model_stamp, record_id, attempt_id, source_model, source_record_id, payload',
    ],
    [LINES, 'tenant_id, app_id, line_model, line_id'],
    [ORIGINS, 'tenant_id, app_id, model_stamp, record_id, attempt_id, payload'],
  ] as const;
  for (const [table, columns] of batches) {
    hash.update(table);
    const { rows } = await db.query(
      `SELECT ${columns} FROM ${table} ORDER BY ${columns}`,
    );
    for (const row of rows) hash.update(JSON.stringify(row));
  }
  return hash.digest('hex');
}

export async function hasDocumentIssuanceHistory(
  db: DocumentDatabase,
  scope?: DocumentScope,
): Promise<boolean> {
  if (scope) assertDocumentScope(scope);
  for (const table of HISTORY_TABLES) {
    const { rows } = scope
      ? await db.query(
          `SELECT 1 FROM ${table} WHERE tenant_id = ? AND app_id = ? LIMIT 1`,
          [scope.tenantId, scope.appId],
        )
      : await db.query(`SELECT 1 FROM ${table} LIMIT 1`);
    if (rows.length) return true;
  }
  return false;
}

export function assertDocumentIssuancePreserved(
  before: string,
  replacement: string,
): void {
  if (before !== replacement)
    throw new EngineError(
      'This operation would replace official document history.',
      'refused',
    );
}
