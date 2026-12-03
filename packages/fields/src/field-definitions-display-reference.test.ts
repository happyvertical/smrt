import { readFileSync } from 'node:fs';
import { ObjectRegistry } from '@happyvertical/smrt-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { StockLevel } from '../../inventory/src/models/StockLevel.js';
import { StockMovement } from '../../inventory/src/models/StockMovement.js';
import { Sku } from '../../products/src/lib/models/Sku.js';
import type { FieldPolicyCollection } from './collections/FieldPolicyCollection.js';
import {
  getObjectFieldMap,
  type RegisteredFieldInfo,
} from './field-definitions.js';
import { resolveFieldPolicyLayers } from './policy.js';
import { buildFieldPolicySettingsCatalog } from './settings-catalog.js';
import type { FieldPolicyAuditSnapshot } from './types.js';

type Fields = Record<string, RegisteredFieldInfo>;
type Manifest = Parameters<typeof ObjectRegistry.registerFromManifest>[1];
const packageName = '@test/smrt-fields-display-reference';
let sequence = 0;

function register(fields: Fields, display?: unknown): string {
  const className = `DisplayReferenceFixture${++sequence}`;
  const objectRef = `${packageName}:${className}` as const;
  ObjectRegistry.registerFromManifest(
    className,
    {
      name: className.toLowerCase(),
      className,
      qualifiedName: objectRef,
      packageName,
      filePath: '',
      collection: '',
      fields,
      methods: {},
      // Deliberately malformed variants exercise the public metadata boundary.
      decoratorConfig: {
        visibility: 'internal',
        api: false,
        cli: false,
        mcp: false,
        display: display as NonNullable<Manifest['decoratorConfig']>['display'],
      },
    },
    packageName,
  );
  return objectRef;
}

function fixture(
  options: {
    edge?:
      | RegisteredFieldInfo
      | null
      | ((target: string) => RegisteredFieldInfo);
    extraFields?: Fields;
    references?: (target: string) => unknown;
    targetFields?: Fields;
  } = {},
) {
  const target = register(options.targetFields ?? { name: { type: 'text' } });
  const edge =
    typeof options.edge === 'function'
      ? options.edge(target)
      : options.edge === undefined
        ? { type: 'text' as const }
        : options.edge;
  const objectRef = register(
    { ...(edge ? { skuId: edge } : {}), ...options.extraFields },
    {
      label: { via: 'skuId', field: 'name', fallback: 'Raw fallback' },
      references: options.references
        ? options.references(target)
        : { skuId: target },
    },
  );
  return { objectRef, target };
}

// Actual source classes/metadata, not a fabricated relationship or record load.
// Keep imports reachable even when TS would otherwise erase unused constructors.
const stockModels = [
  { model: StockLevel, objectRef: '@happyvertical/smrt-inventory:StockLevel' },
  {
    model: StockMovement,
    objectRef: '@happyvertical/smrt-inventory:StockMovement',
  },
];
const skuModel = Sku;

beforeAll(async () => {
  // Deep source imports bypass the packages' registration shims. Use their
  // published metadata, owned by Fields#test -> Inventory#build -> Products#build.
  for (const [directory, expectedPackage] of [
    ['products', '@happyvertical/smrt-products'],
    ['inventory', '@happyvertical/smrt-inventory'],
  ] as const) {
    const packageUrl = new URL(
      `../../${directory}/package.json`,
      import.meta.url,
    );
    const owner: {
      name: string;
      exports: { './manifest.json'?: string };
    } = JSON.parse(readFileSync(packageUrl, 'utf8'));
    expect(owner.name).toBe(expectedPackage);
    const target = owner.exports['./manifest.json'];
    if (typeof target !== 'string' || !target.startsWith('./'))
      throw new Error(
        `Missing public JSON manifest export for ${expectedPackage}`,
      );
    const manifestUrl = new URL(target, packageUrl);
    expect(manifestUrl.protocol).toBe('file:');
    expect(
      manifestUrl.pathname.startsWith(new URL('./dist/', packageUrl).pathname),
    ).toBe(true);
    expect(manifestUrl.pathname.endsWith('/manifest.json')).toBe(true);
    const metadata: { packageName?: string; artifactPurpose?: string } =
      JSON.parse(readFileSync(manifestUrl, 'utf8'));
    expect(metadata.packageName).toBe(expectedPackage);
    expect(metadata.artifactPurpose).not.toBe('test');
    expect(ObjectRegistry.registerPackageManifest(manifestUrl)).toMatchObject({
      loaded: true,
      packageName: expectedPackage,
    });
  }
  expect(ObjectRegistry.getClassByConstructor(skuModel)?.qualifiedName).toBe(
    '@happyvertical/smrt-products:Sku',
  );
  const skuFields = await ObjectRegistry.getAllFields(
    '@happyvertical/smrt-products:Sku',
  );
  expect(skuFields.get('name')?.type).toBe('text');
  for (const { model, objectRef } of stockModels)
    expect(ObjectRegistry.getClassByConstructor(model)?.qualifiedName).toBe(
      objectRef,
    );
});

