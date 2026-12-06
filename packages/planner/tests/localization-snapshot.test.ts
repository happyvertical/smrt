import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { expect, it } from 'vitest';
import { catalog } from '../src/lib/catalog/index.ts';
import { packageCatalogs } from '../src/lib/i18n/catalogs.ts';
import { resolvePlannerSnapshot } from '../src/lib/i18n/snapshot.ts';

it('assembles every actual package owner into fresh isolated normal-provider snapshots', () => {
  const before = JSON.stringify(packageCatalogs);
  const assembled = assembleApplicationCatalog(packageCatalogs);
  const es = resolvePlannerSnapshot('es-MX', {
    'commerce.package.label': 'Commerce',
    'commerce.package.description': '',
  });
  const other = resolvePlannerSnapshot('es');
  for (const pkg of catalog.packages) {
    const row = assembled.messages.find(
      (row) => row.key === pkg.labelKey && row.locale === 'es',
    );
    expect(row?.packageName).toBe(pkg.packageName);
    expect(other.messages[pkg.labelKey!]).toBe(row?.template);
    expect(other.messages[pkg.descriptionKey!]).toBeTruthy();
  }
  expect(es.messages['commerce.package.label']).toBe('Commerce');
  expect(es.messages['commerce.package.description']).toBe('');
  expect(other.messages['commerce.package.label']).toBe('Comercio');
  expect(es.messages['commerce.models.Invoice.plural_label']).toBe('Facturas');
  expect(
    resolvePlannerSnapshot('unknown').messages['commerce.package.label'],
  ).toBe('Commerce');
  expect(es.messages).not.toBe(other.messages);
  expect(JSON.stringify(packageCatalogs)).toBe(before);
});
