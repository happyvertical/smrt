import { expect, it } from 'vitest';
import {
  contentInterfaceMessage,
  contentTokenText,
  renderContentInterfaceMessage,
} from './interface-text.js';

it('keeps a pending notice and semantic status translatable without rewriting its job identity', () => {
  const notice = contentInterfaceMessage(
    'notice',
    { id: 'job-42', status: 'running' },
    { status: 'status' },
  );
  const dictionaries = {
    en: { notice: 'Job {id} is {status}.', status: 'running' },
    es: { notice: 'El trabajo {id} está {status}.', status: 'en ejecución' },
  };
  const render = (locale: keyof typeof dictionaries) =>
    renderContentInterfaceMessage(notice, (key, variables) =>
      (dictionaries[locale][key as 'notice' | 'status'] ?? key).replace(
        /\{(\w+)\}/g,
        (_, name) => String(variables?.[name] ?? ''),
      ),
    );
  expect(render('en')).toBe('Job job-42 is running.');
  expect(render('es')).toBe('El trabajo job-42 está en ejecución.');
  expect(notice.variables).toEqual({ id: 'job-42', status: 'running' });
});

it('presents review severity and evidence enum codes with exact known captions, retaining unknown values', () => {
  const captions: Record<string, string> = {
    'content.token.info': 'Información',
    'content.token.warning': 'Advertencia',
    'content.token.error': 'Error',
    'content.token.unclear': 'No está claro',
    'content.token.irrelevant': 'Irrelevante',
    'content.token.invalid': 'Inválido',
  };
  const translate = (key: string) => captions[key] ?? key;
  expect(
    ['info', 'warning', 'error', 'unclear', 'irrelevant', 'invalid'].map(
      (value) => contentTokenText(value, translate),
    ),
  ).toEqual([
    'Información',
    'Advertencia',
    'Error',
    'No está claro',
    'Irrelevante',
    'Inválido',
  ]);
  for (const value of [
    'vendor-status',
    'toString',
    '__proto__',
    'Warning',
    '',
    null,
    undefined,
  ])
    expect(contentTokenText(value, translate)).toBe(value ?? '');
  expect(contentTokenText('warning', (key) => key)).toBe('warning');
});
