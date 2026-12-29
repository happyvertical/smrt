import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseSync } from 'oxc-parser';
import { afterEach, describe, expect, it } from 'vitest';
import {
  comparePermissionShortcuts,
  countPermissionShortcuts,
  parsePermissionShortcutBaseline,
  scanPermissionShortcuts,
  scanProjectPermissionShortcuts,
} from '../permission-shortcut-scan.js';

const scan = (source: string) => scanPermissionShortcuts(source, 'src/a.ts');
const rules = (source: string) => scan(source).map((finding) => finding.rule);

const FLAGGED: Array<[string, string, string]> = [
  [
    'owner-count',
    'refusing unless there is exactly one owner',
    `async function check(db) {
       const owners = await findActiveOwners(db);
       if (owners.length !== 1) throw new Error('no');
     }`,
  ],
  [
    'owner-count',
    'answering from the first owner',
    `async function isOwner(user) {
       const owners = await memberships.findByRole(ownerRole.id);
       return owners[0]?.userId === user.id;
     }`,
  ],
  [
    'owner-count',
    'a first owner taken by destructuring',
    `const owner = async (user) => {
       const [first] = await listAdmins();
       if (first.id !== user.id) throw error(403);
     }`,
  ],
  [
    'owner-count',
    'a count kept in a variable',
    `function allow(activeOwners) {
       const single = activeOwners.length === 1;
       if (!single) return false;
       return true;
     }`,
  ],
  [
    'owner-count',
    'a number of owners from the database',
    `if (adminCount > 1) { throw new Error('ambiguous'); }`,
  ],
  [
    'owner-count',
    'picking the only owner or nobody',
    `const pick = (activeOwners) => activeOwners.length === 1 ? activeOwners.at(0) : null;`,
  ],
  [
    'owner-count',
    'people gathered from the owners, and whoever is left',
    `async function resolveLocalOwner(db) {
       const people = new Map();
       for (const owner of await findActiveOwners(db)) {
         const owned = people.get(owner.userId);
         if (owned) owned.push(owner);
         else people.set(owner.userId, [owner]);
       }
       const found = people.get(recorded) ??
         (people.size === 1 ? [...people.values()][0] : undefined);
     }`,
  ],
  [
    'email-list',
    'an environment list',
    `const ADMIN_EMAILS = (process.env.ADMIN_EMAILS ?? '').split(',');
     export const isAdmin = (user) => ADMIN_EMAILS.includes(user.email.toLowerCase());`,
  ],
  [
    'email-list',
    'a single address',
    `function ok() { if (session.user.email === process.env.OWNER_EMAIL) return true; }`,
  ],
  [
    'email-list',
    'a set, and some()',
    `export const a = (email) => superUserEmails.has(normalize(email));`,
  ],
  [
    'email-list',
    'some()',
    `export const a = (email) => staffEmails.some((entry) => entry === email);`,
  ],
  [
    'role-permission-table',
    'permission slugs by role',
    `const BY_ROLE = { owner: ['*'], member: ['notes.read', 'notes.create'] };`,
  ],
  [
    'role-permission-table',
    'computed keys, sets and a telling name',
    `export const rolePermissions = Object.freeze({
       [ROLES.OWNER]: new Set(['edit']), [ROLES.VIEWER]: new Set([]) });`,
  ],
  [
    'open-unless-production',
    'a bypass that only one value closes',
    `export const openLogin = process.env.OPEN_LOGIN !== 'off' && process.env.NODE_ENV !== 'production';`,
  ],
  [
    'open-unless-production',
    'a sign-in route refused only in production',
    `app.post('/session/demo-login', async (req, res) => {
       if (process.env.NODE_ENV === 'production') return res.status(404).end();
       await issue(req.body.email);
     });`,
  ],
  [
    'open-unless-production',
    'a route matched by hand, with a default',
    `async function handle(path, method) {
       if (path === '/session/quick-login' && method === 'POST') {
         if ((process.env.NODE_ENV ?? 'development') === 'production') throw new Error('off');
         return createSession();
       }
     }`,
  ],
  [
    'open-unless-production',
    'through a named constant',
    `const isProduction = process.env.NODE_ENV === 'production';
     function demoSession(event) {
       if (!isProduction) return signInAs('demo');
       return null;
     }`,
  ],
  [
    'role-name',
    'a role name deciding access',
    `if (membership.role !== 'owner') throw error(403);`,
  ],
  [
    'role-name',
    'a list of role names',
    `export const ok = (user) => ['admin', 'owner'].includes(user.role);`,
  ],
  [
    'role-name',
    'roles on a principal',
    `function ok() { if (!principal.roles?.includes('admin')) return deny(); }`,
  ],
];

