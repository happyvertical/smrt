import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { describe, expect, it } from 'vitest';
import {
  extractPackage,
  type RawManifest,
} from '../src/lib/catalog/generate/extract.ts';
import {
  catalog,
  getModelByQualifiedName,
  hasScreen,
} from '../src/lib/catalog/index.ts';
import { modelLabel } from '../src/lib/cookbook/describe.ts';
import { recordHeading } from '../src/lib/data/display.ts';
import {
  childCaptionMessageKey,
  presentChildCaptions,
  presentModelDescription,
  presentModelLabel,
} from '../src/lib/i18n/models.ts';
import {
  packageCaptionMessageKey,
  presentPackageDescription,
  presentPackageLabel,
} from '../src/lib/i18n/packages.ts';
import { overviewModelChoices } from '../src/lib/overviews/models.ts';
import { featureEntries, featureSummary } from '../src/lib/recipes/features.ts';
import { recipeModels, recipes } from '../src/lib/recipes/index.ts';
import { childLinks, childModels } from '../src/lib/recipes/plumbing.ts';
import { screenRelations } from '../src/lib/screens/relations.ts';
import {
  captionEnglishMessages,
  captionSpanishMessages,
} from './caption-fixtures.ts';

const invoice = getModelByQualifiedName(
  '@happyvertical/smrt-commerce:Invoice',
)!.model;
const line = getModelByQualifiedName(
  '@happyvertical/smrt-commerce:InvoiceLineItem',
)!.model;
const es = createI18nContext({
  locale: 'es',
  messages: captionSpanishMessages,
});
const en = createI18nContext({ locale: 'en', messages: {} });
const all = catalog.packages.flatMap((p) => p.models);

