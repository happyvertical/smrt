import { expect, it } from 'vitest';
import { messageCatalog } from '../i18n/catalog.js';
import { Label } from '../models/Label.js';

it('shows a working type-label example in the Spanish field help', () => {
  const help = messageCatalog.messages.find(
    ({ key, locale }) =>
      key === 'projects.fields.Label.name.description' && locale === 'es',
  );
  expect(help?.template).toBe('El nombre de la etiqueta, por ejemplo «bug».');
  const example = help?.template.match(/«([^»]+)»/u)?.[1];
  expect(example).toBe('bug');
  expect(new Label({ name: example }).getCategory()).toBe('type');
  expect(new Label({ name: 'error' }).getCategory()).toBe('other');
});
