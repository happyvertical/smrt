import {
  type createInterceptorContext,
  enterRequestTenantContext,
  GlobalInterceptors,
  getRequestTenantContext,
  type SmrtObject,
} from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  enterTenantContext,
  getCurrentTenant,
  getTenantHierarchyReadScope,
  isSuperAdminBypass,
  isSystemContext,
  registerTenantScopedClass,
  runInLocalTenant,
  runTenantHierarchyReadScope,
  TenantContextError,
  TenantIsolationError,
  withSuperAdminBypass,
  withSystemContext,
  withTenant,
  withTenantGlobalRead,
} from '@happyvertical/smrt-tenancy';

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

const forbiddenError = new Error('A denied operation invoked its callback');

async function expectDenied(
  fn: () => unknown,
  errorType: abstract new (...args: never[]) => Error = Error,
): Promise<void> {
  try {
    await fn();
  } catch (error) {
    if (error === forbiddenError) throw error;
    check(error instanceof errorType, `Unexpected error: ${String(error)}`);
    return;
  }
  throw new Error('Expected operation to be denied');
}

check(typeof process === 'undefined', 'Browser probe found a process polyfill');
check(typeof Buffer === 'undefined', 'Browser probe found a Buffer polyfill');

const tenantId = 'family';
const actor = { datasetId: 'device-dataset', tenantId, userId: 'owner' };
const foreign = { ...actor, tenantId: 'second-family' };
const collection = '@test/local:CatalogItem';

function interceptContext(
  operation: ReturnType<typeof createInterceptorContext>['operation'],
) {
  return { className: collection, operation, timestamp: new Date() };
}

const list = (where?: Record<string, unknown>) =>
  GlobalInterceptors.executeBeforeList(
    collection,
    { where },
    interceptContext('list'),
  );

const forbidden = () => {
  throw forbiddenError;
};

await expectDenied(
  () => runInLocalTenant(actor, forbidden),
  TenantContextError,
);
enableTenancy();
registerTenantScopedClass(collection, {
  mode: 'optional',
  allowSuperAdminBypass: true,
});
await expectDenied(() => list(), TenantContextError);
await expectDenied(
  () => runInLocalTenant({ ...actor, userId: ' ' }, forbidden),
  TenantContextError,
);

let finishOperation!: () => void;
const operationCanClose = new Promise<void>((resolve) => {
  finishOperation = resolve;
});
const active = runInLocalTenant(actor, async () => {
  await operationCanClose;
  const context = getCurrentTenant();
  check(
    context?.tenantId === tenantId && context.userId === actor.userId,
    'Local identity lost across await',
  );
  check(Object.isFrozen(context), 'Local identity is mutable');
  context.permissions.add('admin');
  check(!context.permissions.size, 'Local permissions were installed');
  check(
    !isSystemContext() && !isSuperAdminBypass(),
    'Local operation inherited elevation',
  );
  const where = (await list()).where;
  check(
    where && !Array.isArray(where) && where.tenantId === tenantId,
    'List lacks tenant filter',
  );
  check(
    !getRequestTenantContext(),
    'Local identity escaped into request hooks',
  );
  const row = {} as SmrtObject & { tenantId?: string };
  await GlobalInterceptors.executeBeforeSave(row, interceptContext('save'));
  check(row.tenantId === tenantId, 'Local write did not gain tenant ownership');
  await expectDenied(
    () =>
      GlobalInterceptors.executeBeforeDelete(
        {} as SmrtObject,
        interceptContext('delete'),
      ),
    TenantIsolationError,
  );
  await expectDenied(
    () => list({ tenantId: foreign.tenantId }),
    TenantIsolationError,
  );
});
await expectDenied(
  () => runInLocalTenant(actor, forbidden),
  TenantContextError,
);
await expectDenied(
  () => runInLocalTenant(foreign, forbidden),
  TenantContextError,
);
await expectDenied(() => withSystemContext(forbidden), TenantContextError);
await expectDenied(() => withSuperAdminBypass(forbidden), TenantContextError);
await expectDenied(
  () => withTenant({ tenantId, superAdminBypass: true }, forbidden),
  TenantContextError,
);
await expectDenied(() => enterTenantContext(actor), TenantContextError);
await expectDenied(() => enterRequestTenantContext(actor), TenantContextError);
await expectDenied(
  () => withTenantGlobalRead(tenantId, forbidden),
  TenantContextError,
);
await expectDenied(() => disableTenancy(), TenantContextError);
finishOperation();
await active;
check(!getCurrentTenant(), 'Finished local operation leaked context');

const scope = {
  actorTenantId: tenantId,
  actorUserId: actor.userId,
  collections: [collection],
  tenantIds: [tenantId],
  includeGlobal: false,
};
await runInLocalTenant(actor, async () => {
  for (const invalid of [
    { ...scope, includeGlobal: true },
    { ...scope, tenantIds: [tenantId, foreign.tenantId] },
    { ...scope, actorUserId: 'learner' },
  ]) {
    await expectDenied(
      () => runTenantHierarchyReadScope(invalid, forbidden),
      TenantIsolationError,
    );
  }
  await runTenantHierarchyReadScope(scope, async () => {
    const current = getTenantHierarchyReadScope();
    check(
      Object.isFrozen(current?.tenantIds),
      'Read scope tenants are mutable',
    );
    check(
      Object.isFrozen(current?.collections),
      'Read scope collections are mutable',
    );
    const scoped = (await list()).where;
    check(
      JSON.stringify(scoped) ===
        JSON.stringify([[{}, { tenantId: [tenantId] }]]),
      'Catalog list was not bounded to the local tenant',
    );
    await expectDenied(() => list({ tenantId: null }), TenantIsolationError);
    await expectDenied(
      () =>
        GlobalInterceptors.executeBeforeSave(
          {} as SmrtObject,
          interceptContext('save'),
        ),
      TenantIsolationError,
    );
    await expectDenied(() => runTenantHierarchyReadScope(scope, forbidden));
    await expectDenied(
      () =>
        GlobalInterceptors.executeBeforeQuery(
          collection,
          { sql: 'SELECT 1', params: [], allowRawOnTenantScoped: true },
          interceptContext('query'),
        ),
      TenantIsolationError,
    );
  });
  check(!getTenantHierarchyReadScope(), 'Local catalog scope leaked');
});
const failure = new Error('operation failed');
await runInLocalTenant(actor, async () => {
  throw failure;
}).then(
  () => {
    throw new Error('Local failure vanished');
  },
  (error) =>
    check(error === failure, 'Local operation lost its original error'),
);
check(!getCurrentTenant(), 'Failed local operation leaked context');
await expectDenied(
  () => runInLocalTenant({ ...actor, userId: 'learner' }, forbidden),
  TenantContextError,
);
await expectDenied(
  () => runInLocalTenant(foreign, forbidden),
  TenantContextError,
);
await expectDenied(
  () => runInLocalTenant({ ...actor, datasetId: 'second-dataset' }, forbidden),
  TenantContextError,
);
await runInLocalTenant(actor, async () =>
  check(
    getCurrentTenant()?.userId === actor.userId,
    'Failed to reopen local operation',
  ),
);
await expectDenied(() => list(), TenantContextError);
document.body.textContent = 'Browser local tenancy passed';