const HARMLESS: Array<[string, string]> = [
  [
    'a plural in a label',
    `const label = owners.length === 1 ? 'owner' : 'owners'; const memberships = 1;`,
  ],
  [
    'asking whether anybody owns it yet',
    `const activeOwners = await findActiveOwners(db); if (activeOwners.length > 0) throw new Error('claimed');`,
  ],
  [
    'keeping the last owner',
    `async function removeOwner(id) {
       const owners = await memberships.findByRole(ownerRole.id);
       if (owners.length <= 1) throw new Error('A tenant must keep at least one owner');
     }`,
  ],
  [
    'owners of something else',
    `const owners = await users.list({ where: { profileId } });
     if (owners.length !== 1) throw new Error('ambiguous profile for membership');`,
  ],
  [
    "one person's own memberships",
    `function ok() {
       const ownerMemberships = memberships.filter((m) => m.userId === user.id);
       if (ownerMemberships.length !== 1) return false;
     }`,
  ],
  [
    'comparing two addresses',
    `if (invitation.email !== user.email) throw new Error('owner mismatch');`,
  ],
  [
    'finding a user by address',
    `const user = admins.find((entry) => entry.email === email);`,
  ],
  [
    'role labels',
    `const ROLE_LABELS = { owner: 'Owner', member: 'Member' };
     const ROLE_ORDER = { owner: ['Owner'], member: ['Member'] };`,
  ],
  [
    'a secure cookie in a sign-in handler',
    `function login() { cookies.set('admin', id, { secure: process.env.NODE_ENV === 'production' }); }`,
  ],
  [
    'an explicit switch as well as NODE_ENV',
    `export const devAuth = process.env.DEV_AUTH === 'true' && process.env.NODE_ENV !== 'production';`,
  ],
  [
    'a default that is closed when NODE_ENV is unset',
    `export const devAuth = (process.env.NODE_ENV ?? 'production') !== 'production';`,
  ],
  [
    'logging outside production',
    `function login() { if (process.env.NODE_ENV !== 'production') { console.log('admin login()'); } }`,
  ],
  [
    'development tooling that is not access',
    `if (process.env.NODE_ENV !== 'production') { warnOnce('slow adminPath'); }`,
  ],
  [
    'a row describing itself',
    `class Participant { isOwner() { return this.role === 'owner'; } }`,
  ],
  [
    'picking rows by role',
    `const last = comments.find((c) => c.role === 'owner'); const owned = rows.filter((r) => r.role === 'owner');`,
  ],
  [
    'text in comments and strings',
    `// owners.length === 1 && process.env.NODE_ENV !== 'production' devLogin
     const doc = "if (owners.length === 1) return true; ADMIN_EMAILS.includes(email)";`,
  ],
  [
    'the calls to use instead',
    `if (!(await isInstallationOwner(user, { db }))) throw error(403);
     if (!(await can(user, 'notes.update', tenant, { db }))) throw error(403);`,
  ],
  ['a file that does not parse', `const owners = ; if (owners.length === 1`],
];

