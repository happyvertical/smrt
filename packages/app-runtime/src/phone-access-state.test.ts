import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  keepOwnPhoneAccess,
  PHONE_ACCESS_STATE_PATHS,
} from './phone-access-state.js';

let base: string;
let live: string;
let candidate: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'phone-access-state-'));
  live = join(base, 'live');
  candidate = join(base, 'candidate');
  mkdirSync(live);
  mkdirSync(candidate);
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const devices = [{ id: 'phone', pairedBy: { userId: 'owner' } }];
const owner = (userId: string) => userId === 'owner';

function phones(root: string, who: string, enabled = true): void {
  mkdirSync(join(root, 'lan'), { recursive: true, mode: 0o700 });
  for (const path of PHONE_ACCESS_STATE_PATHS) {
    writeFileSync(
      join(root, path),
      JSON.stringify({ v: 1, who, enabled, port: 47110, devices }),
      { mode: 0o600 },
    );
  }
}
const read = (path: string) =>
  JSON.parse(readFileSync(join(candidate, path), 'utf8'));

describe('keepOwnPhoneAccess', () => {
  it('replaces the snapshot’s phones by this computer’s own, turned off', () => {
    phones(candidate, 'snapshot');
    phones(live, 'here');
    // Repeated, as a start that was cut off does.
    for (let run = 0; run < 2; run += 1) {
      keepOwnPhoneAccess(candidate, live, owner);
      for (const path of PHONE_ACCESS_STATE_PATHS) {
        expect(read(path)).toEqual({
          v: 1,
          who: 'here',
          enabled: path !== 'lan/phone-access.json',
          port: 47110,
          devices,
        });
      }
    }
    if (process.platform !== 'win32') {
      expect(statSync(join(candidate, 'lan')).mode & 0o777).toBe(0o700);
      for (const path of PHONE_ACCESS_STATE_PATHS)
        expect(statSync(join(candidate, path)).mode & 0o777).toBe(0o600);
    }
    // The live root is only read: a refused restore leaves it as it was.
    expect(
      JSON.parse(readFileSync(join(live, 'lan/phone-access.json'), 'utf8')),
    ).toMatchObject({ enabled: true });
  });

  it('installs no phone where this computer has none, and keeps other files', () => {
    phones(candidate, 'snapshot');
    writeFileSync(join(candidate, 'lan', 'notes.txt'), 'mine');
    keepOwnPhoneAccess(candidate, live, owner);
    for (const path of PHONE_ACCESS_STATE_PATHS)
      expect(existsSync(join(candidate, path))).toBe(false);
    expect(readFileSync(join(candidate, 'lan', 'notes.txt'), 'utf8')).toBe(
      'mine',
    );
    // No live root at all, as on a computer that was wiped.
    phones(candidate, 'snapshot');
    keepOwnPhoneAccess(candidate, join(base, 'nowhere'), owner);
    expect(existsSync(join(candidate, 'lan/lan-devices.json'))).toBe(false);
  });

  it('treats settings and files it cannot use as absent', () => {
    phones(candidate, 'snapshot');
    phones(live, 'here');
    writeFileSync(join(live, 'lan/phone-access.json'), '{');
    if (process.platform !== 'win32') {
      rmSync(join(live, 'lan/lan-devices.json'));
      writeFileSync(join(base, 'elsewhere.json'), '{}');
      symlinkSync(
        join(base, 'elsewhere.json'),
        join(live, 'lan/lan-devices.json'),
      );
    } else rmSync(join(live, 'lan/lan-devices.json'));
    keepOwnPhoneAccess(candidate, live, owner);
    expect(existsSync(join(candidate, 'lan/phone-access.json'))).toBe(false);
    expect(existsSync(join(candidate, 'lan/lan-devices.json'))).toBe(false);
    expect(read('lan/lan-identity.json')).toMatchObject({ who: 'here' });
  });

  it('replaces whatever the snapshot has in their place', () => {
    writeFileSync(join(candidate, 'lan'), 'a file');
    phones(live, 'here');
    keepOwnPhoneAccess(candidate, live, owner);
    expect(read('lan/lan-devices.json')).toMatchObject({ who: 'here' });
    rmSync(join(candidate, 'lan/lan-devices.json'));
    mkdirSync(join(candidate, 'lan/lan-devices.json/deep'), {
      recursive: true,
    });
    keepOwnPhoneAccess(candidate, live, owner);
    expect(read('lan/lan-devices.json')).toMatchObject({ who: 'here' });
  });
});