describe('qualified Planner caption projection', () => {
  it('presents the private OAuth consent description in English and Spanish', () => {
    const id = '@happyvertical/smrt-users:UsersOAuthAuthorization';
    const model = getModelByQualifiedName(id)?.model;
    if (!model) throw new Error(`Missing catalog model ${id}`);
    expect(model.descriptionKey).toBe(
      'users.models.UsersOAuthAuthorization.description',
    );
    expect(presentModelDescription(model)).toBe(
      'OAuth consent tied to a server session or a durable tenant grant. Session credentials stay private.',
    );
    expect(
      captionEnglishMessages[
        'users.models.UsersOAuthAuthorization.description'
      ],
    ).toBe(model.description);
    expect(presentModelDescription(model, es)).toBe(
      'Consentimiento OAuth vinculado a una sesión del servidor o a una autorización duradera para una organización. Las credenciales de sesión se mantienen privadas.',
    );
    expect(model.exposed).toBe(false);
    expect(hasScreen(model)).toBe(false);
  });

  it('retains original producer hints through UI copies and keeps custom equal-English/empty/missing values literal', () => {
    const frozen = structuredClone(invoice),
      original = JSON.stringify(frozen);
    Object.freeze(frozen);
    expect(presentModelLabel(frozen, es)).toBe('Factura');
    expect(presentModelLabel(frozen, es, undefined, true)).toBe('Facturas');
    expect(presentModelLabel(frozen, es, 'Invoice')).toBe('Invoice');
    expect(presentModelLabel(frozen, es, '')).toBe('');
    expect(presentModelLabel({ id: invoice.id, name: 'Invoice' }, es)).toBe(
      'Invoice',
    );
    expect(presentModelLabel({ ...invoice, labelKey: undefined }, es)).toBe(
      'Invoice',
    );
    expect(presentModelLabel({ ...invoice, labelKey: 'missing.key' }, es)).toBe(
      'Invoice',
    );
    expect(
      presentModelDescription(
        { ...invoice, description: 'Invoice', descriptionKey: undefined },
        es,
      ),
    ).toBe('Invoice');
    expect(
      presentModelDescription(
        { ...invoice, description: '', descriptionKey: undefined },
        es,
      ),
    ).toBe('');
    expect(
      presentModelDescription({ ...invoice, description: undefined }, es),
    ).toBeUndefined();
    expect(presentModelDescription(frozen, es)).toBe(
      invoice.descriptionKey
        ? es.t(invoice.descriptionKey!)
        : invoice.description,
    );
    expect(
      presentModelDescription(
        { ...invoice, description: null } as unknown as typeof invoice,
        es,
      ),
    ).toBeNull();
    expect(presentModelDescription({ ...invoice, description: '' }, es)).toBe(
      '',
    );
    const customCatalog = {
      ...catalog,
      packages: [
        {
          ...catalog.packages.find((pkg) => pkg.id === 'commerce')!,
          models: [{ ...invoice, description: '', descriptionKey: undefined }],
        },
      ],
    };
    const empty = featureEntries(customCatalog, [], es)[0];
    expect(featureSummary(empty, es.t, es.locale, es.hasMessage)).toBe('');
    expect(JSON.stringify(frozen)).toBe(original);
  });
  it('covers actual generated models and both child branches without inflecting translated nouns', () => {
    const before = JSON.stringify(catalog);
    expect(
      Object.keys(captionEnglishMessages).filter(
        (key) => key.endsWith('.plural_label') && !key.includes('.contexts.'),
      ),
    ).toHaveLength(298);
    const workItem = getModelByQualifiedName(
      '@happyvertical/smrt-projects:WorkItem',
    )?.model;
    expect(workItem).toMatchObject({
      collection: 'issues',
      labelKey: 'projects.models.WorkItem.label',
      pluralLabelKey: 'projects.models.WorkItem.plural_label',
    });
    expect(
      captionEnglishMessages['projects.models.WorkItem.plural_label'],
    ).toBe('Work items');
    expect(
      captionSpanishMessages['projects.models.WorkItem.plural_label'],
    ).toBe('Elementos de trabajo');
    const screens = all.filter(hasScreen),
      ids = new Set(screens.map((m) => m.id)),
      childIds = new Set<string>();
    let shortened = 0;
    for (const parent of screens) {
      const children = [
        ...new Map(
          [
            ...childModels(catalog, parent.id),
            ...childLinks(catalog, recipes, parent.id).map((l) => l.model),
          ].map((m) => [m.id, m]),
        ).values(),
      ];
      expect(es.hasMessage(parent.labelKey!)).toBe(true);
      expect(es.hasMessage(parent.pluralLabelKey!)).toBe(true);
      if (parent.descriptionKey)
        expect(es.hasMessage(parent.descriptionKey)).toBe(true);
      for (const child of children) {
        ids.add(child.id);
        childIds.add(child.id);
        expect(child.labelKey, child.id).toBeTruthy();
        expect(es.hasMessage(child.labelKey!), child.labelKey).toBe(true);
        if (child.descriptionKey)
          expect(
            es.hasMessage(child.descriptionKey),
            child.descriptionKey,
          ).toBe(true);
        expect(child.pluralLabelKey, child.id).toBeTruthy();
        expect(es.hasMessage(child.pluralLabelKey!), child.pluralLabelKey).toBe(
          true,
        );
        const captions = presentChildCaptions(catalog, child, parent.id, es);
        expect(captions.title).toBeTruthy();
        expect(captions.noun).toBeTruthy();
        if (captions.title !== presentModelLabel(child, es, undefined, true))
          shortened++;
      }
    }
    expect(screens).toHaveLength(282);
    expect(ids.has('@happyvertical/smrt-projects:ProjectBoard')).toBe(true);
    expect([...childIds]).toEqual(
      expect.arrayContaining([
        '@happyvertical/smrt-projects:WorkItemAssignment',
        '@happyvertical/smrt-projects:WorkItemWorkflowPlacement',
      ]),
    );
    expect(ids.size).toBe(290);
    expect(shortened).toBe(52);
    const projectBoard = getModelByQualifiedName(
      '@happyvertical/smrt-projects:ProjectBoard',
    )?.model;
    if (!projectBoard) throw new Error('Missing catalog model ProjectBoard');
    expect(
      presentChildCaptions(
        catalog,
        projectBoard,
        '@happyvertical/smrt-projects:Project',
        es,
      ),
    ).toEqual({
      title: 'Tableros',
      noun: 'tablero',
    });
    expect(presentChildCaptions(catalog, line, invoice.id, es)).toEqual({
      title: 'Líneas',
      noun: 'línea',
    });
    expect(modelLabel(invoice.id, es)).toBe('Factura');
    expect(
      overviewModelChoices(recipes, new Map(), es).find(
        (c) => c.value === invoice.id,
      )?.label,
    ).toBe('Facturas');
    const features = featureEntries(catalog, [], es);
    expect(features.find((e) => e.id === invoice.id)?.label).toBe('Factura');
    const relations = screenRelations(
      catalog,
      invoice.id,
      new Set(all.map((m) => m.id)),
      es,
    );
    expect(
      relations
        .filter((r) => r.model === line.id)
        .every((r) => r.label === 'Líneas'),
    ).toBe(true);
    expect(JSON.stringify(catalog)).toBe(before);
  });
  it('presents a real identifier kind while retaining literal record labels unchanged', () => {
    const row = Object.freeze({
      id: 'invoice-caption',
      invoiceNumber: 'INV-OWN',
    });
    const before = JSON.stringify(row);
    expect(
      recordHeading(invoice, row, 'INV-OWN', presentModelLabel(invoice, es)),
    ).toBe('INV-OWN');
    const identifierOnly = Object.freeze({ ...invoice, display: undefined });
    expect(
      recordHeading(
        identifierOnly,
        row,
        'INV-OWN',
        presentModelLabel(identifierOnly, es),
      ),
    ).toBe('Factura INV-OWN');
    const product = getModelByQualifiedName(
      '@happyvertical/smrt-products:Product',
    )!.model;
    const named = Object.freeze({ id: 'product-caption', name: 'Invoice' });
    expect(
      recordHeading(product, named, 'Invoice', presentModelLabel(product, es)),
    ).toBe('Invoice');
    expect(JSON.stringify(row)).toBe(before);
    expect(named.name).toBe('Invoice');
  });
  it('keeps the named stock English display corrections separate from raw identities', () => {
    expect(
      captionEnglishMessages['events.models.EventSeries.plural_label'],
    ).toBe('Event series');
    expect(captionEnglishMessages['social.models.OAuthState.label']).toBe(
      'OAuth state',
    );
    expect(
      captionEnglishMessages['social.models.OAuthState.plural_label'],
    ).toBe('OAuth states');
    expect(
      getModelByQualifiedName('@happyvertical/smrt-events:EventSeries')?.model
        .name,
    ).toBe('EventSeries');
    expect(
      getModelByQualifiedName('@happyvertical/smrt-social:OAuthState')?.model
        .name,
    ).toBe('OAuthState');
  });
  it('projects all 44 package headings and descriptions by original npm identity', () => {
    expect(catalog.packages).toHaveLength(44);
    for (const pkg of catalog.packages) {
      expect(pkg.labelKey).toBe(packageCaptionMessageKey(pkg.packageName));
      expect(pkg.descriptionKey).toBe(
        packageCaptionMessageKey(pkg.packageName, true),
      );
      const before = JSON.stringify(pkg);
      const store = createI18nContext({
        locale: 'es',
        messages: captionSpanishMessages,
      });
      expect(store.hasMessage(pkg.labelKey!)).toBe(true);
      expect(store.hasMessage(pkg.descriptionKey!)).toBe(true);
      expect(presentPackageLabel(pkg, store)).toBe(
        captionSpanishMessages[pkg.labelKey!],
      );
      expect(presentPackageLabel(pkg.id, store)).toBe(
        captionSpanishMessages[pkg.labelKey!],
      );
      expect(presentPackageDescription(pkg, store)).toBe(
        captionSpanishMessages[pkg.descriptionKey!],
      );
      expect(captionEnglishMessages[pkg.descriptionKey!]).toBe(pkg.description);
      expect(presentPackageLabel(pkg, store, '')).toBe('');
      expect(
        presentPackageDescription({ ...pkg, descriptionKey: undefined }, store),
      ).toBe(pkg.description);
      expect(JSON.stringify(pkg)).toBe(before);
    }
    expect(presentPackageLabel('future_host', es)).toBe('Future host');
  });
  it('extracts actual frozen producer manifests without modifying source text or canonical model identity', () => {
    const manifest: RawManifest = JSON.parse(
      readFileSync(
        resolve(process.cwd(), '../commerce/dist/manifest.json'),
        'utf8',
      ),
    );
    const before = JSON.stringify(manifest);
    const freeze = (value: unknown) => {
      if (value && typeof value === 'object') {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
      }
    };
    freeze(manifest);
    const pkg = extractPackage({
      packageName: manifest.packageName,
      version: 'fixture',
      description: 'Original npm description',
      manifest,
      knowledge: null,
    });
    const produced = pkg.models.find((m) => m.id === invoice.id);
    expect(produced?.labelKey).toBe(invoice.labelKey);
    expect(produced?.pluralLabelKey).toBe(invoice.pluralLabelKey);
    expect(produced?.description).toBe(invoice.description);
    expect(produced?.descriptionKey).toBe(invoice.descriptionKey);
    expect(JSON.stringify(manifest)).toBe(before);
  });
  it('attaches hints only at the exact original qualified manifest seam', () => {
    const raw = {
      packageName: '@happyvertical/smrt-host',
      version: '1',
      description: 'Custom',
      manifest: {
        packageName: '@host/custom',
        objects: {
          X: {
            qualifiedName: '@happyvertical/smrt-host:X',
            className: 'X',
            type: 'class',
            collection: 'xs',
            fields: {},
            methods: {},
            decoratorConfig: {},
          },
        },
      },
      knowledge: null,
    };
    const pkg = extractPackage(raw);
    expect(pkg.labelKey).toBeUndefined();
    expect(pkg.descriptionKey).toBeUndefined();
    for (const model of pkg.models) expect(model.labelKey).toBeUndefined();
    expect(presentModelLabel(invoice, en)).toBe('Invoice');
  });
});
