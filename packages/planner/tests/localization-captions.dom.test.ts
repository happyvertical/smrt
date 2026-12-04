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
import { resolvePlannerSnapshot } from '../src/lib/i18n/snapshot.ts';
import { getRecipe } from '../src/lib/recipes/index.ts';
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

it('uses normal Provider snapshots with explicit host precedence and independent request contexts', async () => {
  const { default: ProviderFixture } = await import(
    './localization-caption-provider.fixture.svelte'
  );
  const model = getModelByQualifiedName(
    '@happyvertical/smrt-commerce:Invoice',
  )!.model;
  const child = getModelByQualifiedName(
    '@happyvertical/smrt-commerce:InvoiceLineItem',
  )!.model;
  const source = createMemoryDataSource({ empty: [model.id, child.id] });
  const first = document.createElement('div'),
    second = document.createElement('div');
  document.body.append(first, second);
  const original = JSON.stringify({ model, child });
  const app = mount(ProviderFixture, {
    target: first,
    props: {
      source,
      model,
      child,
      snapshot: resolvePlannerSnapshot('es', {
        [model.pluralLabelKey!]: 'Invoices',
        'commerce.package.label': 'Commerce',
        'commerce.package.description': '',
      }),
    },
  });
  const isolated = mount(ProviderFixture, {
    target: second,
    props: {
      source,
      model,
      child,
      snapshot: resolvePlannerSnapshot('es'),
    },
  });
  try {
    for (let n = 0; n < 12; n++) await tick();
    expect(
      first.querySelector('[data-smrt-component="ModelWorkspace"] h2')
        ?.textContent,
    ).toContain('Invoices');
    expect(
      first.querySelector('[data-smrt-component="PackagePage"] h1')
        ?.textContent,
    ).toBe('Commerce');
    expect(
      first.querySelector(
        '[data-smrt-component="PackagePage"] header > p:not([data-smrt-part])',
      )?.textContent,
    ).toBe('');
    expect(
      second.querySelector('[data-smrt-component="ModelWorkspace"] h2')
        ?.textContent,
    ).toContain('Facturas');
    expect(
      second.querySelector('[data-smrt-component="PackagePage"] h1')
        ?.textContent,
    ).toBe('Comercio');
    app.update(resolvePlannerSnapshot('en'));
    await tick();
    expect(
      first.querySelector('[data-smrt-component="ChildRecords"] h3')
        ?.textContent,
    ).toContain('Line items');
    expect(
      second.querySelector('[data-smrt-component="ChildRecords"] h3')
        ?.textContent,
    ).toContain('Líneas');
    expect(JSON.stringify({ model, child })).toBe(original);
  } finally {
    await unmount(app);
    await unmount(isolated);
    first.remove();
    second.remove();
  }
});

it('keeps the Video recipe title and relationship captions independent of tenant navigation nouns', async () => {
  const recipe = getRecipe('video.library');
  if (!recipe) throw new Error('Generated Video recipe is missing');
  const serializedRecipe = JSON.stringify(recipe);
  const source = createMemoryDataSource({ empty: [...recipe.models] });
  const captionModels = ['VideoSequence', 'VideoShot'];
  const stockSnapshot = resolvePlannerSnapshot('en');
  const store = createI18nContext(stockSnapshot);
  const target = document.createElement('div');
  document.body.append(target);
  const app = mount(Fixture, {
    target,
    props: {
      store,
      source,
      video: true,
      videoPolicy: [
        {
          objectRef: '@happyvertical/smrt-video:VideoSequence',
          fieldName: 'name',
          scopeType: 'app',
          label: 'Video {name}',
        },
      ],
    },
  });

  const workspace = (model: string) =>
    target.querySelector(`[data-model="${model}"]`);
  const headerButton = (model: string) =>
    workspace(model)?.querySelector<HTMLButtonElement>('header button');
  const title = () =>
    target.querySelector('#help-video\\.library')?.textContent;
  const labels = (model: string) =>
    [...(workspace(model)?.querySelectorAll('form label') ?? [])].map(
      (label) => label.firstChild?.textContent,
    );

  async function openCreateForms() {
    for (const model of captionModels) {
      if (workspace(model)?.querySelector('form')) continue;
      const button = headerButton(model);
      if (!button) throw new Error(`Missing Video workspace for ${model}`);
      button.click();
    }
    await tick();
  }

  try {
    await tick();
    expect(title()).toBe('Video');
    await openCreateForms();
    expect(labels('VideoSequence')).toEqual(
      expect.arrayContaining(['Video', 'Video {name}']),
    );
    expect(labels('VideoShot')).toEqual(
      expect.arrayContaining(['Sequence', 'Scene']),
    );

    store.snapshot = resolvePlannerSnapshot('es', {
      'video.recipe.video': 'producción elegida',
      'video.recipe.sequence': 'bloque elegido',
      'video.recipe.scene': 'ambiente elegido',
    });
    await tick();
    expect(title()).toBe('Vídeo');
    await openCreateForms();
    expect(labels('VideoSequence')).toEqual(
      expect.arrayContaining(['Vídeo', 'Video {name}']),
    );
    expect(labels('VideoShot')).toEqual(
      expect.arrayContaining(['Secuencia', 'Escena']),
    );
    expect(
      ['VideoComposition', 'VideoSequence', 'Scene'].map((model) =>
        headerButton(model)?.textContent?.trim(),
      ),
    ).toEqual([
      'Nuevo producción elegida',
      'Nuevo bloque elegido',
      'Nuevo ambiente elegido',
    ]);

    store.snapshot = stockSnapshot;
    await tick();
    expect(title()).toBe('Video');
    await openCreateForms();
    expect(labels('VideoSequence')).toContain('Video');
    expect(labels('VideoShot')).toEqual(
      expect.arrayContaining(['Sequence', 'Scene']),
    );
    expect(JSON.stringify(recipe)).toBe(serializedRecipe);
  } finally {
    await unmount(app);
    target.remove();
  }
});
