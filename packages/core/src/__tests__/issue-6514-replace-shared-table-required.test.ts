/**
 * #6514: a run-time replacement (`replaces: true`) of a shared-table model
 * keeps the requiredness of the fields that model inherits.
 *
 * A package's shared-table child reaches the registry in two steps. Its
 * decorators register it, and tenant scoping in `optional` mode adds a tenant
 * field with `required: false`. Its manifest then merges in, and records what
 * the base declares (`required: true` with a reason) under `_meta` only. The
 * two places now disagree; the one inheritance rule resolves the field as
 * required. A replacement copies its provider's fields, so it must copy that
 * resolved requiredness. Before the fix it copied the top-level `false`, and
 * core's own guard then refused the replacement for loosening a field nobody
 * restated. `@happyvertical/smrt-commerce:Order` is the shipped case.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { field } from '../decorators/index.js';
import { SmrtObject } from '../object.js';
import { ObjectRegistry, smrt } from '../registry.js';
import { registerRuntimeModel, runtimeModelEntry } from '../runtime-model.js';
import { snapshotObjectRegistryState } from '../test-utils.js';

const PACKAGE = '@test6514/documents';
const STATED = ['required', 'requiredFor'];
const tenantField = {
  type: 'text' as const,
  required: true,
  _meta: {
    required: true,
    requiredFor: 'tenant-scope',
    __statedOptions: STATED,
  },
};

/**
 * Register a shared-table base and child the way a built package does:
 * decorators first, then the child's manifest entry. Returns the child's
 * qualified name.
 */
function registerPackageDocuments(): string {
  const Base = class Document6514 extends SmrtObject {};
  field({ required: true, requiredFor: 'tenant-scope' })(
    Base.prototype,
    'tenantId',
  );
  field({ required: true, requiredFor: 'identity' })(Base.prototype, 'code');
  field({ required: true })(Base.prototype, 'title');
  smrt({
    packageName: PACKAGE,
    tableStrategy: 'sti',
    tableName: 'rt6514_documents',
    tenantScoped: { mode: 'optional' },
  })(Base);

  const Child = class Order6514 extends Base {};
  field()(Child.prototype, 'reference');
  smrt({ packageName: PACKAGE, tenantScoped: { mode: 'optional' } })(Child);
  const child = ObjectRegistry.getClassByConstructor(Child)!.qualifiedName!;

  ObjectRegistry.registerFromManifest(
    child,
    {
      className: 'Order6514',
      name: 'order6514',
      collection: 'order6514s',
      filePath: '/test/6514/Order6514.ts',
      extends: 'Document6514',
      packageName: PACKAGE,
      fields: {
        tenantId: tenantField,
        reference: { type: 'text' },
      },
      decoratorConfig: {
        tableStrategy: 'sti',
        tableName: 'rt6514_documents',
        tenantScoped: { mode: 'optional' },
      },
      methods: {},
      schema: {
        tableName: 'rt6514_documents',
        ddl: '',
        columns: {},
        indexes: [],
        version: '',
      },
    } as never,
    PACKAGE,
  );
  return child;
}

describe('#6514 replacing a shared-table model keeps inherited requiredness', () => {
  let restore: () => void;
  let provider: string;
  beforeEach(() => {
    restore = snapshotObjectRegistryState();
    provider = registerPackageDocuments();
  });
  afterEach(() => restore());

  const replacement = (fields: Record<string, any> = {}) => ({
    name: 'Order6514',
    packageName: '@test6514/app',
    extends: provider,
    replaces: true,
    fields,
  });

  it('registers the provider as a built package leaves it', async () => {
    // The fixture is only worth anything while it holds the shipped shape.
    const record = ObjectRegistry.getClass(provider)!.fields.get('tenantId')!;
    expect(record.required).toBe(false);
    expect(record._meta?.required).toBe(true);
    expect(ObjectRegistry.getSTIBase(provider)).not.toBe(provider);
    const resolved = await ObjectRegistry.getAllFields(provider);
    expect(resolved.get('tenantId')?.required).toBe(true);
  });

  it('keeps the inherited required field, and its reason, with nothing restated', async () => {
    const entry = runtimeModelEntry(replacement({ loyalty: { type: 'text' } }));
    expect(entry.fields.tenantId.required).toBe(true);
    expect(entry.fields.tenantId._meta?.required).toBe(true);
    expect(entry.fields.tenantId._meta?.requiredFor).toBe('tenant-scope');
    expect(entry.fields.reference.required).toBe(false);
    expect(entry.fields.loyalty.required).toBe(false);

    const name = registerRuntimeModel(
      replacement({ loyalty: { type: 'text' } }),
    );
    const fields = await ObjectRegistry.getAllFields(name);
    expect(fields.get('tenantId')?.required).toBe(true);
    expect(fields.get('tenantId')?._meta?.requiredFor).toBe('tenant-scope');
    expect(fields.get('code')?.required).toBe(true);
    expect(fields.has('loyalty')).toBe(true);
  });

  it('leaves the shared table as it was', () => {
    const table = () =>
      ObjectRegistry.getAllSchemasAsDefinitions({
        tables: ['rt6514_documents'],
      }).rt6514_documents;
    const before = table();
    const entry = runtimeModelEntry(replacement());
    // A shared table holds every member's rows, so no member's field is
    // NOT NULL there; the replacement's entry agrees with the table.
    expect(entry.schema?.columns.tenant_id).toEqual(before.columns.tenant_id);
    registerRuntimeModel(replacement());
    expect(table().columns).toEqual(before.columns);
  });

  it('a restated field that does not state required keeps it', () => {
    const entry = runtimeModelEntry(
      replacement({ tenantId: { type: 'text', description: 'Our shop' } }),
    );
    expect(entry.fields.tenantId.required).toBe(true);
    expect(entry.fields.tenantId._meta?.requiredFor).toBe('tenant-scope');
    expect(entry.fields.tenantId.description).toBe('Our shop');
  });

  it('still refuses a replacement that makes the field optional', () => {
    const attempt = () =>
      runtimeModelEntry(
        replacement({ tenantId: { type: 'text', required: false } }),
      );
    expect(attempt).toThrow(
      /Order6514\.tenantId cannot be made optional.*tenant-scope/,
    );
    expect(attempt).toThrow(
      expect.objectContaining({ code: 'CONFIG_REQUIRED_FIELD_LOOSENED' }),
    );
  });
});
