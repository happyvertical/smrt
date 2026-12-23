import { expect, it } from 'vitest';
import { workerEnv } from '../worker-handle.ts';
import { sqliteOptions } from './sqlite.ts';

it('opens app.db with the default driver on desktop platforms', () => {
  for (const platform of ['darwin', 'linux', 'win32'])
    expect(sqliteOptions('/data/app', platform, {})).toEqual({
      type: 'sqlite',
      url: '/data/app/app.db',
    });
});

it('opens app.db inside the private directory on Android', () => {
  // The worker opens it, from the reduced environment it is given.
  const env = workerEnv({ SMRT_APP_PRIVATE_ROOT: '/data/user/0/app' });
  expect(sqliteOptions('/data/user/0/app/smrt/x', 'android', env)).toEqual({
    type: 'sqlite',
    url: '/data/user/0/app/smrt/x/app.db',
    secureFile: {
      driver: 'node:sqlite',
      custody: 'trusted-parent',
      root: '/data/user/0/app/smrt/x',
      appPrivateRoot: '/data/user/0/app',
    },
  });
});
