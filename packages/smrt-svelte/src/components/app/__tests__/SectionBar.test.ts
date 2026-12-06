import { expectNoA11yViolations } from '@happyvertical/smrt-ui/test-support/a11y';
import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import {
  isSectionBarItemCurrent,
  resolveSectionBarActiveHref,
  type SectionBarItem,
} from '../section-bar.js';
import Harness from './section-bar-harness.svelte';

afterEach(() => {
  cleanup();
});

describe('section-bar path matching', () => {
  const tabs: SectionBarItem[] = [
    { id: 'overview', label: 'Overview', href: '/app/projects/1', exact: true },
    { id: 'work', label: 'Work', href: '/app/projects/1/work' },
    { id: 'work-board', label: 'Board', href: '/app/projects/1/work/board' },
  ];

  it('resolves exact root tab and longest matching child tab', () => {
    const overviewMatch = resolveSectionBarActiveHref(tabs, '/app/projects/1');
    expect(overviewMatch).toBe('/app/projects/1');
    expect(
      isSectionBarItemCurrent(tabs[0], '/app/projects/1', overviewMatch),
    ).toBe(true);
    expect(
      isSectionBarItemCurrent(tabs[1], '/app/projects/1', overviewMatch),
    ).toBe(false);

    const nestedMatch = resolveSectionBarActiveHref(
      tabs,
      '/app/projects/1/work/board/item-9',
    );
    expect(nestedMatch).toBe('/app/projects/1/work/board');
    expect(
      isSectionBarItemCurrent(
        tabs[1],
        '/app/projects/1/work/board/item-9',
        nestedMatch,
      ),
    ).toBe(false);
    expect(
      isSectionBarItemCurrent(
        tabs[2],
        '/app/projects/1/work/board/item-9',
        nestedMatch,
      ),
    ).toBe(true);
  });

  it('respects trailing slashes and explicit current override', () => {
    const best = resolveSectionBarActiveHref(tabs, '/app/projects/1/work/');
    expect(best).toBe('/app/projects/1/work');
    expect(
      isSectionBarItemCurrent(tabs[1], '/app/projects/1/work/', best),
    ).toBe(true);
    expect(
      isSectionBarItemCurrent(
        { ...tabs[0], current: true },
        '/app/projects/1/work/',
        best,
      ),
    ).toBe(true);
  });
});

describe('SectionBar & SectionPage', () => {
  it('renders breadcrumbs, status pill, active tab, badge, actions, and SectionPage cleanly', async () => {
    const { container } = render(Harness, {
      props: { currentHref: '/app/projects/1/work/123' },
    });

    const bar = container.querySelector('[data-smrt-component="SectionBar"]');
    expect(bar).toBeTruthy();
    expect(bar?.querySelector('a[href="/app/projects"]')?.textContent).toBe(
      'Projects',
    );
    expect(
      bar?.querySelector('.smrt-section-bar__crumb-label')?.textContent,
    ).toBe('jobgeni.us');
    const status = bar?.querySelector('[data-smrt-part="status"]');
    expect(status?.textContent).toBe('Operating');
    expect(status?.getAttribute('data-tone')).toBe('success');

    const nav = screen.getByRole('navigation', { name: 'Section navigation' });
    expect(nav).toBeTruthy();
    const overviewLink = screen.getByRole('link', { name: 'Overview' });
    const workLink = screen.getByRole('link', { name: /Work/ });
    expect(overviewLink.getAttribute('aria-current')).toBeNull();
    expect(workLink.getAttribute('aria-current')).toBe('page');
    expect(
      workLink.querySelector('[data-smrt-part="badge"]')?.textContent,
    ).toBe('4');

    const chatLink = screen.getByRole('link', { name: 'Chat' });
    expect(chatLink.querySelector('svg[focusable="false"]')).toBeTruthy();

    expect(screen.getByRole('link', { name: 'Review 3' })).toBeTruthy();

    const page = container.querySelector('[data-smrt-component="SectionPage"]');
    expect(page?.getAttribute('data-max-width')).toBe('wide');
    expect(page?.getAttribute('data-padding')).toBe('default');

    await expectNoA11yViolations(container);
  });

  it('supports custom prefix snippet and replaces breadcrumbs when provided', async () => {
    const { container } = render(Harness, {
      props: { useCustomPrefix: true, currentHref: '/app/projects/1' },
    });
    expect(screen.getByTestId('custom-prefix')).toBeTruthy();
    expect(
      container.querySelector('.smrt-section-bar__breadcrumbs'),
    ).toBeNull();
    expect(
      screen
        .getByRole('link', { name: 'Overview' })
        .getAttribute('aria-current'),
    ).toBe('page');
    await expectNoA11yViolations(container);
  });
});
