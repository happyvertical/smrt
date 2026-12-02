import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { expect, it } from 'vitest';
import {
  getModelByQualifiedName,
  getPackage,
} from '../src/lib/catalog/index.ts';
import { createMemoryDataSource } from '../src/lib/data/source.ts';
import { messageCatalog } from '../src/lib/i18n/catalog.ts';
import { childCaptionMessageKey } from '../src/lib/i18n/models.ts';
import {
  captionEnglishMessages,
  captionSpanishMessages,
} from './caption-fixtures.ts';
import Fixture from './localization-captions.fixture.svelte';

it('updates real workspace/child/package captions en/es/en without changing stored rows or protocol examples', async () => {
  const model = getModelByQualifiedName(
    '@happyvertical/smrt-commerce:Invoice',
  )!.model;
  const child = getModelByQualifiedName(
    '@happyvertical/smrt-commerce:InvoiceLineItem',
  )!.model;
  const pkg = getPackage('commerce')!;
  const data = createMemoryDataSource({ empty: [model.id, child.id] });
  const record = await data.create(model, {
    invoiceNumber: 'INV-CAPTION',
    status: 'draft',
  });
  Object.freeze(record);
  const canonical = JSON.stringify({
    model,
    child,
    pkg,
    rows: await data.list(model),
  });
  const snapshot = (locale: string) => ({
    locale,
    messages: {
      ...Object.fromEntries(
        messageCatalog.messages
          .filter((m) => m.locale === locale)
          .map((m) => [m.key, m.template]),
      ),
      ...(locale === 'es' ? captionSpanishMessages : captionEnglishMessages),
    },
  });
  const store = createI18nContext(snapshot('en')),
    target = document.createElement('div');
  document.body.append(target);
  const app = mount(Fixture, {
    target,
    props: { store, source: data, model, child },
  });
  try {
    for (let n = 0; n < 12; n++) await tick();
    const codes = Array.from(target.querySelectorAll('code')).map(
      (c) => c.textContent,
    );
    const childPanel = () =>
      target.querySelector('[data-smrt-component="ChildRecords"]')!;
    expect(
      target.querySelector('[data-smrt-component="ModelWorkspace"] h2')
        ?.textContent,
    ).toContain('Invoices');
    expect(childPanel().textContent).toContain('Add line item');
    store.snapshot = snapshot('es');
    await tick();
    expect(
      target.querySelector('[data-smrt-component="ModelWorkspace"] h2')
        ?.textContent,
    ).toContain('Facturas');
    expect(childPanel().querySelector('h3')?.textContent).toContain('Líneas');
    expect(childPanel().textContent).toContain('Añadir línea');
    expect(
      target.querySelector('[data-smrt-component="PackagePage"] h1')
        ?.textContent,
    ).toBe('Comercio');
    store.snapshot = snapshot('en');
    await tick();
    expect(childPanel().textContent).toContain('Add line item');
    expect(
      target.querySelector('[data-smrt-component="PackagePage"] h1')
        ?.textContent,
    ).toBe('Commerce');
    expect(
      Array.from(target.querySelectorAll('code')).map((c) => c.textContent),
    ).toEqual(codes);
    expect(
      JSON.stringify({ model, child, pkg, rows: await data.list(model) }),
    ).toBe(canonical);
  } finally {
    await unmount(app);
    target.remove();
  }
});
