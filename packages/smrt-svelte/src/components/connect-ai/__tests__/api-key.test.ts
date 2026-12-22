import { expect, it } from 'vitest';
import { serviceAwaitingKey } from '../api-key.js';

const Service = {
  mode: 'byo' as const,
  provider: 'openrouter',
  model: 'vendor/model',
  baseUrl: 'https://older.example/v1',
};
const Key = { provider: 'openrouter', key: 'fixture-key' };

it('saves a service refused for want of its key together with that key', () => {
  const service = serviceAwaitingKey<typeof Service>();
  expect(service.withKey(Key)).toEqual(Key);
  service.saved(Service, 'ui.connect_ai.key_needed');
  const change = service.withKey(Key);
  expect(change).toMatchObject({ ...Key, mode: 'byo', model: 'vendor/model' });
  // The key goes to the address on its own form, or to none.
  expect(change.baseUrl).toBeUndefined();
  // Refused again: the service still waits.
  expect(service.withKey(Key)).toEqual(change);
  // A key for another service is only that key.
  const other = { provider: 'openai', key: 'other-key' };
  expect(service.withKey(other)).toEqual(other);
  service.done();
  expect(service.withKey(Key)).toEqual(Key);
});

it('forgets a waiting service once other choices are saved', () => {
  const service = serviceAwaitingKey<typeof Service>();
  service.saved(Service, 'ui.connect_ai.key_needed');
  service.saved({ ...Service, provider: 'openai' });
  expect(service.withKey(Key)).toEqual(Key);
});
