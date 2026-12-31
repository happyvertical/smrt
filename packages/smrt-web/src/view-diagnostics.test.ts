import { describe, expect, it } from 'vitest';
import { viewDiagnostics } from './view-diagnostics.js';

const view = {
  name: 'orders.summary',
  dependencies: ['orders', 'order_items'],
  policy: 'protected',
  status: 'ready',
  subscribers: 2,
  inFlight: false,
  updatedAt: 12345,
  source: 'unchanged',
  reason: 'resume',
} as const;

describe('view diagnostics', () => {
  it('reports declared links and activity without retaining request or result data', () => {
    const secret = 'PRIVATE_SENTINEL';
    const dependencies = [...view.dependencies];
    const input = {
      ...view,
      dependencies,
      scope: { principal: secret },
      params: { id: secret },
      key: secret,
      value: { rows: [secret] },
      error: new Error(secret),
      url: `https://example.org/${secret}`,
      revision: secret,
    };
    const result = viewDiagnostics([input]);
    dependencies.push(secret);
    expect(result).toEqual({ total: 1, views: [view] });
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it('limits the snapshot while preserving the full count', () => {
    const entries = Array.from({ length: 100 }, (_, i) => ({
      ...view,
      name: `orders.view${i}`,
    }));
    const result = viewDiagnostics(entries);
    expect(result.total).toBe(100);
    expect(result.views).toEqual(entries.slice(0, 64));
  });

  it('omits unrecognized optional metadata and rejects unsafe labels', () => {
    const result = viewDiagnostics([
      {
        ...view,
        source: 'PRIVATE' as typeof view.source,
        reason: 'PRIVATE' as typeof view.reason,
        updatedAt: Number.NaN,
      },
    ]);
    expect(result.views[0]).not.toHaveProperty('source');
    expect(result.views[0]).not.toHaveProperty('reason');
    expect(result.views[0]).not.toHaveProperty('updatedAt');
    expect(() =>
      viewDiagnostics([{ ...view, name: 'orders?secret=PRIVATE' }]),
    ).toThrow();
    expect(() =>
      viewDiagnostics([
        { ...view, dependencies: ['https://example.org/PRIVATE'] },
      ]),
    ).toThrow();
  });
});
