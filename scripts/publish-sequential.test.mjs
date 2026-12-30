import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  getPackagesToPublish,
  publishPackage,
  publishWithConcurrency,
} from './publish-sequential.js';

const silentLog = () => {};

test('publishPackage packs with pnpm in pkg.path and publishes the tarball via npm with validated registry flags', async () => {
  const calls = [];
  const pkg = {
    name: '@happyvertical/smrt-core',
    path: '/workspace/packages/core',
    private: false,
    version: '0.62.14',
  };

  const runExec = async (command, args, options) => {
    calls.push({ args, command, options });
    if (command === 'npm' && args[0] === 'view') {
      const notFound = new Error('npm ERR! code E404');
      notFound.stderr = 'npm ERR! 404 Not Found';
      throw notFound;
    }
    return { code: 0, stderr: '', stdout: '' };
  };

  const result = await publishPackage(pkg, {
    env: { NODE_AUTH_TOKEN: 'token-123', NPM_TOKEN: 'npm-456' },
    errorLog: silentLog,
    exec: runExec,
    log: silentLog,
    registry: 'https://registry.npmjs.org/',
  });

  assert.equal(result.success, true);
  assert.equal(result.skipped, false);
  assert.equal(calls.length, 3);

  const [viewCall, packCall, publishCall] = calls;
  assert.equal(viewCall.command, 'npm');
  assert.equal(viewCall.options.cwd, '/workspace/packages/core');
  assert.ok(viewCall.args.includes('@happyvertical/smrt-core@0.62.14'));

  assert.equal(packCall.command, 'pnpm');
  assert.equal(packCall.args[0], 'pack');
  assert.equal(packCall.args[1], '--pack-destination');
  assert.equal(packCall.options.cwd, '/workspace/packages/core');

  assert.equal(publishCall.command, 'npm');
  assert.equal(publishCall.args[0], 'publish');
  assert.match(
    publishCall.args[1],
    /happyvertical-smrt-core-0\.62\.14\.tgz$/,
  );
  assert.deepEqual(publishCall.args.slice(2), [
    '--registry',
    'https://registry.npmjs.org/',
    '--@happyvertical:registry=https://registry.npmjs.org/',
    '--access',
    'public',
  ]);
  assert.equal(publishCall.options.cwd, '/workspace/packages/core');
  assert.equal(publishCall.options.env.NODE_AUTH_TOKEN, 'token-123');
  assert.equal(publishCall.options.env.NPM_TOKEN, 'npm-456');
});

test('publishPackage targets the same validated custom registry for lookup and upload (overriding publishConfig.registry)', async () => {
  const calls = [];
  const pkg = {
    name: '@happyvertical/smrt-core',
    path: '/workspace/packages/core',
    private: false,
    version: '0.62.14',
  };

  const result = await publishPackage(pkg, {
    env: {
      NODE_AUTH_TOKEN: 'token-123',
      RELEASE_PRIMARY_REGISTRY: 'https://npm.happyvertical.com',
    },
    errorLog: silentLog,
    exec: async (command, args, options) => {
      calls.push({ args, command, options });
      if (command === 'npm' && args[0] === 'view') {
        const notFound = new Error('E404');
        throw notFound;
      }
      return { code: 0, stderr: '', stdout: '' };
    },
    log: silentLog,
  });

  assert.equal(result.success, true);
  assert.equal(calls.length, 3);
  const [viewCall, , publishCall] = calls;
  assert.deepEqual(viewCall.args, [
    'view',
    '@happyvertical/smrt-core@0.62.14',
    'version',
    '--registry',
    'https://npm.happyvertical.com/',
    '--@happyvertical:registry=https://npm.happyvertical.com/',
    '--prefer-online',
  ]);
  assert.equal(publishCall.command, 'npm');
  assert.equal(publishCall.args[0], 'publish');
  assert.deepEqual(publishCall.args.slice(2), [
    '--registry',
    'https://npm.happyvertical.com/',
    '--@happyvertical:registry=https://npm.happyvertical.com/',
    '--access',
    'public',
  ]);
});

test('publishPackage skips private packages from explicit flag or package.json manifest', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'publish-seq-private-'));
  const manifestPrivateDir = join(tempDir, 'smrt-mobile');
  mkdirSync(manifestPrivateDir, { recursive: true });
  writeFileSync(
    join(manifestPrivateDir, 'package.json'),
    JSON.stringify({
      name: '@happyvertical/smrt-mobile',
      private: true,
      version: '0.62.14',
    }),
  );

  try {
    const calls = [];
    const runExec = async (command, args, options) => {
      calls.push({ args, command, options });
      return { code: 0, stderr: '', stdout: '' };
    };

    const explicitResult = await publishPackage(
      {
        name: '@happyvertical/smrt-bundle-gate',
        path: '/workspace/packages/bundle-gate',
        private: true,
        version: '0.62.14',
      },
      { errorLog: silentLog, exec: runExec, log: silentLog },
    );

    const manifestResult = await publishPackage(
      {
        name: '@happyvertical/smrt-mobile',
        path: manifestPrivateDir,
        version: '0.62.14',
      },
      { errorLog: silentLog, exec: runExec, log: silentLog },
    );

    assert.equal(explicitResult.success, true);
    assert.equal(explicitResult.skipped, true);
    assert.equal(explicitResult.reason, 'private');

    assert.equal(manifestResult.success, true);
    assert.equal(manifestResult.skipped, true);
    assert.equal(manifestResult.reason, 'private');

    assert.deepEqual(calls, []);
  } finally {
    rmSync(tempDir, { force: true, recursive: true });
  }
});

