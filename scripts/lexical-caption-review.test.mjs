import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { messageCatalog } from '../packages/video/dist/i18n/catalog.js';
import { catalog } from '../packages/planner/dist/catalog/index.js';
import { enumLabel } from '../packages/planner/dist/data/format.js';

test('known Spanish projection caption changes without rewriting the actual enum value', () => {
  const key = 'video.fields.Scene.projection.values.equirectangular.label';
  const model = catalog.packages
    .flatMap((pkg) => pkg.models)
    .find((model) => model.id === '@happyvertical/smrt-video:Scene');
  const field = model.fields.find((field) => field.name === 'projection');
  assert.ok(field.enum.includes('equirectangular'));
  assert.equal(field.enumLabelKeys.equirectangular, key);
  const before = JSON.stringify(field);
  const record = Object.freeze({ projection: 'equirectangular' });
  for (const locale of ['en', 'es', 'en']) {
    const messages = new Map(
      messageCatalog.messages
        .filter((row) => row.locale === locale)
        .map((row) => [row.key, row.template]),
    );
    const shown = enumLabel(
      record.projection,
      field,
      (key) => messages.get(key) ?? key,
      (key) => messages.has(key),
    );
    assert.equal(
      shown,
      locale === 'es' ? 'Equirrectangular' : 'Equirectangular',
    );
  }
  assert.equal(record.projection, 'equirectangular');
  assert.equal(JSON.stringify(field), before);
  const english = messageCatalog.messages.find(
    (row) => row.locale === 'en' && row.key === key,
  );
  assert.equal(english.template, 'Equirectangular');
  assert.match(
    readFileSync(
      new URL('../packages/video/src/i18n/enum-messages.ts', import.meta.url),
      'utf8',
    ),
    /Equirectangular/,
  );
});
