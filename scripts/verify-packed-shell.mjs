#!/usr/bin/env node
// Run after the workspace build. A real Chromium origin exercises IndexedDB,
// navigation teardown and cross-document replay without a device or backend.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { build } from 'esbuild';
import { createPackedConsumer } from './packed-consumer.mjs';

const consumer = createPackedConsumer({
  root: resolve(import.meta.dirname, '..'),
  packageNames: ['@happyvertical/smrt-web'],
});
let browser;
try {
  const bundle = await build({
    stdin: {
      contents: `export { resolveShellCapabilities, createShellConnections,
        createShellOutbox } from '@happyvertical/smrt-web';`,
      resolveDir: consumer.directory,
    },
    platform: 'browser',
    globalName: 'shell',
    bundle: true,
    write: false,
  });
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await context.route('https://client.invalid/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  );
  // The server records a submission before its first reply gets lost.
  const received = new Map();
  const attempts = [];
  await page.exposeFunction('deliver', (command, tenant) => {
    const { idempotencyKey, payload, attachments } = command;
    attempts.push({ idempotencyKey, tenant });
    if (!received.has(idempotencyKey)) {
      received.set(idempotencyKey, { payload, attachments, tenant });
      throw new Error('Lost acknowledgement');
    }
    return { status: 'applied', idempotencyKey };
  });

  async function launch(target = page) {
    await target.goto('https://client.invalid/');
    await target.addScriptTag({ content: bundle.outputFiles[0].text });
    assert.deepEqual(errors, []);
    await target.evaluate(() => {
      const app = 'notes';
      const contract = '1';
      const connections = ['north', 'south'].map((tenant) => ({
        id: tenant,
        target: 'cloud',
        installation: 'service',
        principal: 'author',
        tenant,
      }));
      const sessions = shell.createShellConnections({
        app,
        capabilities: shell.resolveShellCapabilities(
          { preset: 'offline-capable' },
          {
            packagedUI: true,
            hostedUI: true,
            local: false,
            cloud: true,
            paired: false,
            offline: true,
          },
        ),
        connections,
        authorize: async ({ id }) => {
          const member = connections.find((entry) => entry.id === id);
          if (!member) return;
          return {
            target: member.target,
            scope: {
              app,
              contract,
              mode: 'hosted',
              server: member.installation,
              principal: member.principal,
              tenant: member.tenant,
              authorization: crypto.randomUUID(),
            },
          };
        },
        signOut: async () => {},
      });
      window.select = async (id, connected) => {
        if (!(await sessions.select(id))) throw new Error('Admission failed');
        const owner = sessions.owner;
        const scope = {
          ...sessions.state.connection,
          app,
          contract,
          destination: 'inbox',
        };
        window.setGrant = (value) => { connected = value; };
        const outbox = shell.createShellOutbox({
          scope,
          authorize: async (requested, action) =>
            owner === sessions.owner &&
            sessions.matches(requested) &&
            (connected || action === 'local')
              ? scope
              : undefined,
          transport: (command) => window.deliver(command, owner.scope.tenant),
        });
        owner.onDispose(() => outbox.dispose());
        window.queue = outbox;
        return outbox.snapshot();
      };
    });
  }

  await launch();
  const id = await page.evaluate(async () => {
    await window.select('north', false);
    const key = await window.queue.save({
      payload: { note: 'first' },
      attachments: ['file-1'],
    });
    await window.queue.publish(key);
    return key;
  });
  assert.deepEqual(await page.evaluate(() => window.select('south', true)), []);
  await launch();
  assert.deepEqual(await page.evaluate(() => window.select('south', true)), []);
  const pending = await page.evaluate(() => window.select('north', false));
  assert.equal(pending.length, 1);
  assert.equal(pending[0].itemId, id);
  assert.equal(pending[0].state, 'pending');
  assert.deepEqual(attempts, []);
  await page.evaluate(() => window.select('north', true));
  await expect
    .poll(() => page.evaluate(() => window.queue.snapshot()), {
      timeout: 15_000,
    })
    .toEqual([]);
  assert.ok(attempts.length >= 2);
  assert.ok(
    attempts.every(
      (row) => row.tenant === 'north' && row.idempotencyKey === id,
    ),
  );
  assert.deepEqual(
    [...received.values()],
    [{ tenant: 'north', payload: { note: 'first' }, attachments: ['file-1'] }],
  );
  // The first tab still holds an idle Web Lock. A publish in a second
  // tab must wake the authorized leader without another navigation.
  const follower = await context.newPage();
  follower.on('pageerror', (error) => errors.push(error.message));
  await launch(follower);
  await follower.evaluate(() => window.select('north', true));
  await expect.poll(() => follower.evaluate(async () => {
    const locks = await navigator.locks.query();
    return locks.pending.some(({ name }) => name.includes('smrt-shell-submissions:'));
  })).toBe(true);
  // A wake-up is not a grant. The follower's live account must not
  // override the leader's missing upload authorization.
  await page.evaluate(() => window.setGrant(false));
  const fromFollower = await follower.evaluate(async () => {
    const key = await window.queue.save({ payload: { note: 'second' } });
    await window.queue.publish(key);
    return key;
  });
  await expect.poll(() => page.evaluate(async () =>
    (await window.queue.summary()).requiresAuth,
  )).toBe(true);
  assert.equal(received.has(fromFollower), false);
  await page.evaluate(() => window.setGrant(true));
  await follower.evaluate(() => window.queue.resume());
  await expect.poll(() => received.has(fromFollower)).toBe(true);
  await expect.poll(() => follower.evaluate(() => window.queue.snapshot()), {
    timeout: 15_000,
  }).toEqual([]);
  assert.deepEqual(received.get(fromFollower), {
    tenant: 'north', payload: { note: 'second' }, attachments: [],
  });
  assert.equal(received.size, 2);
  assert.deepEqual(errors, []);
  console.log(
    'Packed browser shell passed tenant isolation, reload, lost-ack replay and follower publish.',
  );
} finally {
  await browser?.close();
  consumer.cleanup();
}
