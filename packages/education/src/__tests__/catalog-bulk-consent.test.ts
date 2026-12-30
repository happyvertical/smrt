import { GlobalInterceptors, ObjectRegistry } from '@happyvertical/smrt-core';
import '@happyvertical/smrt-users/mobile-local';
import { expect, it, vi } from 'vitest';
import '../catalog.js';

it('consents only to registered unrelated permission records', () => {
  const compatible = GlobalInterceptors.getAll().find(
    (entry) => entry.name === 'education-catalog-identity',
  )?.bulkMutation?.compatible;
  expect(compatible).toBeTypeOf('function');
  for (const name of ['Permission', 'RolePermission']) {
    expect(compatible?.(name)).toBe(true);
    expect(compatible?.(`@happyvertical/smrt-users:${name}`)).toBe(true);
  }
  for (const name of [
    'Course',
    'CourseSection',
    'Lesson',
    'Reading',
    'Video',
    'Worksheet',
    'Exercise',
    'User',
    'Role',
    'UnknownModel',
    '@other/package:Permission',
  ]) {
    expect(compatible?.(name)).toBe(false);
  }
  const lookup = vi.spyOn(ObjectRegistry, 'getClass').mockImplementation(() => {
    throw new Error('ambiguous registry identity');
  });
  try {
    expect(compatible?.('Permission')).toBe(false);
  } finally {
    lookup.mockRestore();
  }
});
