/**
 * Issue #6628 / ADR 0006: enforce clean extraction boundaries for
 * `@happyvertical/smrt-core/cookbook/engine` and
 * `@happyvertical/smrt-core/app-models`, ensuring neither leaks into the
 * lightweight `./app-engine` worker leaf and `src/cookbook/engine/` stays free
 * of ORM, SQL, and `node:*` imports.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  createCookbookEngine,
  SMRT_COOKBOOK_ENGINE_BOUNDARY,
} from '../cookbook/engine/index.js';

const CORE_SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function collectTsFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(full);
    }
  }
  return files;
}

describe('ADR 0006 smrt-core subsystem extraction boundaries (#6628)', () => {
  it('exposes explicit ADR 0006 transition boundary metadata on cookbook/engine', () => {
    expect(SMRT_COOKBOOK_ENGINE_BOUNDARY).toEqual({
      subsystem: 'cookbook-engine',
      legacySubpath: '@happyvertical/smrt-core/cookbook/engine',
      targetPackage: '@happyvertical/smrt-cookbook-engine',
      runtime: 'universal',
      status: 'transition-reexport',
      adr: 'docs/adr/0006-extract-cookbook-engine-and-app-models-from-smrt-core.md',
    });
    expect(typeof createCookbookEngine).toBe('function');
  });

  it('keeps src/cookbook/engine/** free of ORM, SQL, generator, and node:* imports', () => {
    const engineDir = join(CORE_SRC, 'cookbook', 'engine');
    const sourceFiles = collectTsFiles(engineDir);
    expect(sourceFiles.length).toBeGreaterThan(0);

    const forbiddenSpecifiers = [
      /^node:/,
      /^@happyvertical\/sql/,
      /^@happyvertical\/ai/,
      /\/registry(?:\.js|\/|$)/,
      /\/object(?:\.js|$)/,
      /\/collection(?:\.js|$)/,
      /\/generators\//,
      /\/migrations\//,
      /\/schema\//,
      /model-editor/,
      /model-history/,
      /app-models/,
    ];

    const violations: string[] = [];
    const importRegex =
      /(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;

    for (const filePath of sourceFiles) {
      const text = readFileSync(filePath, 'utf8');
      for (const match of text.matchAll(importRegex)) {
        const specifier = match[1];
        if (forbiddenSpecifiers.some((rule) => rule.test(specifier))) {
          violations.push(`${filePath}: ${specifier}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('publishes only design-time Cookbook entries and generic runtime exposure', () => {
    const { exports } = JSON.parse(
      readFileSync(join(CORE_SRC, '../package.json'), 'utf8'),
    );
    expect(exports).toHaveProperty(['./cookbook/engine']);
    expect(exports).not.toHaveProperty(['./app-models']);
    expect(exports).not.toHaveProperty(['./cookbook/tools']);
    expect(exports).toHaveProperty(['./runtime-exposure']);
  });

  it('keeps src/app-engine.ts free of cookbook/engine and app-models imports', () => {
    const appEngineSource = readFileSync(
      join(CORE_SRC, 'app-engine.ts'),
      'utf8',
    );
    expect(appEngineSource).not.toMatch(/cookbook\/engine/);
    expect(appEngineSource).not.toMatch(/app-models/);
    expect(appEngineSource).not.toMatch(/model-editor/);
    expect(appEngineSource).not.toMatch(/model-history/);
  });
});
