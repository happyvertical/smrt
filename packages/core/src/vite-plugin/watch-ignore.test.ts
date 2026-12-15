// Regression tests for happyvertical/smrt#6000 (FN-03):
// `smrtPlugin` and `smrtConsumer` automatically exclude `.smrt` artifacts from
// Vite's dev-server watcher (`server.watch.ignored`) so writing
// `.smrt/manifest.json`, `.smrt/register.js`, and `.smrt/build-schema.js`
// never triggers infinite Vite 8 server restart loops.

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveConfig } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { smrtConsumer } from '../consumer-plugin/index.js';
import {
  SMRT_VITE_WATCH_IGNORE,
  smrtPlugin,
  smrtWatchIgnoreConfig,
} from './index.js';

describe('smrtPlugin and smrtConsumer .smrt watcher auto-ignore (#6000, FN-03)', () => {
  let projectRoot: string;

  beforeEach(() => {
    projectRoot = realpathSync(
      mkdtempSync(join(tmpdir(), 'smrt-watch-ignore-')),
    );
    writeFileSync(
      join(projectRoot, 'package.json'),
      JSON.stringify({ name: '@fixture/watch-ignore-app', version: '0.0.1' }),
    );
  });

  afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
  });

  it('computes a minimal server.watch.ignored patch only when needed', () => {
    expect(smrtWatchIgnoreConfig()).toEqual({
      server: { watch: { ignored: [SMRT_VITE_WATCH_IGNORE] } },
    });
    expect(smrtWatchIgnoreConfig({})).toEqual({
      server: { watch: { ignored: [SMRT_VITE_WATCH_IGNORE] } },
    });
    expect(
      smrtWatchIgnoreConfig({
        server: { watch: { ignored: '**/custom/**' } },
      }),
    ).toEqual({
      server: { watch: { ignored: [SMRT_VITE_WATCH_IGNORE] } },
    });
    expect(
      smrtWatchIgnoreConfig({
        server: { watch: { ignored: [SMRT_VITE_WATCH_IGNORE] } },
      }),
    ).toBeUndefined();
    expect(
      smrtWatchIgnoreConfig({
        server: { watch: { ignored: SMRT_VITE_WATCH_IGNORE } },
      }),
    ).toBeUndefined();
    expect(smrtWatchIgnoreConfig({ server: { watch: null } })).toBeUndefined();
  });

  it('injects **/.smrt/** into resolved Vite server.watch.ignored for smrtPlugin', async () => {
    const resolved = await resolveConfig(
      {
        configFile: false,
        root: projectRoot,
        plugins: [
          smrtPlugin({
            projectRoot,
            generateTypes: false,
          }) as never,
        ],
      },
      'serve',
    );

    expect(resolved.server.watch?.ignored).toContain(SMRT_VITE_WATCH_IGNORE);
  });

  it('preserves user server.watch.ignored string and array entries without duplicating **/.smrt/**', async () => {
    const withString = await resolveConfig(
      {
        configFile: false,
        root: projectRoot,
        server: { watch: { ignored: '**/tmp-data/**' } },
        plugins: [
          smrtConsumer({
            projectRoot,
            packages: [],
            disableScanning: true,
            generateTypes: false,
          }) as never,
          smrtPlugin({
            projectRoot,
            generateTypes: false,
          }) as never,
        ],
      },
      'serve',
    );

    const ignoredFromString = [withString.server.watch?.ignored].flat();
    expect(ignoredFromString).toContain('**/tmp-data/**');
    expect(
      ignoredFromString.filter((entry) => entry === SMRT_VITE_WATCH_IGNORE),
    ).toHaveLength(1);
    expect(
      ignoredFromString.filter((entry) => entry === '**/tmp-data/**'),
    ).toHaveLength(1);

    const withExisting = await resolveConfig(
      {
        configFile: false,
        root: projectRoot,
        server: {
          watch: { ignored: ['**/tmp-data/**', SMRT_VITE_WATCH_IGNORE] },
        },
        plugins: [
          smrtPlugin({
            projectRoot,
            generateTypes: false,
          }) as never,
        ],
      },
      'serve',
    );

    const ignoredFromArray = [withExisting.server.watch?.ignored].flat();
    expect(
      ignoredFromArray.filter((entry) => entry === SMRT_VITE_WATCH_IGNORE),
    ).toHaveLength(1);
  });

  it('leaves server.watch disabled when user sets server.watch = null', async () => {
    const resolved = await resolveConfig(
      {
        configFile: false,
        root: projectRoot,
        server: { watch: null },
        plugins: [
          smrtPlugin({
            projectRoot,
            generateTypes: false,
          }) as never,
        ],
      },
      'serve',
    );

    expect(resolved.server.watch).toBeNull();
  });
});
