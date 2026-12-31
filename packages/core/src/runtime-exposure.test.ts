import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SmrtCollection } from './collection.js';
import { MCPGenerator } from './generators/mcp.js';
import { APIGenerator } from './generators/rest.js';
import { SmrtObject } from './object.js';
import { ObjectRegistry } from './registry.js';
import {
  filterRuntimeExposure,
  isRuntimeModelEnabled,
  notifyRuntimeExposureChanged,
  setRuntimeExposureGate,
  subscribeRuntimeExposure,
} from './runtime-exposure.js';
import { snapshotObjectRegistryState } from './test-utils.js';
import { getTestDatabase } from './testing/database.js';

const databaseType = process.env.SMRT_TEST_PGLITE === '1' ? 'pglite' : 'sqlite';

const CUSTOMER = '@fixture/customers:Customer';
const ESTIMATE = '@fixture/estimates:Estimate';
let restore: () => void;
let db: DatabaseInterface | undefined;

beforeEach(() => {
  restore = snapshotObjectRegistryState();
  ObjectRegistry.clear();
});
afterEach(async () => {
  setRuntimeExposureGate(undefined);
  await db?.close?.();
  db = undefined;
  restore();
});

function register() {
  class Customer extends SmrtObject {
    title = '';
  }
  class Estimate extends SmrtObject {
    title = '';
  }
  class Customers extends SmrtCollection<Customer> {
    static readonly _itemClass = Customer;
  }
  class Estimates extends SmrtCollection<Estimate> {
    static readonly _itemClass = Estimate;
  }
  for (const [ctor, pkg, table] of [
    [Customer, '@fixture/customers', 'gate_customers'],
    [Estimate, '@fixture/estimates', 'gate_estimates'],
  ] as const) {
    ObjectRegistry.register(ctor, {
      packageName: pkg,
      tableName: table,
      api: { public: true },
      mcp: { include: ['list', 'get'] },
    });
  }
  ObjectRegistry.registerCollection(CUSTOMER, Customers);
  ObjectRegistry.registerCollection(ESTIMATE, Estimates);
}

describe('application-owned runtime exposure', () => {
  it('fails closed when the app cannot read policy and leaves tenant resolution to the app', () => {
    let readable = true;
    setRuntimeExposureGate({
      isEnabled: (model, context) => {
        if (!readable) throw new Error('private policy read failure');
        return context.tenantId === 'a' && model.qualifiedName === CUSTOMER;
      },
    });
    expect(isRuntimeModelEnabled(CUSTOMER, { surface: 'rest' })).toBe(false);
    expect(
      isRuntimeModelEnabled(CUSTOMER, { surface: 'rest', tenantId: 'b' }),
    ).toBe(false);
    expect(
      isRuntimeModelEnabled(CUSTOMER, { surface: 'rest', tenantId: 'a' }),
    ).toBe(true);
    readable = false;
    expect(
      isRuntimeModelEnabled(CUSTOMER, { surface: 'rest', tenantId: 'a' }),
    ).toBe(false);
  });

  it('filters the declared superset without mutation and broadcasts invalidation', () => {
    setRuntimeExposureGate({
      isEnabled: (model) => model.qualifiedName === CUSTOMER,
    });
    const definitions = [{ objectRef: CUSTOMER }, { objectRef: ESTIMATE }];
    expect(
      filterRuntimeExposure(definitions, (def) => def.objectRef, {
        surface: 'screen',
        tenantId: 'a',
      }),
    ).toEqual([definitions[0]]);
    expect(definitions).toHaveLength(2);
    const changed = vi.fn();
    const unsubscribe = subscribeRuntimeExposure(changed);
    notifyRuntimeExposureChanged();
    expect(changed).toHaveBeenCalledOnce();
    unsubscribe();
    notifyRuntimeExposureChanged();
    expect(changed).toHaveBeenCalledOnce();
  });

  it(`${databaseType}: disabled 404/absent/refused -> enable 200/tools -> disable, with isolated tenants and no regeneration`, async () => {
    register();
    db = await getTestDatabase({ type: databaseType, url: ':memory:' });
    let readable = true;
    const visibleTenants = new Set(['b']);
    setRuntimeExposureGate({
      isEnabled: (model, context) =>
        readable &&
        model.qualifiedName === ESTIMATE &&
        visibleTenants.has(context.tenantId ?? ''),
    });
    const api = (tenantId: string) =>
      new APIGenerator(
        { basePath: '/api' },
        { db, tenantId },
      ).generateHandler();
    const request = () => new Request('http://fixture/api/estimates');
    const mcpA = new MCPGenerator(
      { classNames: [ESTIMATE] },
      { db, tenantId: 'a', user: { id: 'owner-a' } },
    );
    const mcpB = new MCPGenerator(
      { classNames: [ESTIMATE] },
      { db, tenantId: 'b', user: { id: 'owner-b' } },
    );
    const superset = await mcpA.generateToolDefinitions();
    expect(superset.map((tool) => tool.name)).toContain('estimate_list');
    expect((await api('a')(request())).status).toBe(404);
    expect(await mcpA.generateTools()).toEqual([]);
    expect(
      (
        await mcpA.handleToolCall({
          method: 'tools/call',
          params: { name: 'estimate_list', arguments: {} },
        })
      ).isError,
    ).toBe(true);
    expect((await api('b')(request())).status).toBe(200);
    expect((await mcpB.generateTools()).map((tool) => tool.name)).toContain(
      'estimate_list',
    );
    const changed = vi.fn();
    const unsubscribe = mcpA.onToolsListChanged(changed);
    visibleTenants.add('a');
    notifyRuntimeExposureChanged();
    expect(changed).toHaveBeenCalledOnce();
    expect((await api('a')(request())).status).toBe(200);
    expect((await mcpA.generateTools()).map((tool) => tool.name)).toContain(
      'estimate_list',
    );
    expect(
      (
        await mcpA.handleToolCall({
          method: 'tools/call',
          params: { name: 'estimate_list', arguments: {} },
        })
      ).isError,
    ).not.toBe(true);
    visibleTenants.delete('a');
    notifyRuntimeExposureChanged();
    expect(changed).toHaveBeenCalledTimes(2);
    expect((await api('a')(request())).status).toBe(404);
    expect(await mcpA.generateTools()).toEqual([]);
    readable = false;
    expect((await api('b')(request())).status).toBe(404);
    expect(await mcpB.generateTools()).toEqual([]);
    expect(await mcpA.generateToolDefinitions()).toEqual(superset);
    unsubscribe();
  });

  it('non-opted-in app retains REST and MCP behavior', async () => {
    register();
    db = await getTestDatabase({ type: databaseType, url: ':memory:' });
    const api = new APIGenerator(
      { basePath: '/api' },
      { db },
    ).generateHandler();
    expect(
      (await api(new Request('http://fixture/api/estimates'))).status,
    ).toBe(200);
    expect(
      (
        await new MCPGenerator(
          { classNames: [ESTIMATE] },
          { db },
        ).generateTools()
      ).map((tool) => tool.name),
    ).toContain('estimate_list');
  });
});
