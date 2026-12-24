/**
 * Regression gate (#6497): for every model a cookbook app can offer, the
 * generated new-record form neither shows nor sends a field the server refuses.
 *
 * The form's fields and payload come from the published manifests through the
 * code the screens run; the verdict comes from `prepareWriteInput`, the check
 * every generated create route makes on the body.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  prepareWriteInput,
  type SmartObjectManifest,
} from '@happyvertical/smrt-core';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildWebCollectionDefinition,
  selectWebCollectionEntries,
} from '../../../core/src/vite-plugin/web-collections.js';
import { editPayload } from '../../../smrt-svelte/src/components/screens/edit-payload.js';
import { deriveScreenFields } from '../../../smrt-svelte/src/components/screens/fields.js';
import { isCalculatedTotal } from '../../../smrt-svelte/src/components/screens/roles.js';
import type {
  ScreenCollectionDefinition,
  ScreenField,
} from '../../../smrt-svelte/src/components/screens/types.js';
import { draftForCreate } from '../../../smrt-svelte/src/components/screens/values.js';

const packagesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../..',
);
const offered: ScreenCollectionDefinition[] = [];

/** Something typed into every box, so a refused field cannot hide as blank. */
function typed(field: ScreenField): string | boolean {
  switch (field.kind) {
    case 'boolean':
      return true;
    case 'integer':
    case 'decimal':
    case 'money':
      return '1';
    case 'date':
      return '2026-01-02';
    case 'datetime':
      return '2026-01-02T03:04';
    case 'json':
      return '{}';
    case 'select':
      return field.options?.find(Boolean) ?? '';
    default:
      return 'typed';
  }
}

beforeAll(async () => {
  const { devDependencies } = JSON.parse(
    readFileSync(path.join(packagesDir, 'bundle-gate/package.json'), 'utf8'),
  ) as { devDependencies: Record<string, string> };
  for (const directory of readdirSync(packagesDir)) {
    if (!existsSync(path.join(packagesDir, directory, 'src/recipes.ts')))
      continue;
    const { name } = JSON.parse(
      readFileSync(path.join(packagesDir, directory, 'package.json'), 'utf8'),
    ) as { name: string };
    if (name === '@happyvertical/smrt-scanner') continue;
    expect(devDependencies, `${name} has recipes`).toHaveProperty([name]);
    await import(/* @vite-ignore */ name);
    const manifest = JSON.parse(
      readFileSync(
        path.join(packagesDir, directory, 'dist/manifest.json'),
        'utf8',
      ),
    ) as SmartObjectManifest;
    // Each subtype has its own page, so describe each on its own.
    for (const object of Object.values(manifest.objects)) {
      const [entry] = selectWebCollectionEntries({
        ...manifest,
        objects: { [object.qualifiedName ?? object.className]: object },
      });
      if (entry?.actions.includes('create'))
        offered.push(
          buildWebCollectionDefinition(
            entry,
            manifest,
          ) as ScreenCollectionDefinition,
        );
    }
  }
});

function form(definition: ScreenCollectionDefinition) {
  return deriveScreenFields(definition, null, { mode: 'edit' });
}

describe('new-record forms of every model a cookbook app can offer', () => {
  it('covers the money records', () => {
    expect(offered.length).toBeGreaterThan(50);
    const refs = offered.map((definition) => definition.objectRef);
    for (const name of ['Invoice', 'Payment', 'WholesaleOrder', 'Estimate'])
      expect(refs).toContain(`@happyvertical/smrt-commerce:${name}`);
  });

  it('sends nothing the server refuses', () => {
    const refused: string[] = [];
    for (const definition of offered) {
      const fields = form(definition);
      for (const fill of [false, true]) {
        const draft = draftForCreate(fields, null, {});
        if (fill) for (const field of fields) draft[field.name] = typed(field);
        const { values } = editPayload({ definition, fields, draft });
        try {
          prepareWriteInput(definition.objectRef, values);
        } catch (error) {
          refused.push(`${definition.objectRef}: ${(error as Error).message}`);
        }
      }
    }
    expect(refused).toEqual([]);
  });

  it('shows a refused field only as a calculated total', () => {
    const shown = offered.flatMap((definition) =>
      form(definition)
        .filter(
          (field) => field.definition.readonly && !isCalculatedTotal(field),
        )
        .map((field) => `${definition.objectRef}.${field.name}`),
    );
    expect(shown).toEqual([]);
  });

  it('shows no internal bookkeeping', () => {
    const shown = offered.flatMap((definition) =>
      form(definition)
        .filter((field) => /Json$|Hash$|SnapshotId$/.test(field.name))
        .map((field) => `${definition.objectRef}.${field.name}`),
    );
    // The workflow itself, which the person supplies.
    expect(shown).toEqual([
      '@happyvertical/smrt-video:VideoWorkflow.workflowJson',
    ]);
  });
});
