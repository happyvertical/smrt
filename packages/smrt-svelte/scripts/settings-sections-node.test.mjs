import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import test from 'node:test';

test('settings section contract imports in plain Node without loading components', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import {SHELL_SETTINGS_SECTIONS, isShellSettingsSection} from '@happyvertical/smrt-svelte/app/settings-sections';
    console.log(JSON.stringify({sections: SHELL_SETTINGS_SECTIONS, accepted: SHELL_SETTINGS_SECTIONS.every(isShellSettingsSection), rejected: ['', 'unknown', '../account', null].every(value => !isShellSettingsSection(value))}));
  `], { cwd: resolve(import.meta.dirname, '..'), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    sections: ['appearance', 'account', 'layout', 'shortcuts'],
    accepted: true,
    rejected: true,
  });
});
