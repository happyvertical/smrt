/** The key of a local assistant turn belongs to the workspace it started in. */
import { randomUUID } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  createSmrtSvelteKitRuntime,
  defaultWriterLease,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import { readAssistantTurnStream } from '@happyvertical/smrt-chat/assistant-turn';
import { resolveApplicationRuntime } from '@happyvertical/smrt-config';
import { snapshotObjectRegistryState } from '@happyvertical/smrt-core/testing';
import { createAgentCliService } from '@happyvertical/smrt-inference/server';
import { disableTenancy } from '@happyvertical/smrt-tenancy';
import {
  DEFAULT_ROLE_SLUGS,
  MembershipCollection,
  RoleCollection,
  SessionService,
  TenantCollection,
} from '@happyvertical/smrt-users';
import type { RequestEvent } from '@sveltejs/kit';
import { afterEach, expect, it } from 'vitest';
import { testHomeEnvironment } from '../../vitest/src/test-home.js';
import { createCookbookHost } from '../host/server.js';

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

it('binds the key of a turn to the workspace of its session', async () => {
  cleanups.push(snapshotObjectRegistryState(), disableTenancy);
  const root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-turn-')));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const sourceRoot = join(root, 'source');
  const bin = join(root, 'bin');
  await mkdir(sourceRoot);
  await mkdir(bin);
  await writeFile(
    join(sourceRoot, 'package.json'),
    JSON.stringify({ name: '@fixture/turn-app' }),
  );
  const stub = await readFile(
    new URL(
      '../../inference/src/agent-cli/test-fixtures/stub-cli.mjs',
      import.meta.url,
    ),
    'utf8',
  );
  await writeFile(
    join(bin, 'claude'),
    stub.replace(
      '#!/usr/bin/env node',
      `#!${process.execPath}\nif (process.argv.includes('--version')) { console.log('1.2.3'); process.exit(0); }\nif (process.argv.slice(2).join(' ') === 'auth status') { console.log('{"loggedIn":true}'); process.exit(0); }`,
    ),
    { mode: 0o700 },
  );
  const runtime = createSmrtSvelteKitRuntime({
    appId: `turn-${randomUUID()}`,
    sourceRoot,
    dataDirectory: join(root, 'data'),
    runtime: resolveApplicationRuntime({ profile: 'local' }),
    env: Object.fromEntries([
      ...Object.entries(testHomeEnvironment()),
      ['NODE_ENV', 'development'],
      ['HOST', '127.0.0.1'],
    ]),
    acquireWriterLease: (context) => {
      const lease = defaultWriterLease(context);
      cleanups.push(() => lease.release());
      return lease;
    },
    session: { cookieName: 'sid', cookieSecure: false },
  });
  const stateRoot = runtime.applicationStateRoot();
  cleanups.push(() => rm(stateRoot, { recursive: true, force: true }));
  const errors: string[] = [];
  const host = createCookbookHost({
    runtime,
    root: sourceRoot,
    packageName: '@fixture/turn-app',
    cli: createAgentCliService({
      env: Object.fromEntries([
        ...Object.entries(testHomeEnvironment()),
        ['HOME', root],
        ['PATH', `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`],
      ]),
      platform: process.platform,
      home: root,
      loginShell: false,
      systemDirs: [],
    }),
    app: {
      cookbook: {
        $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
        version: 1,
        recipes: [],
        features: [],
        policies: [],
      },
      catalog: { cookbooks: [], models: [], recipes: [] },
    },
    assistant: { onError: (error) => errors.push(String(error)) },
  });
  cleanups.push(async () => {
    await host.shutdown();
    host.dispose();
    await (await runtime.localRuntime()).db.close?.();
  });
  await host.init();
  const local = await runtime.localRuntime();
  const { db } = local;
  const owner = await local.claimOwner({
    token: (await local.rotateBootstrapInvitation()).token,
    name: 'Owner',
    email: 'owner@turn.test',
  });
  const tenant = await (await TenantCollection.create({ db })).create({
    name: 'Second workspace',
    slug: 'second-workspace',
  });
  await tenant.save();
  const role = await (await RoleCollection.create({ db })).findSystemRoleBySlug(
    DEFAULT_ROLE_SLUGS.OWNER,
  );
  await (
    await (
      await MembershipCollection.create({ db })
    ).create({
      userId: owner.userId,
      tenantId: tenant.id as string,
      roleId: role?.id as string,
    })
  ).save();
  const signedIn = await local.signInOwner?.({});
  const switched = await (await SessionService.create({ db })).switchTenant(
    signedIn?.sessionId as string,
    tenant.id as string,
  );

  const send = (
    session: string,
    path: string,
    handler: (event: RequestEvent) => Promise<Response>,
    body: unknown,
  ) => {
    const url = new URL(path, 'http://127.0.0.1:4997');
    return host.handle({
      event: {
        url,
        request: new Request(url, {
          method: 'POST',
          headers: {
            origin: url.origin,
            host: url.host,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
        }),
        locals: {},
        params: { path: url.pathname.replace('/api/assistant/', '') },
        cookies: {
          get: () => session,
          getAll: () => [],
          set: () => {},
          delete: () => {},
        },
        getClientAddress: () => '127.0.0.1',
      } as unknown as RequestEvent,
      resolve: handler,
    });
  };
  for (const [session, tenantId] of [
    [switched.token as string, tenant.id as string],
    [owner.sessionToken, owner.tenantId],
  ]) {
    const selected = await send(
      session,
      '/api/connect-ai',
      host.connectAi.POST,
      { action: 'select', engine: 'claude-code' },
    );
    expect(selected.status, await selected.clone().text()).toBe(200);
    const created = await send(
      session,
      '/api/assistant/threads',
      host.assistant.handle,
      { title: 'Turn' },
    );
    const { thread } = await created.json();
    const events: Array<{ type: string }> = [];
    await readAssistantTurnStream(
      await send(
        session,
        `/api/assistant/threads/${thread.id}/messages`,
        host.assistant.handle,
        { content: 'say hello', clientRequestId: randomUUID() },
      ),
      (event) => {
        events.push(event);
      },
    );
    const issued = (
      await db.query(
        `SELECT user_id AS userId, tenant_id AS tenantId FROM _smrt_local_mcp_tokens
         WHERE label = 'Assistant turn' ORDER BY rowid DESC LIMIT 1`,
      )
    ).rows;
    expect(issued).toEqual([{ userId: owner.userId, tenantId }]);
    expect(
      events.map((event) => event.type),
      JSON.stringify({ events, errors }),
    ).toContain('done');
  }
});
