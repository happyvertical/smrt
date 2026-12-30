#!/usr/bin/env node
/**
 * Sequential Package Publisher with Concurrency Control
 *
 * This script publishes packages sequentially (or with limited concurrency)
 * to avoid V8 bytecode cache race conditions that occur when many npm publish
 * processes run in parallel.
 *
 * Root Cause:
 * - Changesets publishes all packages in parallel using Promise.all()
 * - Multiple concurrent npm publish processes create race conditions in
 *   Node.js V8 bytecode cache
 * - Results in "Fatal error: unreachable code" crashes during deserialization
 *
 * Solution:
 * - Publishes each non-private workspace package from its own package
 *   directory (`cwd: pkg.path`) with controlled concurrency (default: 1)
 * - Skips private packages and already-published `name@version` targets
 *
 * Related Issues:
 * - https://github.com/nodejs/node/issues/51555
 * - https://github.com/happyvertical/smrt/actions/runs/19048362868
 */

import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { primaryRegistry, registryArgs } from './release-registry.mjs';
import { discoverWorkspaces } from './workspaces.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = resolve(__dirname, '..');

function readEnv(name, env = process.env) {
  return env[name];
}

// Configuration
function resolveConcurrency(env = process.env) {
  const raw = readEnv('PUBLISH_CONCURRENCY', env);
  return raw ? Number.parseInt(raw, 10) : 1;
}

/**
 * Execute a command and return captured stdout/stderr and exit code.
 */
export function exec(command, args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const isChangeset = command === 'changeset';
    const finalCommand = isChangeset ? 'pnpm' : command;
    const finalArgs = isChangeset ? ['exec', 'changeset', ...args] : args;

    const child = spawn(finalCommand, finalArgs, {
      cwd: options.cwd || rootDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...options.env },
    });

    let stdout = '';
    let stderr = '';

    child.stdout?.on('data', (data) => {
      const chunk = data.toString();
      stdout += chunk;
      if (!options.silent) {
        process.stdout.write(chunk);
      }
    });

    child.stderr?.on('data', (data) => {
      const chunk = data.toString();
      stderr += chunk;
      if (!options.silent) {
        process.stderr.write(chunk);
      }
    });

    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolvePromise({ stdout, stderr, code });
      } else {
        const detail = (stderr || stdout).trim();
        const message = detail
          ? `Command failed (${code ?? 'signal'}): ${command} ${args.join(' ')}\n${detail}`
          : `Command failed (${code ?? 'signal'}): ${command} ${args.join(' ')}`;
        const error = new Error(message);
        error.code = code;
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
      }
    });
  });
}

function isNotFoundError(message) {
  return /E404|404 Not Found|is not in this registry/i.test(message);
}

/**
 * Match npm/pnpm publish conflict output for an already-published version.
 */
export function isAlreadyPublishedConflict(message) {
  return /cannot publish over the previously published version|EPUBLISHCONFLICT/i.test(
    message,
  );
}

/**
 * Determine whether a package is private from explicit metadata or package.json.
 */
export function isPackagePrivate(pkg) {
  if (typeof pkg?.private === 'boolean') {
    return pkg.private;
  }
  if (pkg?.path) {
    const manifestPath = join(pkg.path, 'package.json');
    if (existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      return manifest.private === true;
    }
  }
  return false;
}

/**
 * Check whether `pkg.name@pkg.version` already exists on the target registry.
 */
export async function isAlreadyPublished(
  pkg,
  {
    cwd = pkg?.path || rootDir,
    env = process.env,
    exec: runExec = exec,
    log = console.log,
    registry = primaryRegistry(env),
  } = {},
) {
  try {
    const { stdout } = await runExec(
      'npm',
      [
        'view',
        `${pkg.name}@${pkg.version}`,
        'version',
        ...registryArgs(registry),
        '--prefer-online',
      ],
      {
        cwd,
        env,
        silent: true,
      },
    );
    return stdout.trim().length > 0;
  } catch (error) {
    const output = [error?.message, error?.stderr, error?.stdout]
      .filter(Boolean)
      .join('\n');
    if (isNotFoundError(output)) {
      return false;
    }
    log(
      `⚠️  Pre-publish registry check for ${pkg.name}@${pkg.version} failed (${error instanceof Error ? error.message : String(error)}); attempting publish anyway.`,
    );
    return false;
  }
}

