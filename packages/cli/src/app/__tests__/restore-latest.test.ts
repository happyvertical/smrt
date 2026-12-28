/**
 * `smrt app restore-latest` (#4805) end to end in-process: real local
 * installations, real encrypted snapshots, the real custody records and state
 * roots, and an in-memory relay that follows the lease rules (base must be
 * the head; one holder; fencing token per grant). Fixtures:
 * `restore-test-support.ts`.
 */

import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  INSTALLATION_CUSTODY_FILE,
  initializeLocalApplicationRuntime,
  inspectInstallationCustody,
  PHONE_ACCESS_STATE_PATHS,
  readVaultSyncRecord,
  restoreInstallation,
  retireInstallation,
  writeVaultSyncRecord,
} from '@happyvertical/smrt-app-runtime';
import { describe, expect, it } from 'vitest';
import { verifyUserAppDatabase } from '../restore-latest.js';
import { VAULT_EXIT_CODES } from '../vault-exit-codes.js';
import {
  ACCOUNT,
  APP_ID,
  harness,
  installRestoreHooks,
  keyring,
  marker,
  setMarker,
  siblings,
} from './restore-test-support.js';
import { loadTestEngine } from './user-app-test-support.js';

installRestoreHooks();

const VIEWER = "(SELECT id FROM roles WHERE slug = 'viewer')";

/** What the app does with its tokens and sessions while it runs. */
function access(h: Awaited<ReturnType<typeof harness>>) {
  const open = async <T>(
    data: string,
    run: (
      runtime: Awaited<
        ReturnType<typeof initializeLocalApplicationRuntime>
      >['runtime'],
    ) => Promise<T>,
  ) => {
    h.use(data);
    const { runtime } = await initializeLocalApplicationRuntime({
      appId: APP_ID,
      dataDirectory: data,
      sourceRoot: h.app,
      bindHost: '127.0.0.1',
    });
    try {
      return await run(runtime);
    } finally {
      await runtime.db.close?.();
    }
  };
  const issue = (data: string) =>
    open(data, async (runtime) => {
      const signed = await runtime.signInOwner?.({ name: 'Owner' });
      // A permission of the owner that a viewer does not have.
      const { rows } = await runtime.db.query(
        `SELECT slug FROM permissions WHERE id IN (
           SELECT permission_id FROM role_permissions
           WHERE role_id = (SELECT id FROM roles WHERE slug = 'owner'))
         AND id NOT IN (
           SELECT permission_id FROM role_permissions WHERE role_id = ${VIEWER})
         LIMIT 1`,
      );
      const { slug } = rows[0] as { slug: string };
      const token = await runtime.mcpTokens?.issue({ scopes: [slug] });
      return {
        session: signed?.sessionToken as string,
        sessionId: signed?.sessionId as string,
        ...token,
      } as {
        session: string;
        sessionId: string;
        id: string;
        token: string;
      };
    });
  type Issued = { session: string; token: string };
  /** What the token and the session may do now; null when refused. */
  const rights = (data: string, issued: Issued) =>
    open(data, async (runtime) => [
      (await runtime.mcpTokens?.verify(issued.token))?.scopes ?? null,
      (await runtime.restoreSession(issued.session))?.permissions ?? null,
    ]);
  const works = async (data: string, issued: Issued) =>
    (await rights(data, issued)).map((held) => held !== null);
  return { open, issue, rights, works };
}

