import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import {
  resolveApplicationId,
  resolveApplicationStateRoot,
} from '@happyvertical/smrt-app-runtime';
import { expect, it } from 'vitest';
import {
  POSTGRES_WRAPPER_VARIABLES,
  packageRoot,
  summarizeFailureOutput,
} from '../e2e/support/referenceApp.js';

const workspace = resolve(packageRoot, '../..');
const cli = join(workspace, 'packages/cli/bin/smrt.js');

const exercise = String.raw`
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { Server } from './.svelte-kit/output/server/index.js';
import { manifest } from './.svelte-kit/output/server/manifest-full.js';
import { resolveApplicationId, resolveLocalRuntimePaths } from '@happyvertical/smrt-app-runtime';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import {
  MembershipCollection, MembershipStatus, RoleCollection, SessionCollection,
  TenantCollection, TenantStatus, UserCollection, UserStatus,
} from '@happyvertical/smrt-users';
import { getDatabase } from '@happyvertical/sql';

const origin = 'http://127.0.0.1:4999';
const server = new Server(manifest);
await server.init({ env: process.env });
async function request(path, options = {}) {
  const response = await server.respond(new Request(origin + path, options), {
    getClientAddress: () => '127.0.0.1',
  });
  if (response.status === 308) {
    const target = new URL(response.headers.get('location'), origin + path);
    assert.equal(target.origin, origin);
    return request(target.pathname + target.search, options);
  }
  return response;
}
const resource = '/api/profiles';
const record = { name: 'Scaffold record', email: 'scaffold-record@example.test' };
const write = {
  method: 'POST',
  headers: { origin, 'content-type': 'application/json' },
  body: JSON.stringify(record),
};
assert.equal((await request('/api/_runtime/health')).status, 200);
assert.equal((await request(resource, write)).status, 401);
assert.equal((await request('/api/cookbook/prebuilt')).status, 404);
assert.match(await (await request('/')).text(), /Recipe source proof/);

const [mode, handoff, savedSession] = process.argv.slice(2);
if (mode === 'create') {
  const { url } = JSON.parse(readFileSync(handoff, 'utf8'));
  const token = new URL(url).searchParams.get('token');
  const claimed = await request('/setup', {
    method: 'POST',
    headers: { origin, accept: 'text/html' },
    body: new URLSearchParams({ token, name: 'Owner', email: 'owner@example.test' }),
  });
  const cookie = claimed.headers.getSetCookie().map((item) => item.split(';')[0]).join('; ');
  assert.ok(cookie, 'owner setup must issue a real session (HTTP ' + claimed.status + ')');
  const headers = { ...write.headers, cookie };
  const type = await request('/api/profiletypes', {
    method: 'POST', headers,
    body: JSON.stringify({ name: 'Proof contact' }),
  });
  assert.equal(type.status, 201, await type.clone().text());
  const { id: typeId } = await type.json();
  assert.ok(typeId, 'the provider returned the saved type ID');
  const created = await request(resource, {
    method: 'POST', headers,
    body: JSON.stringify({ ...record, typeId }),
  });
  assert.equal(created.status, 201, await created.clone().text());
  writeFileSync(savedSession, cookie, { mode: 0o600 });
} else {
  const cookie = readFileSync(savedSession, 'utf8');
  const reopened = await request(resource, { headers: { cookie } });
  assert.equal(reopened.status, 200);
  assert.match(await reopened.text(), /scaffold-record@example.test/);

  const sourceRoot = process.cwd();
  const paths = resolveLocalRuntimePaths({
    appId: resolveApplicationId({ sourceRoot }),
    sourceRoot,
    dataDirectory: process.env.SMRT_DATA_DIR,
  });
  const db = await getDatabase({
    type: 'sqlite', url: paths.database, cache: false,
    secureFile: { driver: 'node:sqlite', custody: 'trusted-parent', root: paths.root },
  });
  let otherToken;
  try {
    otherToken = await withSystemContext(async () => {
      const tenant = await (await TenantCollection.create({ db })).create({
        name: 'Unrelated Workspace', slug: 'unrelated', status: TenantStatus.ACTIVE,
      });
      const user = await (await UserCollection.create({ db })).create({
        email: 'unrelated-admin@example.test', status: UserStatus.ACTIVE,
      });
      const role = await (await RoleCollection.create({ db })).findSystemRoleBySlug('admin');
      assert.ok(role);
      await (await MembershipCollection.create({ db })).create({
        tenantId: tenant.id, userId: user.id, roleId: role.id, status: MembershipStatus.ACTIVE,
      });
      const session = await (await SessionCollection.create({ db })).createSession({
        tenantId: tenant.id, userId: user.id, authMethod: 'password',
      });
      return session.token;
    });
  } finally {
    await db.close();
  }
  const cookieName = cookie.split('=')[0];
  const foreign = await request(resource, {
    headers: { cookie: cookieName + '=' + otherToken },
  });
  assert.equal(foreign.status, 200);
  assert.doesNotMatch(await foreign.text(), /scaffold-record@example.test/);
}
`;

