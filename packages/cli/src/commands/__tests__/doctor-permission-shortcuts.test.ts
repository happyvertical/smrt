import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runPermissionShortcutsDoctorSection as section } from '../doctor-permission-shortcuts.js';

const BAD = `if (adminCount > 1) throw new Error('no');\n`;
const ROLE = `export function ok(user) { return user.role === 'admin'; }\n`;

describe('smrt doctor permission checks (#6470)', () => {
  let root: string;
  const write = (text: string) =>
    writeFileSync(join(root, 'src/auth.ts'), text);
  const baseline = () =>
    JSON.parse(
      readFileSync(join(root, 'smrt-permission-baseline.json'), 'utf8'),
    ).findings;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'smrt-doctor-permissions-'));
    mkdirSync(join(root, 'src'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('passes a project that uses the calls', () => {
    write(`if (!(await can(user, 'a.b', tenant, { db }))) throw error(403);`);
    expect(section(root)).toMatchObject({
      applies: false,
      warnings: [],
      passed: ['Server code uses permission checks'],
    });
  });

  it('warns with the call to use, and only lists a role name', () => {
    write(BAD + ROLE);
    const result = section(root);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatch(
      /src\/auth\.ts:1 \[owner-count\].*isInstallationOwner/,
    );
    expect(result.lines.join('\n')).toContain('src/auth.ts:2 [role-name]');
  });

  it('keeps a baseline that only shrinks', () => {
    write(BAD);
    expect(section(root, { updateBaseline: true }).warnings).toEqual([]);
    expect(section(root).warnings).toEqual([]);

    write(BAD + ROLE + BAD);
    expect(section(root, { updateBaseline: true }).warnings).toHaveLength(1);
    expect(Object.values(baseline())).toEqual([1]);

    write('export {};\n');
    expect(section(root).warnings[0]).toContain('--update-permission-baseline');
    expect(section(root, { updateBaseline: true }).warnings).toEqual([]);
    expect(baseline()).toEqual({});
  });
});
