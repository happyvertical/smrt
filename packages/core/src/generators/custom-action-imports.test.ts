/**
 * `custom-action.ts` is a leaf that smrt-workbench loads at build time (see
 * "All eight consumers" in smrt-core's AGENTS.md). Follow its value imports
 * and fail when the graph grows, a package import in particular.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const sources = new URL('../', import.meta.url);

/** Static and dynamic specifiers that survive type stripping. */
function valueImports(source: string): string[] {
  const statements =
    /^(?:import|export)\s+(type\s+)?(?:[\w$*\s{},]+?\s+from\s+)?'([^']+)'/gm;
  return [
    ...[...source.matchAll(statements)].filter((m) => !m[1]).map((m) => m[2]),
    ...[...source.matchAll(/\bimport\(\s*'([^']+)'\s*\)\s*(?![.\w])/g)].map(
      (m) => m[1],
    ),
  ];
}

function importGraph(entry: string): string[] {
  const seen = new Set<string>();
  const visit = (file: URL) => {
    for (const specifier of valueImports(readFileSync(file, 'utf8'))) {
      if (!specifier.startsWith('.')) {
        seen.add(specifier);
        continue;
      }
      const next = new URL(specifier.replace(/(\.js)?$/, '.ts'), file);
      const name = fileURLToPath(next).slice(fileURLToPath(sources).length);
      if (!seen.has(name)) {
        seen.add(name);
        visit(next);
      }
    }
  };
  visit(new URL(entry, sources));
  return [...seen].sort();
}

describe('custom-action leaf imports', () => {
  it('loads no package and nothing beyond its two helpers', () => {
    expect(importGraph('generators/custom-action.ts')).toEqual([
      'generators/mcp-schema-safety.ts',
      'tools/tool-generator.ts',
    ]);
  });

  it('sees a package import when there is one', () => {
    expect(importGraph('generators/custom-action-failure.ts')).toContain(
      '@happyvertical/smrt-config',
    );
  });
});
