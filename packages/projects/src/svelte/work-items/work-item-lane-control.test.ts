// @vitest-environment jsdom
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { expect, it, vi } from 'vitest';
import type { WorkItemOperationResults } from '../../work-item-surface/operations.js';
import WorkItemLaneControl from './WorkItemLaneControl.svelte';

const id = '936e0aa1-2297-44cc-b925-000000000001';
const lane = (
  name: string,
  claimable = false,
  terminal = false,
): WorkItemOperationResults['lanes']['moves'][number] => ({
  id: `lane-${name}`,
  name,
  claimable,
  terminal,
});
const lanes = (moves: ReturnType<typeof lane>[]) =>
  vi.fn(async () => ({ version: 3, lane: lane('Draft'), moves }));
const moved = {
  item: { id, version: 4, lane: lane('Ready', true) },
};

it('leads with one primary button that is never a terminal lane', async () => {
  render(WorkItemLaneControl, {
    client: {
      lanes: lanes([
        lane('Done', false, true),
        lane('Build', true),
        lane('Review'),
      ]),
      move: vi.fn(),
    },
    workItemId: id,
  });
  expect(
    (await screen.findByRole('button', { name: 'Move to Build' })).tagName,
  ).toBe('BUTTON');
  const details = document.querySelector('details') as HTMLDetailsElement;
  expect(details.open).toBe(false);
  expect(details.querySelector('summary')?.textContent).toBe('Other lanes');
  expect(
    [...details.querySelectorAll('button')].map((b) => b.textContent?.trim()),
  ).toEqual(['Move to Done', 'Move to Review']);
});

it('prefers a lane named ready and offers no primary when only terminal lanes remain', async () => {
  const first = render(WorkItemLaneControl, {
    client: {
      lanes: lanes([lane('Build', true), lane('ready')]),
      move: vi.fn(),
    },
    workItemId: id,
  });
  await screen.findByRole('button', { name: 'Move to ready' });
  first.unmount();
  render(WorkItemLaneControl, {
    client: { lanes: lanes([lane('Done', false, true)]), move: vi.fn() },
    workItemId: id,
  });
  const summary = await screen.findByText('Move to another lane');
  expect((summary.closest('details') as HTMLDetailsElement).open).toBe(true);
  expect(
    document.querySelectorAll('[data-smrt-component] > button'),
  ).toHaveLength(0);
});

it('sends the move with the loaded version and the claim fence, disabling while pending', async () => {
  const pending = Promise.withResolvers<typeof moved>();
  const move = vi.fn(() => pending.promise);
  const onmoved = vi.fn();
  const read = lanes([lane('Ready', true)]);
  render(WorkItemLaneControl, {
    client: { lanes: read, move },
    workItemId: id,
    fence: { generation: 2, version: 5 },
    onmoved,
  });
  const user = userEvent.setup();
  const button = await screen.findByRole('button', { name: 'Move to Ready' });
  await user.click(button);
  expect(button).toHaveProperty('disabled', true);
  expect(button.getAttribute('aria-busy')).toBe('true');
  await user.click(button);
  expect(move).toHaveBeenCalledExactlyOnceWith({
    workItemId: id,
    expectedVersion: 3,
    laneId: 'lane-Ready',
    claimGeneration: 2,
    claimVersion: 5,
  });
  pending.resolve(moved);
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  await vi.waitFor(() =>
    expect(onmoved).toHaveBeenCalledExactlyOnceWith('lane-Ready', 4),
  );
});

it('uses a supplied version, shows a denial alert and lets the person retry', async () => {
  const move = vi.fn().mockRejectedValue(new Error('Internal detail'));
  render(WorkItemLaneControl, {
    client: { lanes: lanes([lane('Ready', true)]), move },
    workItemId: id,
    expectedVersion: 9,
  });
  const button = await screen.findByRole('button', { name: 'Move to Ready' });
  await userEvent.setup().click(button);
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Could not move this item.',
  );
  await vi.waitFor(() => expect(button).toHaveProperty('disabled', false));
  expect(move).toHaveBeenCalledWith({
    workItemId: id,
    expectedVersion: 9,
    laneId: 'lane-Ready',
  });
});

it('lists every lane equally when not emphasized and renders nothing without moves', async () => {
  const first = render(WorkItemLaneControl, {
    client: {
      lanes: lanes([lane('Ready', true), lane('Review')]),
      move: vi.fn(),
    },
    workItemId: id,
    emphasize: false,
  });
  await screen.findByText('Move to another lane');
  expect(screen.getAllByRole('button')).toHaveLength(2);
  first.unmount();
  const empty = lanes([]);
  const view = render(WorkItemLaneControl, {
    client: { lanes: empty, move: vi.fn() },
    workItemId: id,
  });
  await vi.waitFor(() => expect(empty).toHaveBeenCalled());
  expect(view.container.querySelector('[data-smrt-component]')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});