test('publishPackage skips already-published versions detected via pre-publish registry check or publish conflict', async () => {
  const precheckCalls = [];
  const precheckResult = await publishPackage(
    {
      name: '@happyvertical/smrt-core',
      path: '/workspace/packages/core',
      private: false,
      version: '0.62.14',
    },
    {
      errorLog: silentLog,
      exec: async (command, args) => {
        precheckCalls.push({ args, command });
        return { code: 0, stderr: '', stdout: '0.62.14\n' };
      },
      log: silentLog,
      registry: 'https://registry.npmjs.org/',
    },
  );

  assert.equal(precheckResult.success, true);
  assert.equal(precheckResult.skipped, true);
  assert.equal(precheckResult.reason, 'already-published');
  assert.equal(
    precheckCalls.filter((call) => call.command === 'pnpm').length,
    0,
  );

  const conflictResult = await publishPackage(
    {
      name: '@happyvertical/smrt-config',
      path: '/workspace/packages/config',
      private: false,
      version: '0.62.14',
    },
    {
      errorLog: silentLog,
      exec: async (command, args) => {
        if (command === 'npm' && args[0] === 'view') {
          throw new Error('npm ERR! network EAI_AGAIN registry.npmjs.org');
        }
        if (command === 'pnpm' && args[0] === 'pack') {
          return { code: 0, stderr: '', stdout: '' };
        }
        const conflict = new Error('Command failed: npm publish');
        conflict.stderr =
          'npm error 403 You cannot publish over the previously published versions: 0.62.14.';
        throw conflict;
      },
      log: silentLog,
      registry: 'https://registry.npmjs.org/',
    },
  );

  assert.equal(conflictResult.success, true);
  assert.equal(conflictResult.skipped, true);
  assert.equal(conflictResult.reason, 'already-published');
});

test('publishPackage reports genuine publish failures and missing package paths cleanly', async () => {
  const missingPathResult = await publishPackage(
    {
      name: '@happyvertical/smrt-cli',
      private: false,
      version: '0.62.14',
    },
    {
      errorLog: silentLog,
      exec: async () => {
        throw new Error('should not execute without pkg.path');
      },
      log: silentLog,
    },
  );

  assert.equal(missingPathResult.success, false);
  assert.match(missingPathResult.error.message, /missing package directory path/);

  const errorMessages = [];
  const authFailureResult = await publishPackage(
    {
      name: '@happyvertical/smrt-cli',
      path: '/workspace/packages/cli',
      private: false,
      version: '0.62.14',
    },
    {
      errorLog: (msg) => errorMessages.push(msg),
      exec: async (command, args) => {
        if (command === 'npm' && args[0] === 'view') {
          const notFound = new Error('E404');
          throw notFound;
        }
        if (command === 'pnpm' && args[0] === 'pack') {
          return { code: 0, stderr: '', stdout: '' };
        }
        throw new Error('npm error code EAUTH authentication failed');
      },
      log: silentLog,
      registry: 'https://registry.npmjs.org/',
    },
  );

  assert.equal(authFailureResult.success, false);
  assert.equal(authFailureResult.skipped, false);
  assert.match(authFailureResult.error.message, /EAUTH/);
  assert.ok(
    errorMessages.some((line) =>
      line.includes('Failed to publish @happyvertical/smrt-cli@0.62.14'),
    ),
  );
});

