/**
 * The shared edit form against the generated Customer route, for a caller who
 * may edit the customer but not read the contact it is linked to.
 */
import { readFileSync } from 'node:fs';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { APIGenerator } from '@happyvertical/smrt-core/generators/rest';
import { ProfileCollection } from '@happyvertical/smrt-profiles';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SmartObjectManifest } from '../../../core/src/scanner/types';
import {
  buildWebCollectionDefinition,
  selectWebCollectionEntries,
} from '../../../core/src/vite-plugin/web-collections';
import { deriveScreenFields } from '../../../smrt-svelte/src/components/screens/fields';
import type { ScreenDraft } from '../../../smrt-svelte/src/components/screens/types';
import {
  draftFromRecord,
  parseDraft,
} from '../../../smrt-svelte/src/components/screens/values';
import { CustomerCollection } from '../collections/CustomerCollection';

const databaseType = process.env.SMRT_TEST_PGLITE === '1' ? 'pglite' : 'sqlite';
const TENANT = '11111111-1111-4111-8111-111111111111';
const EDITOR = ['customers.read', 'customers.update'];
const LINKED = ['name', 'email', 'phone'];

const manifest = JSON.parse(
  readFileSync(new URL('../../dist/manifest.json', import.meta.url), 'utf8'),
) as SmartObjectManifest;
const entry = selectWebCollectionEntries(manifest).find(
  (candidate) => candidate.obj.className === 'Customer',
);
if (!entry) throw new Error('Customer has no web definition');
const fields = deriveScreenFields(
  buildWebCollectionDefinition(entry, manifest) as Parameters<
    typeof deriveScreenFields
  >[0],
  null,
  { mode: 'edit' },
).filter(({ name }) => ['profileId', 'paymentTerms', ...LINKED].includes(name));

describe('Customer edit form', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;
  let customers: CustomerCollection;
  let profiles: ProfileCollection;

  beforeEach(async () => {
    db = await getTestDatabase({ type: databaseType, url: ':memory:' });
    customers = await CustomerCollection.create({ db });
    profiles = await ProfileCollection.create({ db });
    enableTenancy();
  });
  afterEach(async () => {
    disableTenancy();
    await db?.close?.();
  });

  const seed = (input: Record<string, unknown>) =>
    withTenant({ tenantId: TENANT }, async () =>
      String((await customers.create(input)).id),
    );
  const stored = (id: string) =>
    withTenant({ tenantId: TENANT }, async () => {
      const customer = await customers.get(id, { cache: false });
      const profile = customer?.profileId
        ? await profiles.get(customer.profileId, { cache: false })
        : null;
      return {
        paymentTerms: customer?.paymentTerms,
        contact: profile && {
          name: profile.name,
          email: profile.email,
          phone: (await profile.getMetadata()).phone,
        },
        contacts: await profiles.count(),
      };
    });

  /** Open the form on the served record, change `edits`, and save it. */
  const edit = async (
    id: string,
    permissions: string[],
    edits: ScreenDraft,
  ) => {
    const handler = new APIGenerator(
      {
        basePath: '/api',
        resolvePrincipal: () => ({
          tenantId: TENANT,
          allowCrossTenant: false,
          authenticated: true,
          userId: 'member',
          permissions,
        }),
      },
      { db },
    ).generateHandler();
    const url = `http://localhost/api/customers/${id}`;
    const response = await handler(new Request(url));
    expect(response.status).toBe(200);
    const record = await response.json();
    const parsed = parseDraft(
      fields,
      { ...draftFromRecord(fields, record), ...edits },
      { record },
    );
    expect(parsed.errors).toEqual({});
    const saved = await handler(
      new Request(url, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(parsed.values),
      }),
    );
    return { record, status: saved.status };
  };

  const ada = { name: 'Ada', email: 'ada@example.test', phone: '555-0100' };

  it('has the linked fields on the form', () => {
    expect(fields.map(({ name }) => name).sort()).toEqual(
      ['profileId', 'paymentTerms', ...LINKED].sort(),
    );
  });

  it.each([
    ['without', EDITOR],
    ['with', [...EDITOR, 'profiles.update']],
  ])('keeps a contact the caller cannot see, %s permission to update it', async (_name, held) => {
    const id = await seed(ada);
    const { record, status } = await edit(id, held, {
      paymentTerms: 'Net 30',
    });
    for (const name of LINKED) expect(record).not.toHaveProperty(name);
    expect(status).toBe(200);
    expect(await stored(id)).toEqual({
      paymentTerms: 'Net 30',
      contact: ada,
      contacts: 1,
    });
  });

  it('sends a value the caller typed, which the contact permission decides', async () => {
    const id = await seed(ada);
    const typed = { email: 'new@example.test' };
    expect((await edit(id, EDITOR, typed)).status).toBe(409);
    expect((await stored(id)).contact).toEqual(ada);
    expect((await edit(id, [...EDITOR, 'profiles.update'], typed)).status).toBe(
      200,
    );
    expect((await stored(id)).contact).toEqual({ ...ada, ...typed });
  });

  it('creates no contact for a customer without one', async () => {
    const id = await seed({ paymentTerms: 'Net 10' });
    const { status } = await edit(id, EDITOR, { paymentTerms: 'Net 30' });
    expect(status).toBe(200);
    expect(await stored(id)).toEqual({
      paymentTerms: 'Net 30',
      contact: null,
      contacts: 0,
    });
  });

  it('clears a value the caller could see', async () => {
    const id = await seed(ada);
    const { status } = await edit(
      id,
      [...EDITOR, 'profiles.read', 'profiles.update'],
      { phone: '' },
    );
    expect(status).toBe(200);
    expect((await stored(id)).contact).toEqual({ ...ada, phone: undefined });
  });
});