/**
 * Get packages that need to be published, enriched with workspace paths and
 * `private` flags.
 *
 * Supports both release lifecycles:
 * 1. Post-`changeset version` (`pnpm run version && pnpm run build && pnpm run release`):
 *    `.changeset/*.md` files have already been consumed so `changeset status`
 *    reports zero pending releases; the publish queue is built directly from
 *    workspace `package.json` manifests (and `publishPackage` skips private
 *    packages and versions already present on the target registry).
 * 2. Pre-version check: if unconsumed changesets exist whose planned
 *    `newVersion` differs from a workspace manifest's current `version`, fail
 *    closed rather than publishing stale manifest versions via `pnpm publish`.
 */
export async function getPackagesToPublish({
  discover = discoverWorkspaces,
  exec: runExec = exec,
  log = console.log,
  repoRoot = rootDir,
} = {}) {
  log('🔍 Checking which packages need publishing...\n');

  const resolvedRoot = resolve(repoRoot);
  const workspaces = await discover(repoRoot);
  const workspaceByName = new Map();
  const manifestPackages = [];

  for (const workspace of workspaces) {
    if (!workspace?.path || resolve(workspace.path) === resolvedRoot) {
      continue;
    }
    const manifestPath = join(workspace.path, 'package.json');
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (manifest.name && manifest.version) {
      const entry = {
        name: manifest.name,
        path: workspace.path,
        private: manifest.private === true,
        type: 'manifest',
        version: manifest.version,
      };
      workspaceByName.set(manifest.name, entry);
      manifestPackages.push(entry);
    }
  }

  const changesetDir = join(resolvedRoot, '.changeset');
  const hasChangesetDir = existsSync(changesetDir);
  const pendingChangesetFiles = hasChangesetDir
    ? readdirSync(changesetDir).filter(
        (name) => name.endsWith('.md') && name.toLowerCase() !== 'readme.md',
      )
    : [];

  // Run `changeset status` only when unconsumed `.changeset/*.md` files exist
  // (or when a test fixture without `.changeset/` supplies a custom `exec` to
  // exercise status parsing). On a versioned release branch where `changeset
  // version` already consumed `.changeset/*.md`, Changesets 3 exits 1 with
  // "Some packages have been changed but no changesets were found" — treat that
  // post-version state as zero pending changesets and evaluate workspace
  // manifests directly.
  let status = null;
  if (pendingChangesetFiles.length > 0 || !hasChangesetDir) {
    const tempDir = mkdtempSync(join(tmpdir(), 'smrt-changeset-status-'));
    const statusFile = join(tempDir, 'status.json');
    try {
      const { stdout } = await runExec(
        'changeset',
        ['status', `--output=${statusFile}`],
        {
          cwd: repoRoot,
          silent: true,
        },
      );

      const rawStatus = existsSync(statusFile)
        ? readFileSync(statusFile, 'utf8')
        : stdout;
      status = JSON.parse(rawStatus);
    } catch (error) {
      const output = [error?.message, error?.stderr, error?.stdout]
        .filter(Boolean)
        .join('\n');
      if (
        pendingChangesetFiles.length === 0 &&
        /no changesets were found/i.test(output)
      ) {
        status = { releases: [] };
      } else {
        log(
          `⚠️  Could not read changesets status (${error instanceof Error ? error.message : String(error)})\n`,
        );
        return null;
      }
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  } else {
    status = { releases: [] };
  }

  const releases = Array.isArray(status?.releases) ? status.releases : [];
  if (releases.length > 0) {
    const unversioned = [];
    for (const release of releases) {
      const workspace = workspaceByName.get(release.name);
      if (!workspace || workspace.private) continue;
      if (workspace.version !== release.newVersion) {
        unversioned.push(
          `${release.name} (manifest ${workspace.version} !== planned ${release.newVersion})`,
        );
      }
    }
    if (unversioned.length > 0) {
      throw new Error(
        `Unconsumed changesets detected whose planned versions have not been applied to package.json: ${unversioned.join(', ')}. Run "pnpm run version" and "pnpm run build" before publishing.`,
      );
    }

    const packages = releases.map((release) => {
      const workspace = workspaceByName.get(release.name);
      return {
        name: release.name,
        path: workspace?.path,
        private: workspace?.private ?? false,
        type: release.type,
        version: workspace?.version ?? release.newVersion,
      };
    });

    log(
      `📦 Found ${packages.length} changeset release package(s) to evaluate:\n`,
    );
    for (const pkg of packages) {
      const suffix = pkg.private ? ' [private]' : '';
      log(`   - ${pkg.name}@${pkg.version} (${pkg.type})${suffix}`);
    }
    log('');

    return packages;
  }

  if (manifestPackages.length === 0) {
    log('✅ No workspace packages found to publish\n');
    return [];
  }

  log(
    `📦 No pending changesets; evaluating ${manifestPackages.length} workspace manifest(s) against target registry:\n`,
  );
  for (const pkg of manifestPackages) {
    const suffix = pkg.private ? ' [private]' : '';
    log(`   - ${pkg.name}@${pkg.version}${suffix}`);
  }
  log('');

  return manifestPackages;
}

/**
 * Publish a single package from its own workspace directory (`cwd: pkg.path`).
 */
export async function publishPackage(
  pkg,
  {
    env = process.env,
    errorLog = console.error,
    exec: runExec = exec,
    log = console.log,
    registry = primaryRegistry(env),
  } = {},
) {
  if (isPackagePrivate(pkg)) {
    log(`⏭️  Skipping private package ${pkg.name}@${pkg.version}\n`);
    return {
      package: pkg,
      reason: 'private',
      skipped: true,
      success: true,
    };
  }

  if (!pkg?.path) {
    const error = new Error(
      `Cannot publish ${pkg?.name ?? '<unknown>'}: missing package directory path`,
    );
    errorLog(`❌ Failed to publish ${pkg?.name ?? '<unknown>'}`);
    errorLog(`   Error: ${error.message}\n`);
    return { error, package: pkg, skipped: false, success: false };
  }

  const manifestPath = join(pkg.path, 'package.json');
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (manifest.version && pkg.version && manifest.version !== pkg.version) {
      const error = new Error(
        `Manifest version mismatch for ${pkg.name}: package.json has ${manifest.version}, expected ${pkg.version}`,
      );
      errorLog(`❌ Failed to publish ${pkg.name}@${pkg.version}`);
      errorLog(`   Error: ${error.message}\n`);
      return { error, package: pkg, skipped: false, success: false };
    }
  }

  const targetRegistryArgs = registryArgs(registry);

  if (
    await isAlreadyPublished(pkg, {
      cwd: pkg.path,
      env,
      exec: runExec,
      log,
      registry,
    })
  ) {
    log(`↪ ${pkg.name}@${pkg.version} is already published; skipping\n`);
    return {
      package: pkg,
      reason: 'already-published',
      skipped: true,
      success: true,
    };
  }

  log(`📤 Publishing ${pkg.name}@${pkg.version}...`);

  // Pack via `pnpm pack` (rewriting `workspace:*` and `catalog:` specifiers)
  // and publish the packed tarball via `npm publish ...registryArgs(registry)`.
  // In pnpm 11, `package.json#publishConfig.registry` overrides CLI `--registry`,
  // whereas `npm publish <tarball> --registry <url> --@happyvertical:registry=<url>`
  // honors the validated target registry (matching publish-validated-artifacts.mjs).
  const packDir = mkdtempSync(join(tmpdir(), 'smrt-seq-pack-'));
  try {
    await runExec('pnpm', ['pack', '--pack-destination', packDir], {
      cwd: pkg.path,
      env,
      silent: true,
    });

    const packedFiles = existsSync(packDir)
      ? readdirSync(packDir).filter((entry) => entry.endsWith('.tgz'))
      : [];
    const fallbackTarballName = `${pkg.name.replace(/^@/, '').replace(/\//g, '-')}-${pkg.version}.tgz`;
    const tarballPath = join(
      packDir,
      packedFiles.length === 1 ? packedFiles[0] : fallbackTarballName,
    );

    await runExec(
      'npm',
      ['publish', tarballPath, ...targetRegistryArgs, '--access', 'public'],
      {
        cwd: pkg.path,
        env: {
          ...env,
          // biome-ignore lint/style/useNamingConvention: Environment variable names
          NODE_AUTH_TOKEN: env.NODE_AUTH_TOKEN,
          // biome-ignore lint/style/useNamingConvention: Environment variable names
          NPM_TOKEN: env.NPM_TOKEN,
        },
      },
    );

    log(`✅ Successfully published ${pkg.name}@${pkg.version}\n`);
    return { package: pkg, skipped: false, success: true };
  } catch (error) {
    const output = [error?.message, error?.stderr, error?.stdout]
      .filter(Boolean)
      .join('\n');
    if (isAlreadyPublishedConflict(output)) {
      log(
        `↪ ${pkg.name}@${pkg.version} was already published (publish conflict); treating as complete\n`,
      );
      return {
        package: pkg,
        reason: 'already-published',
        skipped: true,
        success: true,
      };
    }

    const normalizedError =
      error instanceof Error ? error : new Error(String(error));
    errorLog(`❌ Failed to publish ${pkg.name}@${pkg.version}`);
    errorLog(`   Error: ${normalizedError.message}\n`);
    return {
      error: normalizedError,
      package: pkg,
      skipped: false,
      success: false,
    };
  } finally {
    rmSync(packDir, { force: true, recursive: true });
  }
}

