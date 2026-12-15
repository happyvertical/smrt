import { expect, it } from 'vitest';
import {
  continuesRecordClarification,
  directMutationLanguage,
  noWriteAnswer,
} from './mutation-requests.ts';

it.each([
  ['Add a record named River.', 'en'],
  ['Please create the record.', 'en'],
  ['Could you update the title?', 'en'],
  ['QA_CONTROL_NOOP Please add a new record.', 'en'],
  ['¿Podrías eliminar el registro?', 'es'],
  ['Por favor, añade un registro.', 'es'],
  ['¿Puedes registrar cuánto vendimos en marzo?', 'es'],
  ['¿Puedes registrar un pago en la factura?', 'es'],
  ['¿Cuánto vendimos en marzo?', null],
  ['¿Puedes registrar cuánto vendimos y actualizar el total?', 'es'],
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

it('uses server-authored copy for unconfirmed writes', () => {
  expect(noWriteAnswer('en')).toBe('No record change was confirmed.');
  expect(noWriteAnswer('en', 'record')).toBe(
    'No record change was confirmed. What is the exact record name or another detail that identifies it?',
  );
  expect(noWriteAnswer('es')).toBe(
    'No se confirmó ningún cambio en los registros.',
  );
  expect(noWriteAnswer('es', 'record')).toBe(
    'No se confirmó ningún cambio en los registros. ¿Cuál es el nombre exacto del registro u otro dato que lo distinga?',
  );
});

it.each([
  ['Acme Corp: Denver', true],
  ['No. 8: “North” / Denver', true],
  ['Acme Corp？', true],
  ['Denver ／ branch № 2： José', true],
  ['Acme '.repeat(50), true],
  ['Open Range Ranch', true],
  ['Check Point Software', true],
  ['Resume Builder Ltd', true],
  ['Search Partners', true],
  ['When was the record created', false],
  ['Summarise the record history.', false],
  ['Could you summarize the record history?', false],
  ['¿Puedes resumir el historial?', false],
  ['¿Cuándo se creó el registro?', false],
  ['Never mind.', false],
  ['No, thanks.', false],
  ['Cancel this.', false],
])('carries pending intent only through a continuation: %s', (reply, applies) => {
  expect(continuesRecordClarification(reply)).toBe(applies);
});
