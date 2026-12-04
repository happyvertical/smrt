// @vitest-environment jsdom

import { expect, it, vi } from 'vitest';
import ContentContributionsRoute from '../ContentContributionsRoute.svelte';
import ContentFactsRoute from '../ContentFactsRoute.svelte';
import ContentWorkspaceRoute from '../ContentWorkspaceRoute.svelte';
import { client, renderLocalized } from './review-caption-fixtures.js';

// The route computes its totals from real arrays. Keep unrelated lists out of
// this fixture so thousands of rows and form options do not enter the DOM.
vi.mock('../../components/ContentContributionForm.svelte', () => ({
  default: () => ({}),
}));
vi.mock('../../components/ContentContributionTypeManager.svelte', () => ({
  default: () => ({}),
}));
vi.mock('../../components/ContentList.svelte', () => ({ default: () => ({}) }));

it('groups all four workbench counts using the live request locale', async () => {
  const publishedRows = 12345;
  const totalRows = 23456;
  const typeCount = 34567;
  const sourceCount = 45678;
  const contents = Array.from({ length: totalRows }, (_, index) => ({
    id: `record-${index}`,
    status: index < publishedRows ? 'published' : 'draft',
  }));
  const types = Array.from({ length: typeCount }, (_, index) => ({
    id: `type-${index}`,
    key: `type-${index}`,
    label: 'Type',
  }));
  const viewClient = {
    ...client,
    contents: {
      ...client.contents,
      list: async () => ({ data: contents }),
      browseFacts: async () => ({
        data: [{ id: 'fact-1', textRaw: 'Literal fact', sourceCount }],
      }),
    },
    contentContributions: {
      ...client.contentContributions,
      getContributionTypes: async () => ({
        data: { effective: types, defaults: [], overrides: [] },
      }),
    },
  };
  const props = { embedded: true, client: viewClient };
  const contributions = renderLocalized(ContentContributionsRoute, props);
  const facts = renderLocalized(ContentFactsRoute, props);
  const workspace = renderLocalized(ContentWorkspaceRoute, props);
  const typesBadge = () =>
    Array.from(
      contributions.container.querySelectorAll(
        '.smrt-content-contributions-route__section-heading',
      ),
    )
      .find(
        (node) =>
          node.querySelector('h2')?.textContent ===
          contributions.store.t('content.contributions.types_title'),
      )
      ?.querySelector('[data-smrt-part="badge"]')?.textContent;
  const factStats = () =>
    facts.container.querySelector('.smrt-content-facts-route__fact-row-stats')
      ?.textContent;
  const totals = () =>
    Array.from(
      workspace.container.querySelectorAll(
        '.smrt-content-workspace-route__callout-card strong',
      ),
      (node) => node.textContent,
    );
  await vi.waitFor(() => {
    expect(typesBadge()).toBeDefined();
    expect(factStats()).toBeDefined();
    expect(totals()[0]).not.toBe('0');
  });
  for (const locale of ['en', 'es'] as const) {
    await Promise.all([
      contributions.setLocale(locale),
      facts.setLocale(locale),
      workspace.setLocale(locale),
    ]);
    const number = new Intl.NumberFormat(locale);
    expect.soft(typesBadge()).toBe(number.format(typeCount));
    expect.soft(factStats()).toContain(number.format(sourceCount));
    expect
      .soft(totals())
      .toEqual([number.format(totalRows), number.format(publishedRows)]);
  }
  expect(contents.filter(({ status }) => status === 'published')).toHaveLength(
    publishedRows,
  );
});