// This worker's registry survives files. Do not leave intentionally malformed
// metadata fixtures behind; the shared manifest setup rehydrates the next file.
afterAll(() => ObjectRegistry.clear());

describe('read-only display references in field definitions', () => {
  it.each(
    stockModels,
  )('enumerates actual $objectRef TEXT skuId metadata without changing it', async ({
    model,
    objectRef,
  }) => {
    expect(model).toBeDefined();
    expect(skuModel).toBeDefined();
    const before = await ObjectRegistry.getAllFields(objectRef);
    const display = structuredClone(
      ObjectRegistry.getConfig(objectRef).display,
    );
    expect(before.get('skuId')?.type).toBe('text');
    expect(display?.references).toEqual({
      skuId: '@happyvertical/smrt-products:Sku',
    });
    const fields = await getObjectFieldMap(objectRef);
    expect(
      (
        await ObjectRegistry.getAllFields('@happyvertical/smrt-products:Sku')
      ).get('name')?.type,
    ).toBe('text');
    expect(fields.get('displayLabel')).toEqual({
      type: 'text',
      labelKey: 'fields.synthetic.displayLabel.label',
      readonly: true,
      ui: { basic: true },
    });
    expect(fields.get('skuId')).toEqual(before.get('skuId'));
    expect(fields.get('tenantId')).toEqual(before.get('tenantId'));
    expect(await ObjectRegistry.getAllFields(objectRef)).toEqual(before);
    expect(ObjectRegistry.getConfig(objectRef).display).toEqual(display);
    expect(display?.label).toMatchObject({ fallback: 'Unknown item' });
    const code = resolveFieldPolicyLayers(objectRef, fields, []).fields
      .displayLabel;
    expect(code.readOnly).toBe(true);
    expect(code.labelKey).toBe('fields.synthetic.displayLabel.label');
    const user = resolveFieldPolicyLayers(objectRef, fields, [
      {
        layer: 'user',
        rows: new Map([
          [
            'displayLabel',
            {
              fieldName: 'displayLabel',
              label: 'Display label',
            },
          ],
        ]),
      },
    ]).fields.displayLabel;
    expect(user.label).toBe('Display label');
    expect(user.labelKey).toBeUndefined();
    expect(user.readOnly).toBe(true);
  });

  it('allows the actual stock models through the public settings builder with a capability-only DI audit', async () => {
    const audit: FieldPolicyAuditSnapshot = {
      caller: {
        tenantId: 'tenant-metadata',
        userId: 'user-metadata',
        canManageOrg: true,
        canPersonalize: true,
      },
      appRows: [],
      orgRows: [],
      inheritedOrgKeys: {},
      userOverrideCounts: {},
      driftRows: [],
      policies: {},
    };
    const policyAudit = vi.fn(async () => audit);
    const catalog = await buildFieldPolicySettingsCatalog({
      collection: { policyAudit } as unknown as FieldPolicyCollection,
      objectRefs: stockModels.map(({ objectRef }) => objectRef),
      pageSize: 100,
    });
    expect(
      catalog.page.items.filter((item) => item.fieldName === 'displayLabel'),
    ).toHaveLength(2);
    expect(catalog.audit.caller).toEqual(audit.caller);
    expect(policyAudit).toHaveBeenNthCalledWith(1, { summaryOnly: true });
    // No DB/executor or authenticated host is used: this proves metadata only.
  });

  it.each([
    'foreignKey',
    'crossPackageRef',
  ] as const)('preserves the existing %s public resolver path', async (type) => {
    const { objectRef } = fixture({
      edge: (target) => ({ type, related: target }),
      references: () => undefined,
    });
    expect(
      (await getObjectFieldMap(objectRef)).get('displayLabel')?.readonly,
    ).toBe(true);
  });

  it('retains the existing persisted numeric target-label contract', async () => {
    const { objectRef } = fixture({
      targetFields: { name: { type: 'integer' } },
    });
    expect((await getObjectFieldMap(objectRef)).get('displayLabel')?.type).toBe(
      'text',
    );
  });

  it.each([
    ['unconfigured text', () => undefined],
    [
      'unqualified target',
      (target: string) => ({ skuId: target.split(':')[1] }),
    ],
    ['unknown qualified target', () => ({ skuId: '@unknown/display:Sku' })],
    ['malformed target', () => ({ skuId: ':' })],
    ['empty target', () => ({ skuId: '' })],
    [
      'non-string target',
      () => ({ skuId: { target: '@unknown/display:Sku' } }),
    ],
    ['null references', () => null],
    [
      'inherited-only entry',
      (target: string) => Object.create({ skuId: target }),
    ],
  ] as const)('rejects %s without guessing a text relationship', async (_name, references) => {
    const { objectRef } = fixture({ references });
    await expect(getObjectFieldMap(objectRef)).rejects.toThrow(/display label/);
  });

  it('does not accept text.related as an unconfigured display reference', async () => {
    const { objectRef } = fixture({
      edge: (target) => ({ type: 'text', related: target }),
      references: () => undefined,
    });
    await expect(getObjectFieldMap(objectRef)).rejects.toThrow(/display label/);
  });

  it.each([
    null,
    { type: 'integer' as const },
  ])('rejects a missing or non-text/non-reference source edge', async (edge) => {
    await expect(
      getObjectFieldMap(fixture({ edge }).objectRef),
    ).rejects.toThrow(/display label/);
  });

  const restrictions = [
    { sensitive: true },
    { _meta: { sensitive: true } },
    { transient: true },
    { _meta: { transient: true } },
    { readPermission: 'records.private' },
    { _meta: { readPermission: 'records.private' } },
  ];
  it.each(
    restrictions,
  )('rejects restricted explicit source metadata %j', async (restriction) => {
    const { objectRef } = fixture({ edge: { type: 'text', ...restriction } });
    await expect(getObjectFieldMap(objectRef)).rejects.toThrow(/display label/);
  });
  it.each(
    restrictions,
  )('rejects restricted target-label metadata %j', async (restriction) => {
    const { objectRef } = fixture({
      targetFields: { name: { type: 'text', ...restriction } },
    });
    await expect(getObjectFieldMap(objectRef)).rejects.toThrow(/display label/);
  });
  it.each([
    'json',
    'foreignKey',
    'crossPackageRef',
    'oneToMany',
    'manyToMany',
    'meta',
  ] as const)('rejects a %s target-label field', async (type) => {
    const { objectRef } = fixture({ targetFields: { name: { type } } });
    await expect(getObjectFieldMap(objectRef)).rejects.toThrow(/display label/);
  });
  it('rejects a missing target-label field', async () => {
    await expect(
      getObjectFieldMap(fixture({ targetFields: {} }).objectRef),
    ).rejects.toThrow(/display label/);
  });
  it.each([
    'displayLabel',
    'display_label',
  ])('rejects the reserved real field %s', async (reserved) => {
    await expect(
      getObjectFieldMap(
        fixture({ extraFields: { [reserved]: { type: 'text' } } }).objectRef,
      ),
    ).rejects.toThrow();
  });
});
