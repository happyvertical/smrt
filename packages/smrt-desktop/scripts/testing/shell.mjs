import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { initializeLocalApplicationRuntime } from '@happyvertical/smrt-app-runtime';
import {
  createShellConnections,
  resolveShellCapabilities,
} from '@happyvertical/smrt-web';

const appId = 'desktop-fixture';
const sourceRoot = join(process.cwd(), 'app');
await mkdir(sourceRoot);
const options = {
  appId,
  sourceRoot,
  dataDirectory: join(process.cwd(), 'data'),
  createSchema: true,
};
const first = await initializeLocalApplicationRuntime(options);
let owner;
try {
  owner = await first.runtime.signInOwner({ name: 'Local owner' });
  assert.equal(owner.outcome, 'claimed');
} finally {
  await first.runtime.db.close();
}

const { runtime } = await initializeLocalApplicationRuntime(options);
try {
  for (const peer of ['linux', 'windows', 'macos']) {
    const name = `@happyvertical/smrt-${peer}`;
    const { capabilities, supportedTargets } = await import(name);
    const { readDesktopConnection } = await import(`${name}/host`);
    let token = owner.sessionToken;
    const read = () =>
      readDesktopConnection({
        runtime,
        appId,
        sourceRoot,
        sessionToken: token,
        contract: 'v1',
      });
    const grant = await read();
    assert.equal(grant.connection.principal, owner.userId);
    assert.equal(grant.connection.tenant, owner.tenantId);
    assert.ok(!JSON.stringify(grant).includes(token));
    assert.ok(!JSON.stringify(grant).includes(process.cwd()));
    for (const target of supportedTargets) {
      const { shell, cloudWindowShell } = capabilities(target);
      const local = resolveShellCapabilities({ preset: 'standalone' }, shell);
      assert.equal(local.cloud, false);
      assert.equal(
        resolveShellCapabilities(
          { preset: 'local-and-cloud', hostedUI: false },
          shell,
        ).cloud,
        true,
      );
      assert.throws(() =>
        resolveShellCapabilities({ preset: 'hosted' }, shell),
      );
      assert.throws(() =>
        resolveShellCapabilities(
          { preset: 'standalone', offline: true },
          shell,
        ),
      );
      if (target === 'aarch64-apple-darwin') {
        assert.equal(
          resolveShellCapabilities({ preset: 'hosted' }, cloudWindowShell)
            .local,
          false,
        );
        assert.throws(() =>
          resolveShellCapabilities({ preset: 'standalone' }, cloudWindowShell),
        );
      } else assert.equal(cloudWindowShell, null);

      const sessions = createShellConnections({
        app: appId,
        capabilities: local,
        connections: [grant.connection],
        async authorize() {
          const fresh = await read();
          if (!fresh) return;
          return {
            target: 'local',
            scope: fresh.scope,
            expiresAt: fresh.expiresAt,
            service: {
              async load({ scope }) {
                const ctx = await runtime.restoreSession(token);
                if (
                  !ctx ||
                  ctx.user.id !== scope.actor ||
                  ctx.tenantId !== scope.tenant
                )
                  return { kind: 'denied' };
                return { kind: 'data', value: ctx.tenantId };
              },
            },
          };
        },
        async signOut() {
          token = '';
        },
      });
      try {
        assert.equal(await sessions.restore(), true);
        const view = sessions.owner.open(
          {
            name: 'fixture.current',
            version: '1',
            dependencies: ['tenant'],
            policy: 'protected',
            parseParams: String,
            parseResult: String,
            load: async () => assert.fail('local read fell through to cloud'),
          },
          'current',
        );
        await view.refresh();
        assert.equal(view.state.value, owner.tenantId);
        sessions.suspend();
        assert.equal(view.state.value, undefined);
        assert.equal(await sessions.resume(), true);
        await sessions.signOut();
        assert.equal(await sessions.restore(), false);
        assert.equal(sessions.owner, undefined);
      } finally {
        token = owner.sessionToken;
        await sessions.dispose();
      }
      console.log(
        `${target} local owner, read, resume, sign-out, surface isolation passed`,
      );
    }
  }
} finally {
  await runtime.db.close();
}
