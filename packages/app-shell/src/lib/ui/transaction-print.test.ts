import { describe, expect, it } from 'vitest';
import {
  formatTransactionMoney,
  transactionPaper,
} from './transaction-print.js';

describe('transaction print formatting', () => {
  it('keeps negative subunit amounts and zero-decimal currencies exact', () => {
    expect(
      formatTransactionMoney(
        { amountMinor: '-1', currency: 'CAD', scale: 2 },
        'en-CA',
      ),
    ).toBe('-CAD\u00a00.01');
    expect(
      formatTransactionMoney(
        { amountMinor: '9999999999999999', currency: 'JPY', scale: 0 },
        'en',
      ),
    ).toBe('JPY\u00a09,999,999,999,999,999');
  });

  it('localizes fractional digits independently of currency and sign', () => {
    expect(
      formatTransactionMoney(
        { amountMinor: '-1', currency: 'EUR', scale: 3 },
        'es',
      ),
    ).toBe('-0,001\u00a0EUR');
    expect(
      formatTransactionMoney(
        { amountMinor: '105', currency: 'USD', scale: 2 },
        'ar-EG',
      ),
    ).toContain('١٫٠٥');
  });

  it('allows only the supported paper sizes with regional defaults', () => {
    expect(transactionPaper('a4', 'en-CA')).toBe('a4');
    expect(transactionPaper('letter', 'es-ES')).toBe('letter');
    expect(transactionPaper('unsupported', 'en-CA')).toBe('letter');
    expect(transactionPaper(null, 'en-GB')).toBe('a4');
  });
});
