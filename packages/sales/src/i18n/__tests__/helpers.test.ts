import { describe, expect, it } from 'vitest';
import { formatCommissionFormula, validateAwards } from '../../svelte/types.js';
import { messageCatalog } from '../catalog.js';
import { localizeStatus, localizeTerm } from '../component-messages.js';

const spanish = Object.fromEntries(
  messageCatalog.messages
    .filter((message) => message.locale === 'es')
    .map((message) => [message.key, message.template]),
);
const translate = (key: string, variables?: Record<string, string>) =>
  (spanish[key] ?? key).replace(
    /\{(\w+)\}/g,
    (_, name) => variables?.[name] ?? `{${name}}`,
  );
describe('owned dynamic copy', () => {
  it('localizes award validation while preserving the default helper contract', () => {
    expect(validateAwards([]).message).toBe('At least one award is required.');
    expect(validateAwards([], translate, 'es').message).toBe(
      'Se requiere al menos una asignación.',
    );
    expect(
      validateAwards(
        [{ referrerId: 'one', creditFraction: 0.25 }],
        translate,
        'es',
      ).message,
    ).toContain('25');
    expect(
      validateAwards(
        [{ referrerId: 'one', creditFraction: 0.25 }],
        translate,
        'es',
      ).message,
    ).toContain('deben sumar');
  });
  it('translates only known framework states and vocabulary', () => {
    expect(localizeStatus('under_review', translate)).toBe('En revisión');
    expect(localizeTerm('code_entry', translate)).toBe('Entrada de código');
    expect(localizeStatus('customer-authoritative STATE', translate)).toBe(
      'customer-authoritative STATE',
    );
    expect(localizeTerm('customer supplied term', translate)).toBe(
      'customer supplied term',
    );
  });
  it('accepts localized formula vocabulary without changing monetary inputs', () => {
    const parts = {
      basis: 'fixed' as const,
      baseAmountCents: 12345,
      shareFraction: 0.5,
      amountCents: 6173,
      rate: 0,
      currency: 'EUR',
    };
    expect(formatCommissionFormula(parts, 'es', 'fijo')).toContain('(fijo)');
    expect(formatCommissionFormula(parts, 'en')).toContain('(fixed)');
    expect(parts.baseAmountCents).toBe(12345);
  });
});
