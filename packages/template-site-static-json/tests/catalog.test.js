import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messageCatalog, resolveSiteLocale, siteSnapshot } from '../template/src/lib/i18n/catalog.js';

test('English and Spanish preserve exact keys and named placeholders', () => {
  const en = messageCatalog.messages.filter((m) => m.locale === 'en');
  const es = messageCatalog.messages.filter((m) => m.locale === 'es');
  assert.equal(en.length, 4);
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
