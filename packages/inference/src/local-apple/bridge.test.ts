import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { privateAppleBridge } from './bridge.js';

const status = { operation: 'status' as const };

describe.skipIf(process.platform === 'win32')(
  'private Apple helper pipes',
  () => {
    let directory: string;
    let executable: string;

    beforeEach(async () => {
      directory = await mkdtemp(join(tmpdir(), 'smrt-apple-'));
      executable = join(directory, 'bridge');
    });

    afterEach(async () => {
      await rm(directory, { recursive: true });
    });

    // NixOS has no /bin/cat; resolve each tool (the helper itself runs with no PATH).
    const abs = (_: string, n: string) =>
      execFileSync('sh', ['-c', `command -v ${n}`], {
        encoding: 'utf8',
      }).trim();
    async function script(body: string) {
      const text = body.replace(/\/(?:usr\/)?bin\/(cat|sleep|head)\b/g, abs);
      await writeFile(executable, `#!/bin/sh\n${text}\n`, { mode: 0o700 });
    }

    it('passes data only on stdin with no command arguments or inherited secrets', async () => {
      await script(
        `[ "$#" = 0 ] && [ -z "$HOME" ] || exit 2\n[ "$(/bin/cat)" = '{"operation":"status"}' ] || exit 3\nprintf '{"code":"ready"}'`,
      );
      await expect(privateAppleBridge(executable)(status)).resolves.toEqual({
        code: 'ready',
      });
    });

    it.each([
      `/bin/cat >/dev/null; printf 'private diagnostics' >&2; exit 9`,
      `/bin/cat >/dev/null; printf 'malformed json'`,
      `/bin/cat >/dev/null; printf '\\377'`,
      `/bin/cat >/dev/null; printf '{"code":"ready"}'; /usr/bin/head -c 100000 /dev/zero >&1`,
    ])('rejects a crashed or invalid helper response without forwarding output', async (body) => {
      await script(body);
      await expect(privateAppleBridge(executable)(status)).rejects.toThrow(
        'Apple Foundation Models: runtime-unavailable',
      );
    });

    it('rejects a missing executable or a path resolved through PATH', async () => {
      await expect(
        privateAppleBridge(executable)(status),
      ).rejects.toMatchObject({ code: 'runtime-unavailable' });
      await expect(privateAppleBridge('sh')(status)).rejects.toMatchObject({
        code: 'runtime-unavailable',
      });
    });

    it('kills a hung helper when the deadline expires', async () => {
      await script('exec /bin/sleep 60');
      const bridge = privateAppleBridge(executable, {
        status: 30,
        complete: 30,
      });
      await expect(bridge(status)).rejects.toMatchObject({ code: 'timeout' });
    });

    it('kills a running helper on abort without forwarding the signal reason', async () => {
      await script('exec /bin/sleep 60');
      const controller = new AbortController();
      const pending = privateAppleBridge(executable)(status, controller.signal);
      controller.abort('private abort reason');
      await expect(pending).rejects.toThrow(
        'Apple Foundation Models: cancelled',
      );
    });
  },
);
