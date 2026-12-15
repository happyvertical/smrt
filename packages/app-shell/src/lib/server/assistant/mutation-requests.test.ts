import { expect, it } from 'vitest';
import { directMutationLanguage, noWriteAnswer } from './mutation-requests.ts';

it.each([
  ['Add a record named River.', 'en'],
  ['Please create the record.', 'en'],
  ['Could you update the title?', 'en'],
  ['QA_CONTROL_NOOP Please add a new record.', 'en'],
  ['¿Podrías eliminar el registro?', 'es'],
  ['Por favor, añade un registro.', 'es'],
  ['¿Puedes registrar cuánto vendimos en marzo?', null],
  ['¿Puedes registrar un pago en la factura?', 'es'],
  ['How do I add a record?', null],
  ['Could you show me how to add a record?', null],
  ['What are the customer fields?', null],
  ['Please add up sales for March.', null],
  ['Change in revenue since January?', null],
  ['Post-sale stock for basil?', null],
  ['¿Cómo puedo editar un registro?', null],
  ['¿Qué campos admite la lista?', null],
  ['Use `Please create a record` as a literal example.', null],
])('bounds explicit mutation detection for %s', (request, language) => {
  expect(directMutationLanguage(request)).toBe(language);
});

it('keeps a real clarification and withholds unsupported completion prose', () => {
  expect(
    noWriteAnswer('en', 'I have updated it. Which record should I update?'),
  ).toBe('Which record should I update?');
  expect(noWriteAnswer('es', 'Lo hice. ¿Cuál registro quieres cambiar?')).toBe(
    '¿Cuál registro quieres cambiar?',
  );
  expect(noWriteAnswer('en', 'I have created the record.')).toBe(
    'No record change was confirmed.',
  );
  expect(noWriteAnswer('es', 'Ya eliminé el registro.')).toBe(
    'No se confirmó ningún cambio en los registros.',
  );
});