it('builds, authorizes a provider write, and reopens saved data without the blueprint', () => {
  const root = mkdtempSync(
    join(realpathSync(tmpdir()), 'smrt-cookbook-source-'),
  );
  const app = join(root, 'app');
  const home = join(root, 'home');
  const data = join(root, 'data');
  const blueprint = join(root, 'recipe.json');
  try {
    mkdirSync(home, { mode: 0o700 });
    writeFileSync(
      blueprint,
      JSON.stringify({
        $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
        version: 1,
        name: 'Recipe source proof',
        recipes: ['profiles.identity'],
        features: [],
        policies: [],
      }),
    );
    const env = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) =>
            !name.startsWith('PG') &&
            !POSTGRES_WRAPPER_VARIABLES.has(name) &&
            !['SMRT_ROOT', 'npm_execpath', 'npm_config_workspace'].includes(
              name,
            ),
        ),
      ),
      HOME: home,
      USERPROFILE: home,
      XDG_STATE_HOME: join(home, 'state'),
      SMRT_DATA_DIR: data,
      SMRT_RUNTIME_PROFILE: 'local',
      HOST: '127.0.0.1',
      PORT: '4999',
      PATH: `${join(app, 'node_modules/.bin')}${delimiter}${process.env.PATH ?? ''}`,
    };
    function node(args: string[], cwd: string = app): void {
      const result = spawnSync(process.execPath, args, {
        cwd,
        env,
        encoding: 'utf8',
        timeout: 300_000,
        maxBuffer: 12 * 1024 * 1024,
      });
      if (result.status !== 0) {
        throw new Error(
          `Application step failed (${result.status ?? result.signal ?? 'spawn error'}).\n` +
            summarizeFailureOutput(
              `${result.stdout ?? ''}\n${result.stderr ?? ''}`,
              root,
            ),
        );
      }
    }
    node(
      [
        cli,
        'cookbook',
        'apply',
        blueprint,
        app,
        '--no-install',
        '--no-registry',
        '--manifests',
        join(workspace, 'packages'),
      ],
      workspace,
    );
    rmSync(blueprint);
    expect(readFileSync(join(app, '.npmrc'), 'utf8')).toBe(
      '@happyvertical:registry=https://npm.happyvertical.com/\n',
    );
    expect(existsSync(join(app, 'smrt.cookbook.json'))).toBe(false);
    expect(existsSync(join(app, 'smrt.application.json'))).toBe(false);
    const config = readFileSync(join(app, 'smrt.config.ts'), 'utf8');
    expect(config).toContain('@happyvertical/smrt-profiles:Profile');
    expect(config).not.toContain('@happyvertical/smrt-reports:RuntimeReport');
    expect(readFileSync(join(app, 'src/lib/application.ts'), 'utf8')).toContain(
      'Recipe source proof',
    );

    // The same dependency isolation used by the M5 copied-project test. Each
    // link belongs to this app, including Vite's own writable cache directory.
    const modules = join(packageRoot, 'node_modules');
    const destination = join(app, 'node_modules');
    mkdirSync(destination);
    for (const name of readdirSync(modules)) {
      if (name.startsWith('.') && name !== '.bin') continue;
      const source = join(modules, name);
      const target = join(destination, name);
      if (name.startsWith('@') || name === '.bin') {
        mkdirSync(target);
        for (const entry of readdirSync(source))
          symlinkSync(join(source, entry), join(target, entry));
      } else {
        symlinkSync(source, target);
      }
    }
    symlinkSync(
      packageRoot,
      join(destination, '@happyvertical/smrt-template-sveltekit'),
    );

    node([cli, 'app', 'setup']);
    const appId = resolveApplicationId({ sourceRoot: app });
    const state = resolveApplicationStateRoot({
      sourceRoot: app,
      appId,
      dataDirectory: data,
      homeDirectory: home,
      environment: env,
    });
    const handoff = join(state, 'onboarding.json');
    const session = join(root, 'owner-session');
    writeFileSync(join(app, 'exercise.mjs'), exercise);
    node(['exercise.mjs', 'create', handoff, session]);
    node(['exercise.mjs', 'read', handoff, session]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
