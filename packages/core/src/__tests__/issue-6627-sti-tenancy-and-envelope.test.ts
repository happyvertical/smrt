/**
 * Issue #6627: deterministic STI `@TenantScoped` inheritance in
 * `ManifestGenerator` and `ObjectRegistry`, plus `toTransportErrorEnvelope`
 * normalization tests.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { field } from '../decorators/index.js';
import { toTransportErrorEnvelope } from '../generators/typed-http-error.js';
import { SmrtObject } from '../object.js';
import { ObjectRegistry, smrt } from '../registry.js';
import { ManifestGenerator } from '../scanner/manifest-generator.js';
import type { ScanResult } from '../scanner/types.js';
import { snapshotObjectRegistryState } from '../test-utils.js';

describe('Deterministic STI @TenantScoped inheritance & transport error envelope (#6627)', () => {
  let restore: () => void;

  beforeEach(() => {
    restore = snapshotObjectRegistryState();
  });

  afterEach(() => {
    restore();
  });

  it('inherits tenantScoped onto STI subclasses in ManifestGenerator and rejects tenantScoped: false under a scoped STI base', () => {
    const scanResults: ScanResult[] = [
      {
        filePath: 'src/models.ts',
        errors: [],
        objects: [
          {
            name: 'scopedproduct',
            className: 'ScopedProduct',
            collection: 'scopedproducts',
            filePath: 'src/models.ts',
            fields: {
              tenantId: { type: 'text', required: false },
              name: { type: 'text', required: false },
            },
            methods: {},
            decoratorConfig: {
              tableStrategy: 'sti',
              tenantScoped: { mode: 'optional', field: 'tenantId' },
            },
          },
          {
            name: 'scopedassembly',
            className: 'ScopedAssembly',
            collection: 'scopedassemblies',
            extends: 'ScopedProduct',
            filePath: 'src/models.ts',
            fields: {
              partReference: { type: 'text', required: false },
            },
            methods: {},
            decoratorConfig: {},
          },
        ],
      },
    ];

    const manifest = new ManifestGenerator().generateManifest(scanResults, {
      packageName: '@fixture/mfg',
    });

    expect(
      manifest.objects['@fixture/mfg:ScopedAssembly'].decoratorConfig
        .tenantScoped,
    ).toEqual({
      mode: 'optional',
      field: 'tenantId',
    });

    const invalidResults: ScanResult[] = structuredClone(scanResults);
    invalidResults[0].objects[1].decoratorConfig = { tenantScoped: false };

    expect(() =>
      new ManifestGenerator().generateManifest(invalidResults, {
        packageName: '@fixture/mfg',
      }),
    ).toThrow(/mixed tenancy/);

    const threeLevelInvalid: ScanResult[] = [
      {
        filePath: 'src/models.ts',
        errors: [],
        objects: [
          ...structuredClone(scanResults[0].objects).map((obj, idx) =>
            idx === 1
              ? { ...obj, decoratorConfig: { tenantScoped: false } }
              : obj,
          ),
          {
            name: 'scopedleaf',
            className: 'ScopedLeaf',
            collection: 'scopedleaves',
            extends: 'ScopedAssembly',
            filePath: 'src/models.ts',
            fields: {},
            methods: {},
            decoratorConfig: {},
          },
        ],
      },
    ];

    expect(() =>
      new ManifestGenerator().generateManifest(threeLevelInvalid, {
        packageName: '@fixture/mfg',
      }),
    ).toThrow(/mixed tenancy/);

    // A scoped STI root extending an unscoped non-STI base must NOT throw
    // mixed-tenancy on STI descendants.
    const validUnderNonStiParent: ScanResult[] = [
      {
        filePath: 'src/models.ts',
        errors: [],
        objects: [
          {
            name: 'unscopedparent',
            className: 'UnscopedParent',
            collection: 'unscopedparents',
            filePath: 'src/models.ts',
            fields: {},
            methods: {},
            decoratorConfig: { tenantScoped: false },
          },
          {
            name: 'scopedstiroot',
            className: 'ScopedStiRoot',
            collection: 'scopedstiroots',
            extends: 'UnscopedParent',
            filePath: 'src/models.ts',
            fields: {},
            methods: {},
            decoratorConfig: {
              tableStrategy: 'sti',
              tenantScoped: { mode: 'required', field: 'tenantId' },
            },
          },
          {
            name: 'scopedstileaf',
            className: 'ScopedStiLeaf',
            collection: 'scopedstileaves',
            extends: 'ScopedStiRoot',
            filePath: 'src/models.ts',
            fields: {},
            methods: {},
            decoratorConfig: {},
          },
        ],
      },
    ];
    const inheritedFromRoot = new ManifestGenerator().generateManifest(
      validUnderNonStiParent,
      { packageName: '@fixture/mfg' },
    );
    expect(
      inheritedFromRoot.objects['@fixture/mfg:ScopedStiLeaf'].decoratorConfig
        .tenantScoped,
    ).toEqual({ mode: 'required', field: 'tenantId' });
  });

  it('inherits tenantScopedConfig across STI subclasses in ObjectRegistry and rejects explicit opt-out', () => {
    @smrt({ tableStrategy: 'sti', tenantScoped: { mode: 'optional' } })
    class StiScopedBase extends SmrtObject {
      @field({ type: 'text' })
      title: string = '';
    }

    @smrt()
    class StiScopedChild extends StiScopedBase {
      @field({ type: 'integer' })
      minutes: number = 0;
    }

    expect(ObjectRegistry.isTenantScoped('StiScopedBase')).toBe(true);
    expect(ObjectRegistry.isTenantScoped('StiScopedChild')).toBe(true);
    expect(ObjectRegistry.getTenantScopedConfig('StiScopedChild')?.mode).toBe(
      'optional',
    );

    @smrt({ tenantScoped: false })
    class StiOptOutChild extends StiScopedBase {}

    @smrt()
    class StiLeafUnderOptOut extends StiOptOutChild {}

    expect(() =>
      ObjectRegistry.getTenantScopedConfig(StiOptOutChild.name),
    ).toThrow(/cannot set(?: or inherit)? tenantScoped: false/);
    expect(() =>
      ObjectRegistry.getTenantScopedConfig(StiLeafUnderOptOut.name),
    ).toThrow(/cannot set(?: or inherit)? tenantScoped: false/);

    // A manifest-registered non-STI ancestor with `tenantScoped: false` above
    // a scoped STI root must not poison the STI root's descendants.
    ObjectRegistry.registerFromManifest(
      '@fixture/mfg:UnscopedNonStiBase',
      {
        name: 'unscopednonstibase',
        className: 'UnscopedNonStiBase',
        collection: 'unscopednonstibases',
        filePath: 'src/models.ts',
        fields: {},
        methods: {},
        decoratorConfig: { tenantScoped: false },
      },
      '@fixture/mfg',
    );
    ObjectRegistry.registerFromManifest(
      '@fixture/mfg:ScopedStiRoot',
      {
        name: 'scopedstiroot',
        className: 'ScopedStiRoot',
        collection: 'scopedstiroots',
        extends: '@fixture/mfg:UnscopedNonStiBase',
        filePath: 'src/models.ts',
        fields: {},
        methods: {},
        decoratorConfig: {
          tableStrategy: 'sti',
          tenantScoped: { mode: 'required', field: 'tenantId' },
        },
      },
      '@fixture/mfg',
    );
    ObjectRegistry.registerFromManifest(
      '@fixture/mfg:ScopedStiLeaf',
      {
        name: 'scopedstileaf',
        className: 'ScopedStiLeaf',
        collection: 'scopedstiroots',
        extends: '@fixture/mfg:ScopedStiRoot',
        filePath: 'src/models.ts',
        fields: {},
        methods: {},
        decoratorConfig: { tableStrategy: 'sti' },
      },
      '@fixture/mfg',
    );
    expect(
      ObjectRegistry.getTenantScopedConfig('@fixture/mfg:ScopedStiLeaf')?.mode,
    ).toBe('required');
  });

  it('normalizes tenancy, typed 4xx/404, and opaque 5xx errors in toTransportErrorEnvelope', () => {
    expect(
      toTransportErrorEnvelope(
        Object.assign(new Error('Missing tenant'), {
          code: 'TENANT_CONTEXT_REQUIRED',
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'TENANT_CONTEXT_REQUIRED',
      message: 'Tenant context required.',
      status: 403,
    });

    expect(
      toTransportErrorEnvelope(
        Object.assign(new Error('Foreign tenant row'), {
          code: 'TENANT_ISOLATION_VIOLATION',
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'permission_denied',
      message: 'Permission denied.',
      status: 403,
    });

    expect(
      toTransportErrorEnvelope(
        Object.assign(new Error('Event not found'), {
          code: 'not_found',
          status: 404,
          publicMessage: 'Event not found',
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'not_found',
      message: 'Event not found',
      status: 404,
    });

    // Untyped or typed 5xx internal errors must stay opaque 500s (never
    // inferred as 404 or leaking raw/publicMessage strings).
    expect(
      toTransportErrorEnvelope(new Error('Secret upstream socket not found')),
    ).toEqual({
      ok: false,
      code: 'internal_error',
      message: 'Internal server error.',
      status: 500,
    });

    expect(
      toTransportErrorEnvelope(
        Object.assign(new Error('DB crash'), {
          code: 'DB_POOL_EXHAUSTED',
          status: 503,
          publicMessage: 'Sensitive internal 503 detail',
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'internal_error',
      message: 'Internal server error.',
      status: 503,
    });
  });
});