describe('permission shortcut scan (#6470)', () => {
  it.each(FLAGGED)('flags %s: %s', (rule, _name, source) => {
    expect(rules(source)).toEqual([rule]);
    const [finding] = scan(source);
    expect(finding.message).toContain('can(person, permission, tenant');
    expect(finding.severity).toBe(rule === 'role-name' ? 'low' : 'warning');
  });

  it.each(HARMLESS)('leaves %s alone', (name, source) => {
    expect(rules(source)).toEqual([]);
    const parses = parseSync('src/a.ts', source).errors.length === 0;
    expect(parses).toBe(name !== 'a file that does not parse');
  });

  it('accepts an inline exception only with a reason', () => {
    const line = `if (adminCount > 1) throw new Error('no');`;
    expect(
      rules(`// smrt-permission-ok: counts seats for billing\n${line}`),
    ).toEqual([]);
    expect(
      rules(`${line} // smrt-permission-ok: counts seats for billing`),
    ).toEqual([]);
    expect(
      rules(
        `// smrt-permission-ok: counts seats,\n// which billing needs\n${line}`,
      ),
    ).toEqual([]);
    for (const comment of ['smrt-permission-ok', 'smrt-permission-ok: ok']) {
      expect(rules(`// ${comment}\n${line}`)).toEqual([
        'exception-without-reason',
        'owner-count',
      ]);
    }
    expect(
      rules(
        `// smrt-permission-ok: counts seats for billing\nconst a = 1;\n${line}`,
      ),
    ).toEqual(['owner-count']);
  });

  it('counts by content, so moving a line is not a new finding', () => {
    const line = `if (adminCount > 1) throw new Error('no');\n`;
    const before = scan(line);
    const baseline = countPermissionShortcuts(before);
    expect(
      comparePermissionShortcuts(scan(`\n\n${line}`), baseline),
    ).toMatchObject({ fresh: [], stale: [] });

    const twice = comparePermissionShortcuts(scan(line + line), baseline);
    expect(twice.fresh).toHaveLength(1);
    expect(twice.shrunk).toEqual(baseline);

    const fixed = comparePermissionShortcuts([], baseline);
    expect(fixed.stale).toEqual(Object.keys(baseline));
    expect(fixed.shrunk).toEqual({});
  });

  it('refuses a malformed baseline', () => {
    for (const text of ['{}', '{"findings":[]}', '{"findings":{"a":0}}']) {
      expect(() => parsePermissionShortcutBaseline(text)).toThrow();
    }
  });

  it('stays linear on a large repetitive file', () => {
    const unit = `if (adminCount > 1 && process.env.NODE_ENV !== 'x') f(${'"a b" + '.repeat(20)}1);\n`;
    const time = (count: number) => {
      const source = unit.repeat(count);
      const started = performance.now();
      scan(source);
      return performance.now() - started;
    };
    time(200);
    expect(time(4000)).toBeLessThan(5000);
    // One condition with very many production tests, and one long call chain.
    const many = Array.from(
      { length: 800 },
      (_, i) => `process.env.NODE_ENV !== 'production' && a${i}`,
    ).join(' && ');
    const chain = `admins${".includes(email).has('x')".repeat(300)}`;
    const started = performance.now();
    expect(
      rules(`function devLogin() { if (${many}) return ${chain}; }`),
    ).toContain('open-unless-production');
    expect(performance.now() - started).toBeLessThan(2000);
    const nested = `${'(a && '.repeat(400)}adminCount > 1${')'.repeat(400)}`;
    expect(rules(`if (${nested}) throw new Error();`)).toEqual(['owner-count']);
  }, 30_000);

  describe('a project', () => {
    let root: string | undefined;
    afterEach(() => {
      if (root) rmSync(root, { recursive: true, force: true });
    });

    it('fails, naming the file, when one cannot be read to the end', () => {
      root = mkdtempSync(join(tmpdir(), 'smrt-shortcuts-'));
      const project = root;
      mkdirSync(join(project, 'src'));
      writeFileSync(
        join(project, 'src/deep.ts'),
        `const admins = ${"'a' + ".repeat(20_000)}'a';`,
      );
      expect(() => scanProjectPermissionShortcuts(project)).toThrow(
        /src\/deep\.ts could not be scanned/,
      );
    });

    it('reads server sources only', () => {
      const project = mkdtempSync(join(tmpdir(), 'smrt-shortcuts-'));
      root = project;
      const bad = `if (adminCount > 1) throw new Error('no');\n`;
      for (const [file, text] of [
        ['src/lib/server/auth.ts', bad],
        ['server/index.js', bad],
        ['server.ts', bad],
        ['vite.config.ts', bad],
        ['src/lib/auth.test.ts', bad],
        ['src/lib/state.svelte.ts', bad],
        ['src/__tests__/helper.ts', bad],
        ['src/lib/generated.ts', `// Auto-generated\n${bad}`],
        ['src/node_modules/x/index.js', bad],
        ['dist/index.js', bad],
      ]) {
        mkdirSync(dirname(join(project, file)), { recursive: true });
        writeFileSync(join(project, file), text);
      }
      expect(
        scanProjectPermissionShortcuts(project)
          .map((finding) => finding.file)
          .sort(),
      ).toEqual(['server.ts', 'server/index.js', 'src/lib/server/auth.ts']);
    });
  });
});
