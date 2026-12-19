import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalRuntimeError } from '@happyvertical/smrt-app-runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { selectDesktopProfile } from './index.js';

// smrt#6323. The runtime refuses a data root its path rule rejects (on
// Windows: a verbatim, UNC or 8.3 form, or more than 130 UTF-16 units). The
// selector used to report that as the opaque `unexpected-roots`, which hid a
// too-long hosted-runner path for several releases.
const runtime = vi.hoisted(() => ({
  failWith: undefined as Error | undefined,
}));
vi.mock('@happyvertical/smrt-app-runtime', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@happyvertical/smrt-app-runtime')>();
  return {
    ...original,
    resolveApplicationStateRoot: (
      ...args: Parameters<typeof original.resolveApplicationStateRoot>
    ) => {
      if (runtime.failWith) throw runtime.failWith;
      return original.resolveApplicationStateRoot(...args);
    },
  };
});

let scratch: string;

beforeEach(async () => {
  scratch = await mkdtemp(
    join(await realpath(tmpdir()), 'smrt-desktop-profile-paths-'),
  );
  await mkdir(join(scratch, 'app'));
});

afterEach(async () => {
  runtime.failWith = undefined;
  await rm(scratch, { force: true, recursive: true });
});

const select = (legacyDataDirectory: string) =>
  selectDesktopProfile({
    appId: 'profile-fixture',
    legacyDataDirectory,
    newDirectoryName: 'cookbook-runtime',
    sourceRoot: join(scratch, 'app'),
  });

describe('desktop profile path verdicts (smrt#6323)', () => {
  it('names a data root the runtime path rule rejects, without a path', async () => {
    runtime.failWith = new LocalRuntimeError(
      'invalid_configuration',
      'Local application data directory is not a safe Windows path: longer than 130 UTF-16 units',
    );
    const failure = await select(join(scratch, 'product', 'runtime')).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({
      name: 'DesktopProfileSelectionError',
      code: 'root-path-rejected',
    });
    expect((failure as Error).message).not.toContain(scratch);
    expect((failure as Error).message).not.toContain('130');
  });

  it('still reports any other runtime failure as an unexplained one', async () => {
    runtime.failWith = new Error('LOCALAPPDATA is required');
    await expect(
      select(join(scratch, 'product', 'runtime')),
    ).rejects.toMatchObject({ code: 'unexpected-roots' });
    runtime.failWith = new LocalRuntimeError(
      'unsafe_public_exposure',
      'unrelated runtime refusal',
    );
    await expect(
      select(join(scratch, 'product', 'runtime')),
    ).rejects.toMatchObject({ code: 'unexpected-roots' });
  });

  it('selects normally when the runtime accepts the roots', async () => {
    expect(await select(join(scratch, 'product', 'runtime'))).toMatchObject({
      profile: 'new',
    });
  });

  // The real Windows rule, on the shape that failed on the hosted runner: the
  // wrapper's data root sits under an isolated home in the temp directory and
  // the new sibling's name is longer than the legacy one (130 UTF-16 units).
  describe.runIf(process.platform === 'win32')('Windows path budget', () => {
    const budget = 130;
    const sibling = 'cookbook-runtime';
    // `<scratch>\<segment>\cookbook-runtime` is `length` units long.
    const legacyWithSiblingLength = (length: number) => {
      const segment = length - scratch.length - 2 - sibling.length;
      return join(scratch, 'p'.repeat(segment), 'runtime');
    };

    it('selects a sibling exactly at the budget', async () => {
      expect((await select(legacyWithSiblingLength(budget))).profile).toBe(
        'new',
      );
    });

    it('names a sibling one unit past the budget', async () => {
      await expect(
        select(legacyWithSiblingLength(budget + 1)),
      ).rejects.toMatchObject({ code: 'root-path-rejected' });
    });
  });
});
