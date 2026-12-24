/**
 * `smrt doctor`: server code that decides access without `can()` or
 * `isInstallationOwner()` (#6470). The scan is the scanner package's, shared
 * with the `smrt()` Vite plugin and smrt's own lint.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  comparePermissionShortcuts,
  countPermissionShortcuts,
  formatPermissionShortcut,
  formatPermissionShortcutBaseline,
  PERMISSION_SHORTCUT_BASELINE,
  readPermissionShortcutBaseline,
  scanProjectPermissionShortcuts,
} from '@happyvertical/smrt-scanner';

/** What the doctor section contributes to the summary. */
export interface PermissionShortcutsDoctorSection {
  applies: boolean;
  lines: string[];
  warnings: string[];
  passed: string[];
}

export function runPermissionShortcutsDoctorSection(
  root: string,
  options: { updateBaseline?: boolean } = {},
): PermissionShortcutsDoctorSection {
  const findings = scanProjectPermissionShortcuts(root);
  const saved = readPermissionShortcutBaseline(root);
  const lines: string[] = [];
  let baseline = saved ?? {};

  if (options.updateBaseline) {
    // The first run records what is there. Later runs only remove.
    baseline = saved
      ? comparePermissionShortcuts(findings, saved).shrunk
      : countPermissionShortcuts(
          findings.filter(({ rule }) => rule !== 'exception-without-reason'),
        );
    writeFileSync(
      join(root, PERMISSION_SHORTCUT_BASELINE),
      formatPermissionShortcutBaseline(baseline),
    );
    lines.push(`   Wrote ${PERMISSION_SHORTCUT_BASELINE}`);
  }

  const { fresh, stale } = comparePermissionShortcuts(findings, baseline);
  const warnings: string[] = [];
  for (const finding of fresh) {
    const message = formatPermissionShortcut(finding);
    lines.push(`   ${finding.severity === 'low' ? 'ℹ️ ' : '⚠️ '} ${message}`);
    if (finding.severity === 'warning') warnings.push(message);
  }
  const known = findings.length - fresh.length;
  if (known > 0) lines.push(`   ${known} more in the baseline`);
  if (stale.length > 0) {
    const message = `${stale.length} fixed permission shortcut(s) are still in ${PERMISSION_SHORTCUT_BASELINE}; run smrt doctor --update-permission-baseline`;
    lines.push(`   ⚠️  ${message}`);
    warnings.push(message);
  }
  return {
    applies: lines.length > 0,
    lines,
    warnings,
    passed: lines.length > 0 ? [] : ['Server code uses permission checks'],
  };
}
