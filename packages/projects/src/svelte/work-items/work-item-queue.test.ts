// @vitest-environment jsdom
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { expect, it, vi } from 'vitest';
import type { WorkItemOperationResults } from '../../work-item-surface/operations.js';
import WorkItemQueue from './WorkItemQueue.svelte';

const id = '936e0aa1-2297-44cc-b925-000000000001';
const href = `/work/items/${id}?from=queue#details`;
const item = {
  id,
  title: 'Calibrate the gauge',
  version: 4,
  href,
  neededBy: null,
};

it('links to the exact item, suppresses double taps and removes a successful claim', async () => {
  const pending = Promise.withResolvers<WorkItemOperationResults['claim']>();
  const claim = vi.fn(() => pending.promise);
  const onchange = vi.fn();
  render(WorkItemQueue, {
    client: { list: async () => ({ items: [item] }), claim },
    onchange,
  });
  const link = await screen.findByRole('link', { name: item.title });
  expect(link.getAttribute('href')).toBe(href);
  const user = userEvent.setup();
  const button = screen.getByRole('button', { name: 'Claim' });
  await user.click(button);
  expect(button).toHaveProperty('disabled', true);
  expect(button.getAttribute('aria-busy')).toBe('true');
  await user.click(button);
  expect(claim).toHaveBeenCalledExactlyOnceWith({
    workItemId: id,
    expectedVersion: 4,
  });
  pending.resolve({
    claim: {
      workItemId: id,
      kind: 'human',
      state: 'active',
      version: 1,
      generation: 1,
      expiresAtMs: null,
    },
  });
  expect(await screen.findByText('Work item claimed.')).toBeTruthy();
  expect(screen.queryByRole('link', { name: item.title })).toBeNull();
  expect(onchange).toHaveBeenCalledExactlyOnceWith(id);
});

it('lets a person retry after denial and suppresses a nonlocal item link', async () => {
  const claim = vi.fn().mockRejectedValue(new Error('Internal detail'));
  render(WorkItemQueue, {
    client: {
      list: async () => ({
        items: [{ ...item, href: '//untrusted.test/item' }],
      }),
      claim,
    },
  });
  await screen.findByText(item.title);
  expect(screen.queryByRole('link')).toBeNull();
  const button = screen.getByRole('button', { name: 'Claim' });
  await userEvent.setup().click(button);
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Could not claim this item.',
  );
  expect(button).toHaveProperty('disabled', false);
  expect(screen.getByText(item.title)).toBeTruthy();
});
