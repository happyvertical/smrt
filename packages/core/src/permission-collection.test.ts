import { describe, expect, it } from 'vitest';
import { resolvePermissionCollection } from './permission-collection.js';

describe('resolvePermissionCollection', () => {
  it('retains the permission namespace independently of the route', () => {
    const config = {
      collection: 'pullrequests',
      permissionCollection: 'issues',
    };
    expect(
      resolvePermissionCollection({
        collection: 'pullrequests',
        decoratorConfig: config,
      }),
    ).toBe('issues');
    expect(
      resolvePermissionCollection({
        collection: 'pullrequests',
        permissionCollection: 'hosted',
        decoratorConfig: config,
      }),
    ).toBe('hosted');
  });

  it('preserves the existing decorator and manifest fallbacks', () => {
    expect(
      resolvePermissionCollection({
        collection: 'manifest',
        decoratorConfig: { collection: 'configured' },
      }),
    ).toBe('configured');
    expect(resolvePermissionCollection({ collection: 'manifest' })).toBe(
      'manifest',
    );
  });

  it.each([
    '',
    ' issues',
    'issues.update',
    '*',
    null,
  ])('rejects malformed static configuration %j', (permissionCollection) => {
    expect(() =>
      resolvePermissionCollection({
        collection: 'pullrequests',
        decoratorConfig: { permissionCollection },
      }),
    ).toThrow('permissionCollection must be a collection slug');
  });
});
