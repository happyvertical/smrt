import { expect, it, vi } from 'vitest';
import { load } from './+page.server.js';

vi.mock('#lib/server/http.js', () => ({
  ownerOf: vi.fn().mockResolvedValue({ id: 'owner-1', tenantId: 'farm' }),
  loadError: (cause: unknown) => {
    throw cause;
  },
}));

function request(template: string) {
  const url = new URL('https://shell.example/templates');
  url.searchParams.set('template', template);
  return { url, parent: async () => ({ description: {} }) } as never;
}

it('selects an existing template for review and keeps the catalog for unknown selections', async () => {
  await expect(load(request('customers-invoices-cad'))).resolves.toMatchObject({
    templateId: 'customers-invoices-cad',
    templates: expect.arrayContaining([
      expect.objectContaining({ id: 'customers-invoices-cad' }),
    ]),
  });
  await expect(load(request('unknown'))).resolves.toMatchObject({
    templateId: null,
  });
});
