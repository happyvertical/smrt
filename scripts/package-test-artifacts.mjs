import { spawnSync } from 'node:child_process';

/** Test artifacts are not runtime files; preserve helpers such as test-support.js. */
export function isTestArtifact(path) {
  const normalized = path.replaceAll('\\', '/');
  return /(?:^|\/)(?:__tests__|test-stubs)(?:\/|$)/.test(normalized) ||
    /\.(?:test|spec)\.[^/]+$/.test(normalized);
}

/**
 * Scaffolded consumer templates ship starter Vitest specs under `src/` so
 * generated apps pass `vitest run` out of the box without leaking repo tests.
 */
const SHIPPED_TEMPLATE_TEST =
  /^package\/(?:template|cookbook-template|dist\/templates\/cookbook)\/src\/(?:.*\/)?(?:__tests__\/(?:[^/]+\.(?:test|spec)\.ts)?|[^/]+\.(?:test|spec)\.ts)$/;

/** Inspect the actual tarball rather than approximating npm's files/ignore rules. */
export function assertNoPackedTests(tarballPath) {
  const result = spawnSync('tar', ['-tzf', tarballPath], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    throw new Error(`Cannot inspect publish artifact ${tarballPath}: ${result.error?.message ?? result.stderr}`);
  }
  const tests = result.stdout
    .split('\n')
    .filter((entry) => {
      const normalized = entry.replaceAll('\\', '/');
      return isTestArtifact(normalized) && !SHIPPED_TEMPLATE_TEST.test(normalized);
    });
  if (tests.length) {
    throw new Error(`Publish artifact contains test files:\n${tests.join('\n')}`);
  }
}
