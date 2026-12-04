import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messageCatalog, resolveSiteLocale, siteSnapshot } from '../template/src/lib/i18n/catalog.js';

test('English and Spanish preserve exact keys and named placeholders', () => {
  const en = messageCatalog.messages.filter((m) => m.locale === 'en');
  const es = messageCatalog.messages.filter((m) => m.locale === 'es');
  assert.equal(en.length, 6);
  assert.equal(es.length, 6);
  assert.deepEqual(en.map((m) => m.key), es.map((m) => m.key));
  for (let i = 0; i < en.length; i++) {
    const placeholders = (s) => [...s.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(placeholders(en[i].template), placeholders(es[i].template));
  }
});
test('host locale fallback is deliberate and snapshots remain isolated', () => {
  for (const input of [undefined, '', 'ar', 'bad_tag', {}, 'en-CA']) assert.equal(resolveSiteLocale(input), 'en');
  assert.equal(resolveSiteLocale('es-MX'), 'es');
  const a = siteSnapshot('es');
  const b = siteSnapshot('en');
  a.messages['static_site.home.latest'] = 'Changed';
  assert.equal(b.messages['static_site.home.latest'], 'Latest News');
  assert.equal(siteSnapshot('es').messages['static_site.home.latest'], 'Últimas noticias');
});

test('server hook transforms only the scaffold document root and preserves publisher HTML', async () => {
  const { handle } = await import('../template/src/hooks.server.ts');
  const root = '<!DOCTYPE html>\n<html lang="%smrt.locale%" dir="%smrt.direction%">';
  const editorial = '<head><title>Using %smrt.locale%</title></head>'
    + '<body><a href="/about/">%smrt.direction% &amp; more</a>'
    + '<p>&lt;html lang=&quot;%smrt.locale%&quot;&gt;</p></body></html>';
  const continuation = '<script>const fragment = "%smrt.locale% %smrt.direction%";</script>';
  const result = await handle({
    event: {},
    resolve: async (_event, { transformPageChunk }) => [
      await transformPageChunk({ html: root + editorial, done: false }),
      await transformPageChunk({ html: continuation, done: true }),
    ],
  });
  assert.deepEqual(result, [
    '<!DOCTYPE html>\n<html lang="en" dir="ltr">' + editorial,
    continuation,
  ]);
});

test('public package aggregate contains exactly the scaffold and its installed UI catalog', async () => {
  const { packageCatalogs } = await import('@happyvertical/smrt-template-site-static-json/i18n/catalogs');
  const { messageCatalog: uiCatalog } = await import('@happyvertical/smrt-ui/i18n/catalog');
  assert.deepEqual(packageCatalogs.map((catalog) => catalog.packageName), [messageCatalog.packageName, uiCatalog.packageName]);
  assert.deepEqual(packageCatalogs, [messageCatalog, uiCatalog]);
});

test('catalog preserves Celsius and Fahrenheit symbols in each interface locale', () => {
  for (const locale of ['en', 'es']) {
    const { messages } = siteSnapshot(locale);
    assert.equal(messages['static_site.weather.celsius'], '°C');
    assert.equal(messages['static_site.weather.fahrenheit'], '°F');
  }
});
