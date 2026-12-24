// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { AssistantTransport } from '../assistant-transport.js';
import { followLatest } from '../follow-latest.js';
import { sharedApprovals } from '../shared-approvals.js';

describe('followLatest', () => {
  it('stays at the newest message until the reader scrolls up, and returns for a new one', async () => {
    const node = document.createElement('div');
    let height = 1000;
    Object.defineProperty(node, 'scrollHeight', { get: () => height });
    Object.defineProperty(node, 'clientHeight', { get: () => 200 });
    const grow = async () => {
      height += 300;
      node.append(document.createElement('p'));
      await Promise.resolve();
    };
    const following = followLatest(node, 'a:0');
    expect(node.scrollTop).toBe(1000);
    await grow();
    expect(node.scrollTop).toBe(1300);

    node.scrollTop = 100;
    node.dispatchEvent(new Event('scroll'));
    await grow();
    expect(node.scrollTop).toBe(100);
    following.update('a:0');
    expect(node.scrollTop).toBe(100);

    following.update('a:1');
    expect(node.scrollTop).toBe(1600);
    following.destroy();
    await grow();
    expect(node.scrollTop).toBe(1600);
  });
});

describe('sharedApprovals', () => {
  it('shares one request between cards, then reads afresh, even after a failure', async () => {
    const listApprovals = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue([]);
    const transport = { listApprovals } as unknown as AssistantTransport;
    await Promise.all([
      sharedApprovals(transport, 'one'),
      sharedApprovals(transport, 'one'),
    ]);
    expect(listApprovals).toHaveBeenCalledTimes(1);
    await expect(sharedApprovals(transport, 'one')).rejects.toThrow('offline');
    await sharedApprovals(transport, 'one');
    await sharedApprovals(transport, 'two');
    expect(listApprovals).toHaveBeenCalledTimes(4);
  });

  it('gives up on a stalled request so the cards can ask again', async () => {
    vi.useFakeTimers();
    try {
      const listApprovals = vi
        .fn()
        .mockReturnValueOnce(new Promise(() => {}))
        .mockResolvedValue([]);
      const transport = { listApprovals } as unknown as AssistantTransport;
      const stalled = sharedApprovals(transport, 'one');
      await vi.advanceTimersByTimeAsync(15_000);
      await expect(stalled).resolves.toBeUndefined();
      await expect(sharedApprovals(transport, 'one')).resolves.toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
