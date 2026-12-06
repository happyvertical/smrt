import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { copyTemplate } from '../index.js';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const overlays = [
  { name: 'Notes', source: 'examples/notes', module: 'notes', callers: ['src/routes/notes/+page.svelte'] },
  { name: 'Cookbook', source: 'cookbook-template', module: 'cookbook', callers: [
    'src/routes/+layout.svelte', 'src/routes/+page.svelte',
    'src/routes/onboarding/+page.svelte', 'src/routes/settings/+page.svelte',
    'src/routes/settings/inference/+page.svelte',
  ] },
];
it.each(overlays)('$name overlay retains starter messages, brand lookup and its separate private helper', (overlay) => {
  const app = mkdtempSync(join(realpathSync(tmpdir()), 'smrt-i18n-overlay-'));
  try {
    copyTemplate(app, { name: 'i18n-overlay-contract' });
    const surfacePath = join(app, 'src/lib/i18n/surface.ts');
    const starterMessages = readFileSync(surfacePath);
    cpSync(join(packageRoot, overlay.source, 'src'), join(app, 'src'), { recursive: true, force: true });
    expect(readFileSync(surfacePath)).toEqual(starterMessages);
    expect(starterMessages.toString()).toContain('template_sveltekit.brand.application_title');
    const privatePath = join(app, `src/lib/i18n/${overlay.module}.ts`);
    expect(existsSync(privatePath)).toBe(true);
    expect(readFileSync(privatePath)).toEqual(readFileSync(join(packageRoot, overlay.source, `src/lib/i18n/${overlay.module}.ts`)));
    expect(existsSync(join(packageRoot, overlay.source, 'src/lib/i18n/surface.ts'))).toBe(false);
    for (const relative of overlay.callers) {
      const caller = join(app, relative);
      const imports = [...readFileSync(caller, 'utf8').matchAll(/from\s+['"]([^'"]*\/i18n\/(?:notes|cookbook)\.js)['"]/g)];
      expect(imports.length).toBeGreaterThan(0);
      for (const [, target] of imports) {
        expect(resolve(dirname(caller), target.replace(/\.js$/, '.ts'))).toBe(privatePath);
      }
    }
    // The base setup still resolves its configured caption, rather than defaulting to SMRT.
    expect(readFileSync(join(app, 'src/routes/setup/+page.svelte'), 'utf8')).toContain('template_sveltekit.brand.application_title');
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});
