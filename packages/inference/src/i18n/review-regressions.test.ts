import { describe, expect, it } from 'vitest';
import { messageCatalog as agents } from '../../../agents/src/i18n/catalog.js';
import { formatCronExpression } from '../../../agents/src/svelte/types.js';
import { messageCatalog } from './catalog.js';
import { translateInferenceText } from './presentation.js';

const messages = Object.fromEntries(
  [...agents.messages, ...messageCatalog.messages]
    .filter((m) => m.locale === 'es')
    .map((m) => [m.key, m.template]),
);
const t = (key: string, vars?: Record<string, string | number>) =>
  (messages[key] ?? key).replace(/\{(\w+)\}/g, (original, name) =>
    String(vars?.[name] ?? original),
  );
describe('accepted localization review regressions', () => {
  it('preserves shape-matching unknown and exact stock literals', () => {
    for (const text of [
      'Bot answered yes',
      'Customer must be an object',
      'Ana is not signed in.',
      'Saved.',
      'https://local.test/models answered 401 (credential rejected)',
    ]) {
      expect(translateInferenceText(text, t)).toBe(text);
    }
  });
  it('uses singular Spanish for per-item failed statuses', () => {
    expect(t('agents.interface.status_failed')).toBe('Fallido');
    expect(t('inference.interface.test_failed')).toBe('Fallido');
    expect(t('agents.interface.failed')).toBe('Fallidos');
  });
  it('uses singular hour agreement only at one oclock', () => {
    expect(formatCronExpression('0 1 * * *', t)).toBe(
      'Todos los días a la 1:00',
    );
    expect(formatCronExpression('0 12 * * *', t)).toBe(
      'Todos los días a las 12:00',
    );
  });
});
