/**
 * Issue #5960: a `db` config that carries a pre-created `client` reaches
 * `getDatabase()` with that client. Since @happyvertical/sql 0.119.0 an
 * adapter that never uses a supplied client refuses it, so a collection
 * built from such a config fails instead of quietly connecting from the
 * URL or the environment with a binding the caller did not ask for.
 */

import { DatabaseError } from '@happyvertical/utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SmrtCollection } from '../collection';
import { SmrtObject } from '../object';
import { ObjectRegistry, smrt } from '../registry';

@smrt({ api: true, mcp: true, cli: true })
class ClientRefusalTestObject extends SmrtObject {
  name: string = '';
}

class ClientRefusalTestCollection extends SmrtCollection<ClientRefusalTestObject> {
  static readonly _itemClass = ClientRefusalTestObject;
}

// A stand-in for a pg Pool. The refusal happens before any connection.
class FakePool {
  async query() {
    return { rows: [] };
  }
}

describe('Issue #5960: a client on an adapter that does not use one is refused', () => {
  beforeEach(() => {
    ObjectRegistry.clear();
    ObjectRegistry.register(ClientRefusalTestObject, {
      api: true,
      mcp: true,
      cli: true,
    });
  });

  afterEach(() => {
    ObjectRegistry.clear();
  });

  it.each([
    ['postgres', 'postgres://localhost/app'],
    ['sqlite', ':memory:'],
  ])('refuses a %s config that carries a client', async (type, url) => {
    const created = ClientRefusalTestCollection.create({
      db: { type, url, client: new FakePool() },
    } as never);

    await expect(created).rejects.toBeInstanceOf(DatabaseError);
    await expect(created).rejects.toThrow(
      `The ${type} adapter does not accept a client option`,
    );
  });

  it('refuses a client config without a type, which defaults to postgres', async () => {
    const created = ClientRefusalTestCollection.create({
      db: { client: new FakePool() },
    } as never);

    await expect(created).rejects.toThrow(
      'The postgres adapter does not accept a client option',
    );
  });
});
