import { expect, it } from 'vitest';
import { ObjectRegistry } from '../../registry.js';
import { registerRuntimeModel } from '../../runtime-model.js';

const db = { type: 'sqlite' as const, url: ':memory:' };
const register = (...fields: string[]) =>
  registerRuntimeModel(
    {
      packageName: '@test/checkpoint-collections',
      name: 'CheckpointedSuppliers',
      fields: Object.fromEntries(
        fields.map((name) => [name, { type: 'text' as const }]),
      ),
    },
    { refresh: true },
  );

it('reads a list through its current class after a rollback removed the first', async () => {
  const restore = ObjectRegistry.checkpointRegistrations([
    '@test/checkpoint-collections:CheckpointedSuppliers',
  ]);
  const name = register('phone');
  await ObjectRegistry.getCollection(name, { db });

  // An app list is edited this way: back to the baseline, then the new shape.
  restore();
  expect(register('phone', 'region')).toBe(name);

  const collection = await ObjectRegistry.getCollection(name, { db });
  const made = await collection.create({ _skipLoad: true } as never);
  const current = ObjectRegistry.getClass(name);
  expect(made.constructor).toBe(current?.constructor);
  expect(
    [...ObjectRegistry.getAllClasses().keys()].filter((key) =>
      key.endsWith(':CheckpointedSuppliers'),
    ),
  ).toEqual([name]);
});

it('keeps the collection of a class the rollback leaves in place', async () => {
  const name = register('phone');
  const restore = ObjectRegistry.checkpointRegistrations([name]);
  const before = await ObjectRegistry.getCollection(name, { db });
  restore();
  const after = await ObjectRegistry.getCollection(name, { db });
  expect(after.constructor).toBe(before.constructor);
});
