import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { smrtPlugin } from './index.js';

type Hook = (this: unknown, ...args: unknown[]) => Promise<void>;

describe('smrt() build warning for permission shortcuts (#6470)', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function project(source: string): string {
    const root = mkdtempSync(join(tmpdir(), 'smrt-permission-warning-'));
    roots.push(root);
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'package.json'), '{"name":"app"}');
    writeFileSync(join(root, 'src/auth.ts'), source);
    return root;
  }

  async function build(root: string, overrides: Record<string, unknown> = {}) {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const plugin = smrtPlugin({ generateTypes: false, watch: false });
    await (plugin.configResolved as unknown as Hook).call(
      {},
      {
        root,
        command: 'build',
        mode: 'production',
        plugins: [],
        build: { target: 'node24' },
        ...overrides,
      },
    );
    await (plugin.buildStart as unknown as Hook).call({});
    const messages = warn.mock.calls.map(([message]) => String(message));
    warn.mockRestore();
    return messages.filter((message) => message.includes('permission check'));
  }
  const BAD = `if (adminCount > 1) throw new Error('no');\n`;

  it('warns once per project and names the call to use', async () => {
    const root = project(BAD);
    const [message, ...rest] = await build(root);
    expect(rest).toEqual([]);
    expect(message).toContain('src/auth.ts:1 [owner-count]');
    expect(message).toContain('isInstallationOwner(person');
    expect(await build(root)).toEqual([]);
  }, 60_000);

  it('stays quiet for tests, dev, low findings and the baseline', async () => {
    expect(await build(project(BAD), { mode: 'test' })).toEqual([]);
    expect(await build(project(BAD), { command: 'serve' })).toEqual([]);
    expect(
      await build(
        project(`export const ok = (user) => user.role === 'admin';\n`),
      ),
    ).toEqual([]);
    const known = project(BAD);
    writeFileSync(
      join(known, 'smrt-permission-baseline.json'),
      JSON.stringify({
        findings: { 'src/auth.ts::owner-count::adminCount > 1': 1 },
      }),
    );
    expect(await build(known)).toEqual([]);
  }, 60_000);

  it('never fails a build when the scan cannot run', async () => {
    const root = project(BAD);
    writeFileSync(join(root, 'smrt-permission-baseline.json'), '[]');
    const [message] = await build(root);
    expect(message).toContain('scan skipped');
  }, 60_000);
});
