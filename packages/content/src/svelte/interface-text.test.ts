import { expect, it } from 'vitest';
import {
  contentInterfaceMessage,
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
