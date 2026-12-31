import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ApplicationDataScope,
  ApplicationView,
  SmrtWebCollectionDefinition,
} from '@happyvertical/smrt-web';

export const notes: SmrtWebCollectionDefinition<{ title: string }> = {
  name: 'notes',
  className: 'Note',
  endpoint: '/notes',
  idField: 'id',
  actions: ['list', 'create', 'update', 'delete'],
  fields: { title: { type: 'text', required: true } },
};

export interface Summary {
  count: number;
  latest: string;
}

export function createService() {
  const directory = mkdtempSync(join(tmpdir(), 'smrt-views-'));
  const db = new DatabaseSync(join(directory, 'notes.sqlite'));
  const key = randomBytes(32);
  db.exec(`
    CREATE TABLE sessions (id TEXT PRIMARY KEY, actor TEXT, tenant TEXT, learner TEXT);
    CREATE TABLE folders (id TEXT PRIMARY KEY, owner TEXT, tenant TEXT, learner TEXT);
    CREATE TABLE notes (id INTEGER PRIMARY KEY, folder TEXT REFERENCES folders(id), title TEXT);
    INSERT INTO sessions VALUES
      ('one', 'ann', 'north', 'a'), ('two', 'ben', 'north', 'a'),
      ('three', 'ann', 'south', 'a'), ('four', 'ann', 'north', 'b');
    INSERT INTO folders VALUES
      ('home', 'ann', 'north', 'a'), ('other', 'ben', 'north', 'a'),
      ('remote', 'ann', 'south', 'a');
    INSERT INTO notes VALUES (1, 'home', 'First'), (2, 'other', 'Private'), (3, 'remote', 'Remote');
  `);

  // Only the signed session reaches the service. Each request checks the
  // current session and target relationship before consulting any revision.
  function sign(id: string) {
    return createHmac('sha256', key).update(id).digest();
  }

  function admit(credential: string, folder: string) {
    const [id, signature] = credential.split('.');
    if (!id || !signature) return false;
    const supplied = Buffer.from(signature, 'hex');
    const expected = sign(id);
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    )
      return false;
    return !!db
      .prepare(`
      SELECT 1 FROM sessions s JOIN folders f
        ON f.owner = s.actor AND f.tenant = s.tenant AND f.learner = s.learner
      WHERE s.id = ? AND f.id = ?
    `)
      .get(id, folder);
  }

  function rows(folder: string) {
    return db
      .prepare(
        'SELECT CAST(id AS TEXT) AS id, title FROM notes WHERE folder = ? ORDER BY id',
      )
      .all(folder) as { id: string; title: string }[];
  }

  function connect(id = 'one', folder = 'home') {
    const session = db
      .prepare('SELECT actor, tenant, learner FROM sessions WHERE id = ?')
      .get(id);
    if (!session) throw new Error('Unknown fixture session');
    const credential = `${id}.${sign(id).toString('hex')}`;
    const scope: ApplicationDataScope = {
      app: 'notes',
      server: 'local',
      contract: '1',
      authorization: id,
      principal: String(session.actor),
      tenant: String(session.tenant),
      learner: String(session.learner),
    };
    const reads: { revision?: string; kind: string }[] = [];
    const requests: string[] = [];

    function read(target: string, revision?: string) {
      if (!admit(credential, target)) return { kind: 'denied' } as const;
      const notes = rows(target);
      const value = { count: notes.length, latest: notes.at(-1)?.title ?? '' };
      const current = createHash('sha256')
        .update(JSON.stringify(value))
        .digest('hex');
      return current === revision
        ? ({ kind: 'unchanged', revision: current } as const)
        : ({ kind: 'data', value, revision: current } as const);
    }

    const view: ApplicationView<string, Summary> = {
      name: 'notes.summary',
      version: '1',
      dependencies: [notes.name],
      policy: 'protected',
      parseParams(target) {
        if (typeof target !== 'string') throw new Error('Expected folder');
        return target;
      },
      parseResult(value) {
        if (
          !value ||
          typeof value !== 'object' ||
          !('count' in value) ||
          typeof value.count !== 'number' ||
          !Number.isSafeInteger(value.count) ||
          !('latest' in value) ||
          typeof value.latest !== 'string'
        ) {
          throw new Error('Invalid summary');
        }
        return { count: value.count, latest: value.latest };
      },
      async load(target, { revision }) {
        const result = read(target, revision);
        reads.push({ revision, kind: result.kind });
        return result;
      },
    };

    const fetchFn: typeof fetch = async (input, init) => {
      const method = init?.method ?? 'GET';
      requests.push(method);
      if (!admit(credential, folder))
        return new Response(null, { status: 403 });
      const path = new URL(String(input), 'https://fixture.invalid').pathname;
      const noteId = path.split('/').at(-1);
      if (method === 'GET') return Response.json(rows(folder));
      if (method === 'DELETE') {
        const result = db
          .prepare('DELETE FROM notes WHERE folder = ? AND id = ?')
          .run(folder, noteId ?? '');
        return new Response(null, { status: result.changes ? 204 : 403 });
      }
      const { title } = JSON.parse(String(init?.body));
      if (typeof title !== 'string') return new Response(null, { status: 400 });
      if (method === 'POST') {
        const result = db
          .prepare('INSERT INTO notes (folder, title) VALUES (?, ?)')
          .run(folder, title);
        return Response.json({ id: String(result.lastInsertRowid), title });
      }
      if (method !== 'PUT') return new Response(null, { status: 405 });
      const result = db
        .prepare('UPDATE notes SET title = ? WHERE folder = ? AND id = ?')
        .run(title, folder, noteId ?? '');
      return result.changes
        ? Response.json({ id: noteId, title })
        : new Response(null, { status: 403 });
    };

    return { scope, view, fetchFn, reads, requests, read };
  }

  return {
    connect,
    rows,
    revoke(id: string) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    },
    close() {
      db.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
