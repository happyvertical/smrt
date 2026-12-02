import { afterEach, describe, expect, it, vi } from 'vitest';
import { messageCatalog as agents } from '../../../agents/src/i18n/catalog.js';
import {
  formatDuration as agentDuration,
  formatRelativeTime as agentRelative,
  formatCronExpression,
} from '../../../agents/src/svelte/types.js';
import {
  formatDuration as jobDuration,
  formatRelativeTime as jobRelative,
} from '../../../jobs/src/svelte/types.js';
import { messageCatalog } from '../i18n/catalog.js';
import { targetLabel, tierLabel } from './labels.js';

const es = Object.fromEntries(
  [...messageCatalog.messages, ...agents.messages]
    .filter((m) => m.locale === 'es')
    .map((m) => [m.key, m.template]),
);
const t = (key: string, vars?: Record<string, string | number>) =>
  (es[key] ?? key).replace(/\{([^{}]+)\}/g, (_, name: string) =>
    String(vars?.[name] ?? `{${name}}`),
  );
afterEach(() => vi.useRealTimers());
describe('request locale formatting and generated labels', () => {
  it('formats both owned duration/relative helpers in Spanish, preserving null and invalid sentinels', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T12:00:00Z'));
    for (const format of [agentDuration, jobDuration]) {
      expect(format(1500, 'es')).toMatch(/1,5\s*s/);
      expect(format(null, 'es')).toBe('-');
    }
    for (const format of [agentRelative, jobRelative]) {
      expect(format('2026-12-02T11:58:00Z', 'es')).toBe('hace 2 minutos');
      expect(format('invalid', 'es')).toBe('–');
      expect(format(null, 'es')).toBe('-');
    }
  });
  it('uses singular cron messages and preserves unknown expressions as domain syntax', () => {
    expect(formatCronExpression('*/1 * * * *', t)).toBe('Cada 1 minuto');
    expect(formatCronExpression('*/15 * * * *', t)).toBe('Cada 15 minutos');
    expect(formatCronExpression('0 1 * * *', t)).toBe(
      'Todos los días a la 1:00',
    );
    expect(formatCronExpression('0 12 * * *', t)).toBe(
      'Todos los días a las 12:00',
    );
    expect(formatCronExpression('0 0 * * *', t)).toBe(
      'Todos los días a las 0:00',
    );
    expect(formatCronExpression('0 2 * * *', t)).toBe(
      'Todos los días a las 2:00',
    );
    expect(formatCronExpression('0 0 2 3 4', t)).toBe('0 0 2 3 4');
  });
  it('translates known framework target labels without changing model names or custom host text', () => {
    expect(targetLabel('Same as default (configured client)', t, 'es')).toBe(
      'Igual que el valor predeterminado (cliente configurado)',
    );
    expect(targetLabel('Fusion user-choice', t, 'es')).toBe(
      'Fusión user-choice',
    );
    expect(targetLabel('2 inline candidate(s)', t, 'es')).toBe(
      '2 candidatos en línea',
    );
    expect(targetLabel('Customer preferred model', t, 'es')).toBe(
      'Customer preferred model',
    );
    expect(targetLabel('openai/default model', t, 'es')).toBe(
      'openai/modelo predeterminado',
    );
    expect(tierLabel('good', t)).toBe('bueno');
    expect(tierLabel('custom-tier', t)).toBe('custom-tier');
  });
});
