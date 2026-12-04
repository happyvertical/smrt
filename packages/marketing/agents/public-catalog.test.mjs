import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const packageName = '@happyvertical/smrt-marketing';

test('the built Node catalog exports the entire owned inventory in canonical order', async () => {
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      assert.doesNotMatch(specifier, /^(?:svelte(?:\/|$)|@happyvertical\/smrt-ui\/i18n$)/);
      return nextResolve(specifier, context);
    },
  });
  try {
    const { messageCatalog } = await import('@happyvertical/smrt-marketing/i18n/catalog');
    const { packageCatalogs } = await import('@happyvertical/smrt-marketing/i18n/catalogs');
    assert.deepEqual(
      packageCatalogs.find((catalog) => catalog.packageName === packageName),
      messageCatalog,
    );
    assert.equal(messageCatalog.packageName, packageName);
    assert(messageCatalog.messages.length > 0);
    const records = messageCatalog.messages.map(({ key, locale }) =>
      JSON.stringify([key, locale]),
    );
    assert.deepEqual(records, [...records].sort());
    assert.equal(new Set(records).size, records.length);
    for (const message of messageCatalog.messages) {
      assert.equal(message.packageName, packageName);
    }
  } finally {
    hooks.deregister();
  }
});