describe('smrt app restore-latest', () => {
  it('restores the latest snapshot onto a new machine and moves custody there', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'laptop v1');
    await h.relay.publish(laptop, 'device-laptop', h.keys);

    const desktop = join(h.root, 'desktop');
    const result = await h.run(desktop, 'device-desktop', ['--origin-retired']);
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: 'restored',
      sequence: 1,
      custody: 'moved',
      previousRoot: null,
    });
    // A fresh connection sees the restored data (no stale second view).
    expect(marker(desktop)).toBe('laptop v1');
    expect(readVaultSyncRecord(h.stateRootOf(desktop))).toMatchObject({
      accountId: ACCOUNT,
      baseSequence: 1,
      highestSeenSequence: 1,
      localWritesPending: false,
    });
    h.use(desktop);
    const custody = await inspectInstallationCustody({
      appId: APP_ID,
      dataDirectory: desktop,
      sourceRoot: h.app,
    });
    expect(custody.status).toBe('in-custody');
    // The relay lease was taken at the target and released afterwards.
    expect(h.relay.state.calls).toContain('/v1/lease/acquire');
    expect(h.relay.state.holder).toBeNull();
    expect(siblings(h.root, desktop)).toEqual([]);
  });

  it('replaces a stale data root on a second device of the same installation', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    expect((await h.run(desktop, 'device-desktop')).code).toBe(0);

    setMarker(laptop, 'v2');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const again = await h.run(desktop, 'device-desktop');
    expect(again.code).toBe(0);
    expect(JSON.parse(again.stdout)).toMatchObject({ sequence: 2 });
    expect(marker(desktop)).toBe('v2');
    // The replaced root is always kept: the record says nothing is pending,
    // but the app does not yet mark writes made after the last publish.
    const kept = JSON.parse(again.stdout).previousRoot;
    expect(marker(kept)).toBe('v1');
    const keptName = kept.slice(h.root.length + 1);
    expect(siblings(h.root, desktop).sort()).toEqual([
      keptName,
      `${keptName}.set-aside`,
    ]);

    const current = await h.run(desktop, 'device-desktop');
    expect(JSON.parse(current.stdout).status).toBe('up-to-date');
  });

  it('keeps this computer’s own phones, turned off, whatever the snapshot has', async () => {
    const h = await harness();
    const { issue } = access(h);
    const phone = (root: string) => {
      const db = new DatabaseSync(join(root, 'application.sqlite'));
      const pairedBy = db
        .prepare(
          'SELECT user_id AS userId, tenant_id AS tenantId FROM memberships',
        )
        .get();
      db.close();
      return { id: 'owned', pairedBy: { ...pairedBy } };
    };
    const phones = (root: string, who: string) => {
      const devices = [phone(root), { id: 'nobody', pairedBy: null }];
      mkdirSync(join(root, 'lan'), { recursive: true, mode: 0o700 });
      for (const path of PHONE_ACCESS_STATE_PATHS)
        writeFileSync(
          join(root, path),
          JSON.stringify({ v: 1, who, enabled: true, devices }),
          { mode: 0o600 },
        );
    };
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    await issue(laptop);
    phones(laptop, 'laptop');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    expect((await h.run(desktop, 'device-desktop')).code).toBe(0);
    expect(marker(desktop)).toBe('v1');
    for (const path of PHONE_ACCESS_STATE_PATHS)
      expect(existsSync(join(desktop, path))).toBe(false);

    phones(desktop, 'desktop');
    setMarker(laptop, 'v2');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    expect((await h.run(desktop, 'device-desktop')).code).toBe(0);
    expect(marker(desktop)).toBe('v2');
    for (const path of PHONE_ACCESS_STATE_PATHS)
      expect(JSON.parse(readFileSync(join(desktop, path), 'utf8'))).toEqual({
        v: 1,
        who: 'desktop',
        enabled: path !== 'lan/phone-access.json',
        // Only a phone that an owner paired is ever served.
        devices: path.endsWith('lan-devices.json')
          ? [phone(desktop)]
          : [phone(desktop), { id: 'nobody', pairedBy: null }],
      });
  });

  it('keeps this computer’s own app tokens and sessions, whatever the snapshot has', async () => {
    const h = await harness();
    const { open, issue, works } = access(h);
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    const theirs = await issue(laptop);
    expect(await works(laptop, theirs)).toEqual([true, true]);
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    const declared = ['--origin-retired'];
    expect((await h.run(desktop, 'device-desktop', declared)).code).toBe(0);
    expect(marker(desktop)).toBe('v1');
    expect(await works(desktop, theirs)).toEqual([false, false]);

    const lost = await issue(desktop);
    const mine = await issue(desktop);
    await h.relay.publish(desktop, 'device-desktop', h.keys);
    await open(desktop, async (runtime) => {
      await runtime.mcpTokens?.revoke(lost.id);
      await runtime.db.query(
        'DELETE FROM sessions WHERE id = ?',
        lost.sessionId,
      );
    });
    // A refused restore changes nothing here.
    h.relay.state.latestOverride = 1;
    expect((await h.run(desktop, 'device-desktop')).code).not.toBe(0);
    h.relay.state.latestOverride = null;
    expect(await works(desktop, lost)).toEqual([false, false]);
    expect(await works(desktop, mine)).toEqual([true, true]);

    const again = [...declared, '--discard-local'];
    expect((await h.run(desktop, 'device-desktop', again)).code).toBe(0);
    expect(await works(desktop, lost)).toEqual([false, false]);
    expect(await works(desktop, theirs)).toEqual([false, false]);
    expect(await works(desktop, mine)).toEqual([true, true]);
  });

  it.each([
    ['does not know its person', false],
    ['has the same ids for its person', true],
  ])('keeps no access when the snapshot is of another app and %s', async (_name, shared) => {
    const h = await harness();
    const { issue, works } = access(h);
    const [laptop, desktop] = ['laptop', 'desktop'].map((name) =>
      join(h.root, name),
    );
    await h.boot(laptop, 'theirs');
    await h.boot(desktop, 'mine');
    const theirs = await issue(laptop);
    const mine = await issue(desktop);
    expect(await works(desktop, mine)).toEqual([true, true]);
    if (shared) {
      // The desktop's person, a viewer in a tenant of their own there.
      const [from, to] = [desktop, laptop].map(
        (data) => new DatabaseSync(join(data, 'application.sqlite')),
      );
      const other = { email: 'other@example.com', slug: 'other' };
      for (const table of ['users', 'tenants', 'memberships'])
        for (const row of from.prepare(`SELECT * FROM ${table}`).all()) {
          for (const [name, value] of Object.entries(other))
            if (name in row) row[name] = value;
          const names = Object.keys(row);
          to.prepare(
            `INSERT INTO ${table} (${names.map((name) => `"${name}"`)})
             VALUES (${names.map(() => '?')})`,
          ).run(...Object.values(row));
        }
      const { id } = from.prepare('SELECT id FROM users').get() as {
        id: string;
      };
      to.prepare(
        `UPDATE memberships SET role_id = ${VIEWER} WHERE user_id = ?`,
      ).run(id);
      from.close();
      to.close();
    }
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const flags = ['--replace-installation', '--origin-retired'];
    // The desktop's own data is not in the vault.
    const result = await h.run(desktop, 'device-desktop', [
      ...flags,
      '--discard-local',
    ]);
    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(marker(desktop)).toBe('theirs');
    for (const issued of [mine, theirs])
      expect(await works(desktop, issued)).toEqual([false, false]);
    expect(await works(desktop, await issue(desktop))).toEqual([true, true]);
  });

  it.each([
    ['a viewer', `UPDATE memberships SET role_id = ${VIEWER}`, 'viewer'],
    [
      'no active member',
      "UPDATE memberships SET status = 'suspended'",
      'refused',
    ],
    ['suspended', "UPDATE users SET status = 'suspended'", 'refused'],
    ['unknown', 'DELETE FROM memberships; DELETE FROM users', 'refused'],
  ])('what is kept may do no more than the snapshot lets its person: %s', async (_name, then, expected) => {
    const h = await harness();
    const { issue, rights } = access(h);
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'now');
    const mine = await issue(laptop);
    const [scopes, held] = await rights(laptop, mine);
    expect(scopes).toHaveLength(1);
    const file = join(laptop, 'application.sqlite');
    const now = readFileSync(file);
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    const viewer = db
      .prepare(
        `SELECT p.slug FROM permissions p
         JOIN role_permissions r ON r.permission_id = p.id
         WHERE r.role_id = ${VIEWER}`,
      )
      .all()
      .map(({ slug }) => String(slug));
    db.exec(then);
    db.close();
    expect(held?.length).toBeGreaterThan(viewer.length);
    setMarker(laptop, 'then');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    writeFileSync(file, now);
    const result = await h.run(laptop, 'device-laptop', ['--discard-local']);
    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(marker(laptop)).toBe('then');
    const [token, session] = await rights(laptop, mine);
    expect([token, session && [...session].sort()]).toEqual(
      // An app token needs its person to own the installation.
      expected === 'viewer' ? [null, viewer.sort()] : [null, null],
    );
  });

  const OWNS = "(SELECT id FROM permissions WHERE slug = 'installation.owner')";
  const override = (effect: string) => `INSERT INTO membership_overrides
    (id, slug, context, membership_id, permission_id, effect)
    SELECT 'o-${effect}', 'o-${effect}', '', id, ${OWNS}, '${effect}' FROM memberships`;
  const DEMOTE = `UPDATE memberships SET role_id = ${VIEWER}`;
  it.each([
    ['is a viewer', DEMOTE, false],
    ['is denied the permission', override('deny'), false],
    [
      'is denied it with the whole tenant',
      `INSERT INTO tenant_permission_overrides
        (id, slug, context, tenant_id, permission_id, effect)
        SELECT 't', 't', '', id, ${OWNS}, 'deny' FROM tenants`,
      false,
    ],
    [
      'has a suspended tenant',
      "UPDATE tenants SET status = 'suspended'",
      false,
    ],
    [
      'is a viewer in a group of owners',
      `${DEMOTE};
       INSERT INTO groups (id, slug, context, name, tenant_id)
         SELECT 'g', 'g', '', 'g', id FROM tenants;
       INSERT INTO group_members (id, slug, context, group_id, user_id)
         SELECT 'gm', 'gm', '', 'g', id FROM users;
       INSERT INTO group_roles (id, slug, context, group_id, role_id)
         SELECT 'gr', 'gr', '', 'g', id FROM roles WHERE slug = 'owner'`,
      true,
    ],
    [
      'was given it over the denial of the whole tenant',
      `INSERT INTO tenant_permission_overrides
        (id, slug, context, tenant_id, permission_id, effect)
        SELECT 't', 't', '', id, ${OWNS}, 'deny' FROM tenants;
       ${override('grant')}`,
      true,
    ],
    ['is a viewer who was given it', `${DEMOTE}; ${override('grant')}`, true],
  ])('a restore does not give back the app token of a person who %s here now', async (_name, change, owns) => {
    const h = await harness();
    const { issue, works } = access(h);
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'then');
    const mine = await issue(laptop);
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const db = new DatabaseSync(join(laptop, 'application.sqlite'), {
      enableForeignKeyConstraints: false,
    });
    db.exec(change);
    db.close();
    // The same answer as the running app gives, before and after.
    expect((await works(laptop, mine))[0]).toBe(owns);
    const result = await h.run(laptop, 'device-laptop', ['--discard-local']);
    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(marker(laptop)).toBe('then');
    expect((await works(laptop, mine))[0]).toBe(owns);
  });

  it('a restore does not make a used recovery link work again', async () => {
    const h = await harness();
    const { open, issue } = access(h);
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'then');
    await issue(laptop);
    const { token } = await open(laptop, (runtime) =>
      runtime.rotateBootstrapInvitation({ existingOwner: true }),
    );
    // The backup has the link while it still works.
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const redeem = () =>
      open(laptop, async (runtime) =>
        runtime.signInOwner?.({ recoveryToken: token }),
      );
    expect((await redeem())?.sessionToken).toBeTruthy();
    await expect(redeem()).rejects.toThrow();
    const result = await h.run(laptop, 'device-laptop', ['--discard-local']);
    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(marker(laptop)).toBe('then');
    await expect(redeem()).rejects.toThrow();
  });

  it('refuses while another writer holds the local lease (two SQLite writers, smrt#3379)', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    await h.boot(desktop, 'desktop local');
    // The running web process: it holds writer.lease and has the database
    // open. Restore must not replace the file underneath that connection.
    const state = h.stateRootOf(desktop);
    writeFileSync(
      join(state, 'writer.lease'),
      `${JSON.stringify({ schemaVersion: 1, pid: process.ppid, instance: randomBytes(16).toString('hex') })}\n`,
      { mode: 0o600 },
    );
    const web = new DatabaseSync(join(desktop, 'application.sqlite'));
    try {
      const result = await h.run(desktop, 'device-desktop', [
        '--replace-installation',
      ]);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain('Another application writer is active');
      expect(h.relay.state.calls).toEqual([]);
      const row = web
        .prepare("SELECT value FROM restore_marker WHERE name = 'marker'")
        .get() as { value: string };
      expect(row.value).toBe('desktop local');
    } finally {
      web.close();
      rmSync(join(state, 'writer.lease'), { force: true });
    }
  });

  it('refuses a downgrade below the highest sequence this device has seen', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    expect((await h.run(desktop, 'device-desktop')).code).toBe(0);
    // A hostile relay now presents the older snapshot as latest.
    h.relay.state.latestOverride = 1;
    const result = await h.run(desktop, 'device-desktop', ['--discard-local']);
    expect(result.code).toBe(VAULT_EXIT_CODES.downgrade_refused);
    expect(result.stderr).toContain('older than sequence 2');
  });

  it('refuses to discard unpublished local writes unless asked, then keeps the previous root', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    expect((await h.run(desktop, 'device-desktop')).code).toBe(0);
    const state = h.stateRootOf(desktop);
    const sync = readVaultSyncRecord(state);
    writeVaultSyncRecord(state, {
      ...(sync as NonNullable<typeof sync>),
      localWritesPending: true,
    });
    setMarker(desktop, 'unpublished edit');

    const refused = await h.run(desktop, 'device-desktop');
    expect(refused.code).toBe(VAULT_EXIT_CODES.local_writes_pending);
    expect(refused.stderr).toContain('--discard-local');
    expect(marker(desktop)).toBe('unpublished edit');

    const replaced = await h.run(desktop, 'device-desktop', [
      '--discard-local',
    ]);
    expect(replaced.code).toBe(0);
    const report = JSON.parse(replaced.stdout);
    expect(marker(desktop)).toBe('v1');
    expect(marker(report.previousRoot)).toBe('unpublished edit');
  });

  it('refuses a snapshot sealed for another account and leaves the live root alone', async () => {
    const h = await harness();
    const other = join(h.root, 'other');
    await h.boot(other, 'other family');
    // Same key material and an equal-length account id: only the envelope's
    // authenticated account binding can tell the snapshots apart.
    await h.relay.publish(other, 'device-other', h.keys, {
      accountId: 'acct-others',
    });
    const desktop = join(h.root, 'desktop');
    await h.boot(desktop, 'desktop local');

    const result = await h.run(desktop, 'device-desktop', [
      '--discard-local',
      '--replace-installation',
    ]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('failed authentication');
    expect(marker(desktop)).toBe('desktop local');
    expect(siblings(h.root, desktop)).toEqual([]);
    expect(h.relay.state.holder).toBeNull();
  });

  it('refuses a snapshot of a different installation without --replace-installation', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    await h.boot(desktop, 'independent install');

    const refused = await h.run(desktop, 'device-desktop', ['--discard-local']);
    expect(refused.code).toBe(VAULT_EXIT_CODES.installation_mismatch);
    expect(refused.stderr).toContain('different installation');
    expect(marker(desktop)).toBe('independent install');
    expect(siblings(h.root, desktop)).toEqual([]);

    const replaced = await h.run(desktop, 'device-desktop', [
      '--discard-local',
      '--replace-installation',
    ]);
    expect(replaced.code).toBe(0);
    expect(marker(desktop)).toBe('v1');
    // The replaced installation was never published: it is kept.
    expect(marker(JSON.parse(replaced.stdout).previousRoot)).toBe(
      'independent install',
    );
  });

  it('treats a data root with no recorded vault position as unpublished', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    // The same installation copied here earlier, then edited offline.
    const desktop = join(h.root, 'desktop');
    const { cpSync } = await import('node:fs');
    cpSync(laptop, desktop, { recursive: true });
    setMarker(desktop, 'offline edit');
    const refused = await h.run(desktop, 'device-desktop');
    expect(refused.code).toBe(VAULT_EXIT_CODES.local_writes_pending);
    expect(refused.stderr).toContain('--discard-local');
    expect(marker(desktop)).toBe('offline edit');
    expect(h.relay.state.calls).toEqual([]);
  });

  it('leaves custody pending without --origin-retired', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    const result = await h.run(desktop, 'device-desktop');
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).custody).toBe('pending');
    h.use(desktop);
    const custody = await inspectInstallationCustody({
      appId: APP_ID,
      dataDirectory: desktop,
      sourceRoot: h.app,
    });
    expect(custody.status).not.toBe('in-custody');
    expect(custody.resolutions).toContain('restore');
  });

  it('threat: refuses to restore over a retired location, even with --origin-retired, until the retirement is reversed explicitly', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    expect(
      (await h.run(desktop, 'device-desktop', ['--origin-retired'])).code,
    ).toBe(0);
    setMarker(laptop, 'v2');
    await h.relay.publish(laptop, 'device-laptop', h.keys);

    // This location's installation moves away (a move, or a cloud migration).
    h.use(desktop);
    const options = {
      appId: APP_ID,
      dataDirectory: desktop,
      sourceRoot: h.app,
    };
    await retireInstallation(options);
    const callsBefore = h.relay.state.calls.length;

    for (const argv of [[], ['--origin-retired'], ['--discard-local']]) {
      const refused = await h.run(desktop, 'device-desktop', argv);
      expect(refused.code).toBe(VAULT_EXIT_CODES.location_retired);
      expect(refused.stderr).toContain('retired');
      expect(refused.stderr).toContain('installation restore --origin-retired');
    }
    // Nothing was contacted, replaced or un-retired.
    expect(h.relay.state.calls.length).toBe(callsBefore);
    expect(marker(desktop)).toBe('v1');
    expect((await inspectInstallationCustody(options)).status).toBe('retired');

    // Reversing the retirement is its own explicit declaration; then the
    // restore proceeds as on any other location.
    await restoreInstallation({ ...options, originRetired: true });
    const result = await h.run(desktop, 'device-desktop');
    expect(result.code).toBe(0);
    expect(marker(desktop)).toBe('v2');
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: 'restored',
      sequence: 2,
    });
  });

  it('threat: an unreadable custody record refuses the restore instead of overwriting around it', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    await h.boot(desktop, 'desktop local');
    writeFileSync(
      join(h.stateRootOf(desktop), INSTALLATION_CUSTODY_FILE),
      'not a record',
      { mode: 0o600 },
    );
    const result = await h.run(desktop, 'device-desktop', [
      '--discard-local',
      '--replace-installation',
    ]);
    expect(result.code).toBe(VAULT_EXIT_CODES.custody_unusable);
    expect(result.stderr).toContain('custody record');
    expect(marker(desktop)).toBe('desktop local');
    expect(h.relay.state.calls).toEqual([]);
  });

  it('removes plaintext leftovers of a restore that crashed before its journal', async () => {
    const h = await harness();
    const desktop = join(h.root, 'desktop');
    await h.boot(desktop, 'original');
    const hex = () => randomBytes(8).toString('hex');
    const candidate = join(h.root, `.desktop.restore-${hex()}`);
    const staging = join(
      h.root,
      `..desktop.restore-${hex()}.123.${hex()}.partial`,
    );
    const download = join(h.root, `.desktop.download-${hex()}`);
    const kept = join(h.root, `.desktop.previous-${hex()}`);
    for (const path of [candidate, staging, kept]) mkdirSync(path);
    writeFileSync(download, 'ciphertext');
    const result = await h.run(desktop, 'device-desktop', ['--recover']);
    expect(result.code).toBe(0);
    for (const path of [candidate, staging, download]) {
      expect(existsSync(path)).toBe(false);
    }
    expect(existsSync(kept)).toBe(true);
    expect(marker(desktop)).toBe('original');
  });

  it('refuses a snapshot whose database fails its integrity check', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    writeFileSync(join(laptop, 'application.sqlite'), randomBytes(8192), {
      mode: 0o600,
    });
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    const result = await h.run(desktop, 'device-desktop');
    expect(result.code).toBe(VAULT_EXIT_CODES.candidate_invalid);
    expect(result.stderr).toContain('integrity check');
    expect(existsSync(desktop)).toBe(false);
    expect(siblings(h.root, desktop)).toEqual([]);
  });

  it('verifies the user app database of the snapshot too (#5193)', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    const { AppHost, MemoryVersionStore } = await loadTestEngine();
    const host = await AppHost.open(join(laptop, 'user-app'), {
      store: new MemoryVersionStore(),
    });
    await host.execute(
      {
        type: 'defineModel',
        name: 'Chore',
        fields: { title: { type: 'text' } },
      },
      { author: 't' },
    );
    await host.close();
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    expect((await h.run(desktop, 'device-desktop')).code).toBe(0);
    expect(existsSync(join(desktop, 'user-app', 'app.db'))).toBe(true);
    // The check leaves no write-ahead files beside the restored database.
    expect(existsSync(join(desktop, 'user-app', 'app.db-wal'))).toBe(false);
    expect(existsSync(join(desktop, 'user-app', 'app.db-shm'))).toBe(false);
  });

  it('names what is wrong with a user app database it cannot accept (#5193)', async () => {
    const candidate = join(
      mkdtempSync(join(tmpdir(), 'smrt-user-app-verify-')),
      'candidate',
    );
    mkdirSync(join(candidate, 'user-app'), { recursive: true });
    writeFileSync(join(candidate, 'user-app', 'app.db'), 'x');
    const engine = (inspection: object | Error) =>
      (async () => ({
        inspectUserApp: async () => {
          if (inspection instanceof Error) throw inspection;
          return inspection;
        },
      })) as never;
    await expect(
      verifyUserAppDatabase(
        candidate,
        engine({ integrity: false, recorded: false }),
      ),
    ).rejects.toThrow(/user app database failed its integrity check/);
    await expect(
      verifyUserAppDatabase(
        candidate,
        engine({ integrity: true, recorded: false }),
      ),
    ).rejects.toThrow(/no readable definition/);
    // The engine is missing or cannot open it: fail closed, never accept.
    await expect(
      verifyUserAppDatabase(candidate, engine(new Error('not installed'))),
    ).rejects.toThrow(/could not be checked/);
    await expect(
      verifyUserAppDatabase(
        candidate,
        engine({ integrity: true, recorded: true }),
      ),
    ).resolves.toBeUndefined();
    // No user app in the snapshot: nothing to check.
    await expect(
      verifyUserAppDatabase(join(candidate, 'nowhere'), engine(new Error('x'))),
    ).resolves.toBeUndefined();
    rmSync(join(candidate, '..'), { recursive: true, force: true });
  });

  it('refuses a snapshot whose user app database fails its integrity check (#5193)', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    mkdirSync(join(laptop, 'user-app'), { recursive: true });
    writeFileSync(join(laptop, 'user-app', 'app.db'), randomBytes(8192), {
      mode: 0o600,
    });
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    const result = await h.run(desktop, 'device-desktop');
    expect(result.code).toBe(VAULT_EXIT_CODES.candidate_invalid);
    expect(result.stderr).toContain('could not be checked');
    expect(existsSync(desktop)).toBe(false);
    expect(siblings(h.root, desktop)).toEqual([]);
  });

  it('aborts without swapping when the relay lease is lost mid-restore', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    const desktop = join(h.root, 'desktop');
    h.relay.state.loseLeaseOnRenew = true;
    const result = await h.run(desktop, 'device-desktop');
    expect(result.code).toBe(VAULT_EXIT_CODES.lease_lost);
    expect(existsSync(desktop)).toBe(false);
    expect(siblings(h.root, desktop)).toEqual([]);
    expect(readVaultSyncRecord(h.stateRootOf(desktop))).toBeNull();
  });

  describe('threat: a hostile relay serves a snapshot the account no longer trusts', () => {
    it('refuses a snapshot from a revoked device before taking the lease', async () => {
      const h = await harness();
      const laptop = join(h.root, 'laptop');
      await h.boot(laptop, 'v1');
      await h.relay.publish(laptop, 'device-lost', h.keys);
      h.relay.state.trust = {
        minimumGeneration: 1n,
        revokedDeviceIds: ['device-lost'],
      };
      const desktop = join(h.root, 'desktop');
      const result = await h.run(desktop, 'device-desktop');
      expect(result.code).toBe(VAULT_EXIT_CODES.revoked_device);
      expect(result.stderr).toContain('has been revoked');
      expect(h.relay.state.calls).not.toContain('/v1/lease/acquire');
      expect(existsSync(desktop)).toBe(false);
      expect(readVaultSyncRecord(h.stateRootOf(desktop))).toBeNull();
    });

    it('refuses a higher-sequence snapshot under an old key generation, whoever the relay says made it', async () => {
      const h = await harness();
      const laptop = join(h.root, 'laptop');
      await h.boot(laptop, 'honest');
      // The honest line: generation 2, sequence 1.
      await h.relay.publish(laptop, 'device-laptop', h.keys, {
        generation: 2n,
      });
      await h.boot(join(h.root, 'forged'), 'forged by the revoked device');
      // The revoked device's old key (generation 1) makes sequence 2.
      await h.relay.publish(join(h.root, 'forged'), 'device-lost', h.keys);
      h.relay.state.trust = {
        minimumGeneration: 2n,
        revokedDeviceIds: ['device-lost'],
      };
      const desktop = join(h.root, 'desktop');
      // Named honestly it is a revoked device; relabelled as the laptop the
      // generation floor still refuses it.
      for (const claimed of ['device-lost', 'device-laptop']) {
        const entry = h.relay.state.snapshots.get(2);
        if (entry) entry.deviceId = claimed;
        const result = await h.run(desktop, 'device-desktop');
        expect(result.code).toBe(
          claimed === 'device-lost'
            ? VAULT_EXIT_CODES.revoked_device
            : VAULT_EXIT_CODES.generation_too_old,
        );
        expect(result.stderr).toMatch(/revoked|key generation 1/);
        expect(existsSync(desktop)).toBe(false);
        expect(siblings(h.root, desktop)).toEqual([]);
        expect(h.relay.state.holder).toBeNull();
      }
    });

    it('binds the restore to the offered sequence and producing device (never optional)', async () => {
      // A2 made both optional at snapshot open; the relay path must pass them.
      const h = await harness();
      const laptop = join(h.root, 'laptop');
      await h.boot(laptop, 'v1');
      await h.relay.publish(laptop, 'device-laptop', h.keys);
      await h.boot(join(h.root, 'newer'), 'v2');
      await h.relay.publish(join(h.root, 'newer'), 'device-laptop', h.keys);
      // Rollback: the relay offers sequence 2 but serves the older file.
      const older = h.relay.state.snapshots.get(1);
      const offered = h.relay.state.snapshots.get(2);
      if (!older || !offered) throw new Error('setup');
      offered.file = older.file;
      const desktop = join(h.root, 'desktop');
      const rolledBack = await h.run(desktop, 'device-desktop');
      expect(rolledBack.code).toBe(1);
      expect(rolledBack.stderr).toContain('sequence does not match');
      expect(existsSync(desktop)).toBe(false);
      expect(siblings(h.root, desktop)).toEqual([]);

      // Device substitution: a genuine snapshot, credited to another device.
      const honest = await harness();
      const source = join(honest.root, 'source');
      await honest.boot(source, 'v1');
      await honest.relay.publish(source, 'device-laptop', honest.keys);
      const entry = honest.relay.state.snapshots.get(1);
      if (!entry) throw new Error('setup');
      entry.deviceId = 'device-someone-else';
      const target = join(honest.root, 'desktop');
      const swapped = await honest.run(target, 'device-desktop');
      expect(swapped.code).toBe(1);
      expect(swapped.stderr).toContain('device does not match');
      expect(existsSync(target)).toBe(false);
    });

    it('refuses while a revocation still waits for its rotation, whoever the snapshot names', async () => {
      const h = await harness();
      const laptop = join(h.root, 'laptop');
      await h.boot(laptop, 'v1');
      await h.relay.publish(laptop, 'device-laptop', h.keys);
      // The revoked device still holds the current key, so it could have
      // sealed this under any device ID: only a rotation tells them apart.
      h.relay.state.trust = {
        minimumGeneration: 1n,
        revokedDeviceIds: ['device-lost'],
        rotationPending: true,
      };
      const desktop = join(h.root, 'desktop');
      const result = await h.run(desktop, 'device-desktop');
      expect(result.code).toBe(VAULT_EXIT_CODES.rotation_pending);
      expect(result.stderr).toContain('rotate the vault keys first');
      expect(h.relay.state.calls).not.toContain('/v1/lease/acquire');
      expect(existsSync(desktop)).toBe(false);
    });

    it('fails closed when the account state cannot be read', async () => {
      const h = await harness();
      const laptop = join(h.root, 'laptop');
      await h.boot(laptop, 'v1');
      await h.relay.publish(laptop, 'device-laptop', h.keys);
      h.relay.state.trust = null as never;
      const desktop = join(h.root, 'desktop');
      const result = await h.run(desktop, 'device-desktop');
      expect(result.code).toBe(VAULT_EXIT_CODES.account_state_unavailable);
      expect(result.stderr).toContain('could not be read');
      expect(existsSync(desktop)).toBe(false);
    });
  });

  describe('relay lease during a long restore', () => {
    function manualTimers() {
      const pending = new Set<{ callback: () => void }>();
      return {
        timers: {
          set(callback: () => void) {
            const entry = { callback };
            pending.add(entry);
            return entry;
          },
          clear(handle: unknown) {
            pending.delete(handle as { callback: () => void });
          },
        },
        async fire() {
          for (const entry of [...pending]) {
            pending.delete(entry);
            entry.callback();
          }
          await new Promise((resolve) => setImmediate(resolve));
        },
        get pending() {
          return pending.size;
        },
      };
    }
    const renewals = (calls: string[]) =>
      calls.filter((path) => path === '/v1/lease/renew').length;

    it('renews on a timer while the download runs, so a long download keeps the lease', async () => {
      const h = await harness();
      const laptop = join(h.root, 'laptop');
      await h.boot(laptop, 'v1');
      await h.relay.publish(laptop, 'device-laptop', h.keys);
      const clock = manualTimers();
      let during = -1;
      h.relay.state.downloadGate = async () => {
        // The download outlasts three renewal intervals.
        for (let tick = 0; tick < 3; tick += 1) await clock.fire();
        during = renewals(h.relay.state.calls);
      };
      const desktop = join(h.root, 'desktop');
      const result = await h.run(desktop, 'device-desktop', [], {
        timers: clock.timers,
      });
      expect(result.stderr).toBe('');
      expect(result.code).toBe(0);
      expect(during).toBe(3);
      expect(marker(desktop)).toBe('v1');
      // The timer is stopped with the restore.
      expect(clock.pending).toBe(0);
      expect(h.relay.state.holder).toBeNull();
    });

    it('aborts the download as soon as a renewal shows the lease is lost', async () => {
      const h = await harness();
      const laptop = join(h.root, 'laptop');
      await h.boot(laptop, 'v1');
      await h.relay.publish(laptop, 'device-laptop', h.keys);
      const clock = manualTimers();
      h.relay.state.downloadGate = async () => {
        h.relay.state.loseLeaseOnRenew = true;
        await clock.fire();
      };
      const desktop = join(h.root, 'desktop');
      const result = await h.run(desktop, 'device-desktop', [], {
        timers: clock.timers,
      });
      expect(result.code).toBe(VAULT_EXIT_CODES.lease_lost);
      expect(result.stderr).toContain('no longer holds the vault writer lease');
      expect(existsSync(desktop)).toBe(false);
      expect(siblings(h.root, desktop)).toEqual([]);
      expect(clock.pending).toBe(0);
    });
  });

  describe('sealing sequence after a restore', () => {
    it('moves the key provider past the relay head so the next backup is accepted', async () => {
      const h = await harness();
      const laptop = join(h.root, 'laptop');
      await h.boot(laptop, 'v1');
      await h.relay.publish(laptop, 'device-laptop', h.keys);
      await h.relay.publish(laptop, 'device-laptop', h.keys);
      const keys = h.keys;
      const desktop = join(h.root, 'desktop');
      const result = await h.run(desktop, 'device-desktop', [], { keys });
      expect(result.code).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({ sealingFloor: 2 });
      expect(keys.advanced).toEqual([2n]);
    });

    it('moves it past a head that is a hole (an upload that never committed)', async () => {
      const h = await harness();
      const laptop = join(h.root, 'laptop');
      await h.boot(laptop, 'v1');
      await h.relay.publish(laptop, 'device-laptop', h.keys);
      h.relay.state.headOverride = 4;
      const keys = h.keys;
      const result = await h.run(
        join(h.root, 'desktop'),
        'device-desktop',
        [],
        {
          keys,
        },
      );
      expect(result.code).toBe(0);
      expect(keys.advanced).toEqual([4n]);
    });

    it('does the same when already up to date, so a second restore repairs a stuck device', async () => {
      const h = await harness();
      const laptop = join(h.root, 'laptop');
      await h.boot(laptop, 'v1');
      await h.relay.publish(laptop, 'device-laptop', h.keys);
      const desktop = join(h.root, 'desktop');
      expect((await h.run(desktop, 'device-desktop')).code).toBe(0);
      const keys = h.keys;
      const again = await h.run(desktop, 'device-desktop', [], { keys });
      expect(JSON.parse(again.stdout)).toMatchObject({
        status: 'up-to-date',
        sealingFloor: 1,
      });
      // Once by the first restore, once more by the up-to-date one.
      expect(keys.advanced).toEqual([1n, 1n]);
    });

    it('refuses a head the relay reports far above its latest snapshot', async () => {
      const h = await harness();
      const laptop = join(h.root, 'laptop');
      await h.boot(laptop, 'v1');
      await h.relay.publish(laptop, 'device-laptop', h.keys);
      h.relay.state.headOverride = 9_000_000_000;
      const keys = h.keys;
      const desktop = join(h.root, 'desktop');
      const result = await h.run(desktop, 'device-desktop', [], { keys });
      expect(result.code).toBe(VAULT_EXIT_CODES.relay_inconsistent);
      expect(result.stderr).toContain('refuses a head that far ahead');
      expect(keys.advanced).toEqual([]);
      expect(existsSync(desktop)).toBe(false);
      expect(h.relay.state.holder).toBeNull();
    });
  });

  it('refuses when another device holds the relay lease', async () => {
    const h = await harness();
    const laptop = join(h.root, 'laptop');
    await h.boot(laptop, 'v1');
    await h.relay.publish(laptop, 'device-laptop', h.keys);
    h.relay.state.holder = 'device-laptop';
    const desktop = join(h.root, 'desktop');
    const result = await h.run(desktop, 'device-desktop');
    expect(result.code).toBe(VAULT_EXIT_CODES.lease_held);
    expect(result.stderr).toContain('Another device is writing');
    expect(existsSync(desktop)).toBe(false);
  });

  it('settles an interrupted swap with --recover before anything can write', async () => {
    const h = await harness();
    const desktop = join(h.root, 'desktop');
    await h.boot(desktop, 'original');
    const state = h.stateRootOf(desktop);
    const previous = join(
      h.root,
      `.desktop.previous-${randomBytes(8).toString('hex')}`,
    );
    const candidate = join(
      h.root,
      `.desktop.restore-${randomBytes(8).toString('hex')}`,
    );
    mkdirSync(candidate, { mode: 0o700 });
    writeFileSync(
      join(state, 'data-root-swap.json'),
      `${JSON.stringify({ schemaVersion: 1, phase: 'swapped', live: desktop, candidate, previous, keepPrevious: false })}\n`,
      { mode: 0o600 },
    );
    const { renameSync } = await import('node:fs');
    renameSync(desktop, previous);
    renameSync(candidate, desktop);

    const recovered = await h.run(desktop, 'device-desktop', ['--recover']);
    expect(recovered.code).toBe(0);
    expect(JSON.parse(recovered.stdout)).toMatchObject({
      status: 'recovered',
      recovery: 'rolled-back',
    });
    expect(marker(desktop)).toBe('original');
  });
});