test('getPackagesToPublish reads the temporary changeset --output status file and resolves workspace paths', async () => {
  const tempRepo = mkdtempSync(join(tmpdir(), 'publish-seq-status-'));
  const coreDir = join(tempRepo, 'packages/core');
  const mobileDir = join(tempRepo, 'packages/smrt-mobile');
  mkdirSync(coreDir, { recursive: true });
  mkdirSync(mobileDir, { recursive: true });
  writeFileSync(
    join(coreDir, 'package.json'),
    JSON.stringify({ name: '@happyvertical/smrt-core', version: '0.62.14' }),
  );
  writeFileSync(
    join(mobileDir, 'package.json'),
    JSON.stringify({
      name: '@happyvertical/smrt-mobile',
      private: true,
      version: '0.62.14',
    }),
  );

  try {
    const packages = await getPackagesToPublish({
      discover: async () => [{ path: coreDir }, { path: mobileDir }],
      exec: async (_command, args) => {
        const outputArg = args.find((arg) => arg.startsWith('--output='));
        assert.ok(outputArg, 'expected --output=<temp-file>');
        const statusFile = outputArg.slice('--output='.length);
        writeFileSync(
          statusFile,
          JSON.stringify({
            releases: [
              {
                name: '@happyvertical/smrt-core',
                newVersion: '0.62.14',
                type: 'patch',
              },
              {
                name: '@happyvertical/smrt-mobile',
                newVersion: '0.62.14',
                type: 'patch',
              },
            ],
          }),
        );
        // Simulate non-JSON human output on stdout from `changeset status --output=...`
        return {
          code: 0,
          stderr: '',
          stdout: '🦋 info Writing status output to file\n',
        };
      },
      log: silentLog,
      repoRoot: tempRepo,
    });

    assert.deepEqual(packages, [
      {
        name: '@happyvertical/smrt-core',
        path: coreDir,
        private: false,
        type: 'patch',
        version: '0.62.14',
      },
      {
        name: '@happyvertical/smrt-mobile',
        path: mobileDir,
        private: true,
        type: 'patch',
        version: '0.62.14',
      },
    ]);

    const publishDirs = [];
    const results = await publishWithConcurrency(packages, 1, {
      errorLog: silentLog,
      exec: async (command, args, options) => {
        if (command === 'npm' && args[0] === 'view') {
          throw new Error('E404');
        }
        if (command === 'pnpm' && args[0] === 'pack') {
          return { code: 0, stderr: '', stdout: '' };
        }
        publishDirs.push(options.cwd);
        return { code: 0, stderr: '', stdout: '' };
      },
      log: silentLog,
      registry: 'https://registry.npmjs.org/',
    });

    assert.equal(results.length, 2);
    assert.deepEqual(publishDirs, [coreDir]);
  } finally {
    rmSync(tempRepo, { force: true, recursive: true });
  }
});

test('getPackagesToPublish builds queue from workspace manifests after changeset version consumes changesets, and fails closed on unapplied changesets', async () => {
  const tempRepo = mkdtempSync(join(tmpdir(), 'publish-seq-post-version-'));
  const changesetDir = join(tempRepo, '.changeset');
  const coreDir = join(tempRepo, 'packages/core');
  const cliDir = join(tempRepo, 'packages/cli');
  mkdirSync(changesetDir, { recursive: true });
  mkdirSync(coreDir, { recursive: true });
  mkdirSync(cliDir, { recursive: true });
  writeFileSync(join(changesetDir, 'README.md'), '# Changesets\n');
  writeFileSync(
    join(tempRepo, 'package.json'),
    JSON.stringify({ name: '@happyvertical/smrt', private: true, version: '0.62.15' }),
  );
  writeFileSync(
    join(coreDir, 'package.json'),
    JSON.stringify({ name: '@happyvertical/smrt-core', version: '0.62.15' }),
  );
  writeFileSync(
    join(cliDir, 'package.json'),
    JSON.stringify({ name: '@happyvertical/smrt-cli', version: '0.62.15' }),
  );

  try {
    let statusCalled = false;
    const postVersionPackages = await getPackagesToPublish({
      discover: async () => [
        { path: tempRepo },
        { path: coreDir },
        { path: cliDir },
      ],
      exec: async () => {
        statusCalled = true;
        throw new Error(
          'Some packages have been changed but no changesets were found.',
        );
      },
      log: silentLog,
      repoRoot: tempRepo,
    });
    assert.equal(statusCalled, false);

    assert.deepEqual(postVersionPackages, [
      {
        name: '@happyvertical/smrt-core',
        path: coreDir,
        private: false,
        type: 'manifest',
        version: '0.62.15',
      },
      {
        name: '@happyvertical/smrt-cli',
        path: cliDir,
        private: false,
        type: 'manifest',
        version: '0.62.15',
      },
    ]);

    writeFileSync(
      join(changesetDir, 'pending-bump.md'),
      '---\n"@happyvertical/smrt-core": patch\n---\n\nPending change\n',
    );
    await assert.rejects(
      () =>
        getPackagesToPublish({
          discover: async () => [{ path: coreDir }],
          exec: async (_command, args) => {
            const statusFile = args
              .find((arg) => arg.startsWith('--output='))
              .slice('--output='.length);
            writeFileSync(
              statusFile,
              JSON.stringify({
                releases: [
                  {
                    name: '@happyvertical/smrt-core',
                    newVersion: '0.62.16',
                    type: 'patch',
                  },
                ],
              }),
            );
            return { code: 0, stderr: '', stdout: '' };
          },
          log: silentLog,
          repoRoot: tempRepo,
        }),
      /Unconsumed changesets detected.*manifest 0\.62\.15 !== planned 0\.62\.16/,
    );
  } finally {
    rmSync(tempRepo, { force: true, recursive: true });
  }
});
