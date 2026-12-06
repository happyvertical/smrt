import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createServer } from 'vite';
test('four domain catalogs render request locales independently before browser or lazy component registration', async () => {
  const server = await createServer({ configFile: fileURLToPath(new URL('./vite.config.ts', import.meta.url)), server: { middlewareMode: true } });
  try {
    const { default: Harness } = await server.ssrLoadModule(fileURLToPath(new URL('./DomainHarness.svelte', import.meta.url)));
    const { render } = await server.ssrLoadModule('svelte/server');
    const spanish = await render(Harness, { props: { locale: 'es' } });
    const english = await render(Harness, { props: { locale: 'en' } });
    const again = await render(Harness, { props: { locale: 'es' } });
    assert.match(spanish.body, /Número de empleado/); assert.match(spanish.body, /Necesario: 1,5 kg/); assert.match(spanish.body, /123,45/);
    assert.match(english.body, /Employee number/); assert.match(english.body, /Required: 1.5 kg/); assert.doesNotMatch(english.body, /Número de empleado/);
    assert.match(again.body, /Número de empleado/); assert.match(again.body, /Ada Own Name/); assert.equal(typeof window, 'undefined');
  } finally { await server.close(); }
});
