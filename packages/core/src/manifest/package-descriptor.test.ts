import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import {
  satisfiesCoreSemverRange,
  validatePackageDescriptor,
} from './package-descriptor.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../../../..');

const schema = new Ajv({ strict: true, allowUnionTypes: true }).compile(
  JSON.parse(
    readFileSync(
      join(repoRoot, 'docs/adr/0003-smrt-package.schema.json'),
      'utf-8',
    ),
  ),
);

const contentDescriptor = JSON.parse(
  readFileSync(join(repoRoot, 'packages/content/smrt-package.json'), 'utf-8'),
);
const contentPackageJson = JSON.parse(
  readFileSync(join(repoRoot, 'packages/content/package.json'), 'utf-8'),
) as { name: string; exports: Record<string, unknown> };

describe('validatePackageDescriptor (ADR 0003 / #6625)', () => {
  it('validates packages/content/smrt-package.json against JSON Schema, exports, and semantic rules', () => {
    expect(schema(contentDescriptor), JSON.stringify(schema.errors)).toBe(true);
    const result = validatePackageDescriptor(contentDescriptor, {
      expectedPackageName: contentPackageJson.name,
      exportSubpaths: Object.keys(contentPackageJson.exports),
    });
    expect(result.ok).toBe(true);
    expect(contentPackageJson.exports['./smrt-package.json']).toBe(
      './smrt-package.json',
    );
  });

  it('rejects malformed $mount values, unknown href:<pageId> targets, and missing export subpaths', () => {
    const misspelledMount = structuredClone(contentDescriptor);
    misspelledMount.pages[0].props.apiBaseUrl = { $mount: 'routesBsae' };
    expect(schema(misspelledMount)).toBe(false);
    expect(validatePackageDescriptor(misspelledMount).ok).toBe(false);

    const nestedMount = structuredClone(contentDescriptor);
    nestedMount.pages[0].props.nested = { inner: { $mount: 'routesBase' } };
    expect(schema(nestedMount)).toBe(false);
    expect(validatePackageDescriptor(nestedMount).ok).toBe(false);

    const brokenHref = structuredClone(contentDescriptor);
    brokenHref.pages[4].props.backHref = { $mount: 'href:content.missing' };
    const hrefResult = validatePackageDescriptor(brokenHref);
    expect(hrefResult.ok).toBe(false);
    if (!hrefResult.ok) {
      expect(hrefResult.errors.join(' ')).toContain('content.missing');
    }

    const missingSubpath = validatePackageDescriptor(contentDescriptor, {
      expectedPackageName: contentPackageJson.name,
      exportSubpaths: ['.'],
    });
    expect(missingSubpath.ok).toBe(false);
  });

  it('rejects mismatched package name, unknown preset pages, and undeclared preset assistantTools', () => {
    expect(
      validatePackageDescriptor(contentDescriptor, {
        expectedPackageName: '@happyvertical/smrt-other',
      }).ok,
    ).toBe(false);

    const badPresetPage = structuredClone(contentDescriptor);
    badPresetPage.presets.workspace.pages.push('content.unknown');
    expect(validatePackageDescriptor(badPresetPage).ok).toBe(false);

    const badPresetTool = structuredClone(contentDescriptor);
    badPresetTool.presets.workspace.assistantTools.push('contents.delete');
    expect(validatePackageDescriptor(badPresetTool).ok).toBe(false);
  });

  it('evaluates core semver ranges cleanly', () => {
    expect(satisfiesCoreSemverRange('0.81.0', '>=0.55.0')).toBe(true);
    expect(satisfiesCoreSemverRange('0.54.3', '>=0.55.0')).toBe(false);
    expect(satisfiesCoreSemverRange('0.81.2', '^0.81.0')).toBe(true);
    expect(satisfiesCoreSemverRange('0.82.0', '^0.81.0')).toBe(false);
    expect(satisfiesCoreSemverRange('0.0.0', '>=0.55.0')).toBe(true);
  });
});