/**
 * Publish packages with controlled concurrency.
 */
export async function publishWithConcurrency(
  packages,
  concurrency = resolveConcurrency(),
  publishOptions = {},
) {
  const results = [];
  const queue = [...packages];
  const inFlight = new Set();
  const log = publishOptions.log ?? console.log;

  log(
    `🚀 Publishing ${packages.length} packages with concurrency ${concurrency}\n`,
  );
  log('─'.repeat(80));
  log('');

  while (queue.length > 0 || inFlight.size > 0) {
    while (inFlight.size < concurrency && queue.length > 0) {
      const pkg = queue.shift();
      const promise = publishPackage(pkg, publishOptions).then((result) => {
        inFlight.delete(promise);
        return result;
      });
      inFlight.add(promise);
    }

    if (inFlight.size > 0) {
      const result = await Promise.race(inFlight);
      results.push(result);
    }
  }

  return results;
}

/**
 * Main execution
 */
export async function main(options = {}) {
  const log = options.log ?? console.log;
  const errorLog = options.errorLog ?? console.error;
  const runExec = options.exec ?? exec;

  log('🦋 Sequential Package Publisher\n');
  log('─'.repeat(80));
  log('');

  try {
    const packages = await getPackagesToPublish({
      ...options,
      exec: runExec,
      log,
    });

    if (packages === null) {
      throw new Error(
        'Could not determine release package list from changesets status',
      );
    }

    if (packages.length === 0) {
      log('✅ Nothing to publish\n');
      return;
    }

    const results = await publishWithConcurrency(
      packages,
      options.concurrency ?? resolveConcurrency(options.env),
      {
        ...options,
        errorLog,
        exec: runExec,
        log,
      },
    );

    log('─'.repeat(80));
    log('');
    log('📊 Publishing Summary:\n');

    const published = results.filter((r) => r.success && !r.skipped);
    const skipped = results.filter((r) => r.success && r.skipped);
    const failed = results.filter((r) => !r.success);

    log(`✅ Published: ${published.length}`);
    for (const result of published) {
      log(`   - ${result.package.name}@${result.package.version}`);
    }

    if (skipped.length > 0) {
      log(`\n↪ Skipped: ${skipped.length}`);
      for (const result of skipped) {
        log(
          `   - ${result.package.name}@${result.package.version} (${result.reason})`,
        );
      }
    }

    if (failed.length > 0) {
      log(`\n❌ Failed: ${failed.length}`);
      for (const result of failed) {
        log(`   - ${result.package.name}@${result.package.version}`);
        log(`     Error: ${result.error.message}`);
      }
      log('');
      process.exit(1);
    }

    log('\n🎉 All packages processed successfully!\n');
  } catch (error) {
    errorLog(
      '\n❌ Publishing failed:',
      error instanceof Error ? error.message : String(error),
    );
    if (error instanceof Error && error.stack) {
      errorLog(error.stack);
    }
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main();
}
