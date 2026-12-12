// The attention queue page and the header link, mounted (jsdom).
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import AttentionLink from '../../lib/components/AttentionLink.svelte';
import type { AttentionEntry, AttentionState } from '../../lib/ui/types.ts';
import Page from './+page.svelte';

let component: ReturnType<typeof mount>;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => {
  unmount(component);
  container.remove();
});

const entry = (
  id: string,
  kind: 'approval' | 'change',
  title: string,
): AttentionEntry => ({
  key: `${kind}:${id}`,
  sourceId: kind === 'approval' ? 'approvals' : 'changes',
  id,
  tenantId: 't1',
  recipient: { type: 'human', id: 'u1' },
  status: 'pending',
  title,
  href: kind === 'approval' ? '/approvals' : '/changes',
  data:
    kind === 'approval'
      ? { kind, summary: title, requestedBy: 'u1' }
      : { kind, group: 'g' },
});

async function page(attention: AttentionState | null) {
  component = mount(Page, {
    target: container,
    props: { data: { attention } } as never,
  });
  await tick();
}

describe('needs your attention page', () => {
  it('lists each waiting item with its link and a count', async () => {
    await page({
      ok: true,
      count: 2,
      items: [
        entry('a1', 'approval', 'Delete the old chore'),
        entry('c1', 'change', 'Add a Pet table'),
      ],
    });
    const links = [...container.querySelectorAll('a')].map((a) => [
      a.textContent?.trim(),
      a.getAttribute('href'),
    ]);
    expect(links).toEqual([
      ['Delete the old chore', '/approvals'],
      ['Add a Pet table', '/changes'],
    ]);
    expect(container.querySelector('h1')?.textContent).toContain('2');
  });

  it('says so when nothing waits', async () => {
    await page({ ok: true, count: 0, items: [] });
    expect(
      container.querySelector(
        '[data-smrt-part="empty"] > [data-smrt-component="EmptyState"]',
      )?.textContent,
    ).toContain('Nothing needs your attention.');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('says unavailable, never empty, when the read failed', async () => {
    await page({ ok: false });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'unavailable',
    );
    expect(container.textContent).not.toContain(
      'Nothing needs your attention.',
    );
    expect(container.querySelector('[data-smrt-part="empty"]')).toBeNull();
  });
});

describe('header link', () => {
  async function link(attention: AttentionState | null) {
    component = mount(AttentionLink, {
      target: container,
      props: { attention },
    });
    await tick();
  }

  it('shows the count as the accessible name', async () => {
    await link({ ok: true, count: 3, items: [] });
    const a = container.querySelector('a');
    expect(a?.getAttribute('href')).toBe('/attention');
    expect(a?.getAttribute('aria-label')).toBe('Needs your attention: 3');
  });

  it('renders nothing for zero, unavailable, or no queue (staff, signed out)', async () => {
    for (const state of [
      { ok: true as const, count: 0, items: [] },
      { ok: false as const },
      null,
    ]) {
      await link(state);
      expect(container.querySelector('a')).toBeNull();
      unmount(component);
      container.innerHTML = '';
    }
    component = mount(AttentionLink, {
      target: container,
      props: { attention: null },
    });
  });
});
