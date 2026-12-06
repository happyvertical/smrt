import { fireEvent } from '@testing-library/svelte';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TenantNav from '../admin-shell/TenantNav.svelte';
import NamedIcon from './named-icon.svelte';
import TestIcon from './test-icon.svelte';

let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  container.remove();
});

describe('TenantNav longest-match current (#4499)', () => {
  function currentHrefs(props: Record<string, unknown>): string[] {
    const component = mount(TenantNav, { target: container, props });
    try {
      return [...container.querySelectorAll('a[aria-current="page"]')].map(
        (a) => a.getAttribute('href') ?? '',
      );
    } finally {
      unmount(component);
    }
  }

  it('marks only the longest matching top-level item', () => {
    expect(
      currentHrefs({
        currentHref: '/settings/features',
        items: [
          { href: '/settings', label: 'Settings' },
          { href: '/settings/features', label: 'Features' },
        ],
      }),
    ).toEqual(['/settings/features']);
  });

  it('keeps the parent current when no longer href matches', () => {
    expect(
      currentHrefs({
        currentHref: '/settings/other',
        items: [
          { href: '/settings', label: 'Settings' },
          { href: '/settings/features', label: 'Features' },
        ],
      }),
    ).toEqual(['/settings']);
  });

  it('prefers a child or action link over a shorter parent', () => {
    expect(
      currentHrefs({
        currentHref: '/orders/open',
        items: [
          {
            href: '/orders',
            label: 'Orders',
            children: [{ href: '/orders/open', label: 'Open' }],
          },
        ],
      }),
    ).toEqual(['/orders/open']);
  });

  it('lets an explicit current override the computed match', () => {
    expect(
      currentHrefs({
        currentHref: '/settings/features',
        items: [
          { href: '/settings', label: 'Settings', current: true },
          { href: '/settings/features', label: 'Features', current: false },
        ],
      }),
    ).toEqual(['/settings']);
  });
});

describe('TenantNav', () => {
  it('draws built-in subnav icons as SVG without a host icon component', () => {
    const component = mount(TenantNav, {
      target: container,
      props: {
        navMode: 'sections-with-items',
        groups: [
          {
            heading: 'Shop',
            href: '/shop',
            items: [
              {
                href: '/orders',
                label: 'Orders',
                icon: 'shoppingBag',
                action: {
                  href: '/orders/settings',
                  label: 'Order settings',
                  icon: 'settings',
                },
                children: [
                  {
                    href: '/orders/open',
                    label: 'Open orders',
                    icon: 'receipt',
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    try {
      for (const href of ['/orders', '/orders/settings', '/orders/open']) {
        const link = container.querySelector(`a[href="${href}"]`);
        expect(
          link?.querySelector('.smrt-tenant-nav__icon svg path'),
        ).not.toBeNull();
        expect(link?.textContent).not.toMatch(/shoppingBag|receipt|settings/);
      }
    } finally {
      unmount(component);
    }
  });

  it('keeps section-only mode and offers an expanded section subnav', () => {
    const groups = [
      {
        id: 'shop',
        heading: 'Shop',
        href: '/shop',
        items: [
          { href: '/orders', label: 'Orders', icon: 'orders' },
          { href: '/customers', label: 'Customers' },
        ],
      },
    ];
    const render = (
      navMode: 'sections' | 'sections-with-items',
      collapsed = false,
    ) =>
      mount(TenantNav, {
        target: container,
        props: { groups, navMode, collapsed, currentHref: '/orders' },
      });

    const sectionsOnly = render('sections');
    expect(container.querySelectorAll('a')).toHaveLength(1);
    unmount(sectionsOnly);

    const expanded = render('sections-with-items');
    expect(container.querySelectorAll('a')).toHaveLength(3);
    expect(container.querySelector('a[href="/orders"]')).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(container.querySelector('a[href="/shop"]')).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(container.querySelector('.smrt-tenant-nav__subnav')).not.toBeNull();
    unmount(expanded);

    const rail = render('sections-with-items', true);
    expect(container.querySelectorAll('a')).toHaveLength(1);
    expect(container.querySelector('a[href="/orders"]')).toBeNull();
    unmount(rail);
  });

  it('renders named groups alongside flat links and keeps grouped active children', () => {
    const component = mount(TenantNav, {
      target: container,
      props: {
        'aria-label': 'Shop navigation',
        currentHref: '/orders/open',
        items: [{ href: '/home', label: 'Home' }],
        groups: [
          {
            heading: 'Floor',
            items: [
              {
                href: '/orders',
                label: 'Orders',
                children: [{ href: '/orders/open', label: 'Open orders' }],
              },
            ],
          },
          { heading: 'Office', items: [] },
        ],
      },
    });
    try {
      expect(container.querySelector('nav')).toHaveAttribute(
        'aria-label',
        'Shop navigation',
      );
      expect(
        container.querySelector('details[aria-label="Floor"]'),
      ).not.toBeNull();
      expect(container.querySelectorAll('details')).toHaveLength(2);
      expect(container.querySelector('a[href="/orders/open"]')).toHaveAttribute(
        'aria-current',
        'page',
      );
      expect(container.querySelectorAll('a')).toHaveLength(3);
    } finally {
      unmount(component);
    }
  });
  it('keeps collapsed group summaries named and independent of navigation links', () => {
    const component = mount(TenantNav, {
      target: container,
      props: {
        items: [],
        collapsed: true,
        groups: [
          { heading: 'Floor', items: [{ href: '/tasks', label: 'Tasks' }] },
        ],
      },
    });
    try {
      const summary = container.querySelector('summary');
      expect(summary?.textContent).toContain('Floor');
      expect(container.querySelector('details')).toHaveAttribute('open');
      expect(container.querySelectorAll('a')).toHaveLength(1);
    } finally {
      unmount(component);
    }
  });

  it('accepts per-instance touch density while leaving the default inherited', () => {
    const component = mount(TenantNav, {
      target: container,
      props: { density: 'touch', items: [{ href: '/tasks', label: 'Tasks' }] },
    });
    try {
      expect(container.querySelector('nav')).toHaveAttribute(
        'data-density',
        'touch',
      );
    } finally {
      unmount(component);
    }
  });

  it('renders custom icon components for nav items', () => {
    const component = mount(TenantNav, {
      target: container,
      props: {
        currentHref: '/admin/tasks',
        iconComponent: TestIcon,
        items: [
          { href: '/admin/tasks', icon: 'tasks', label: 'Tasks' },
          {
            href: '/admin/opportunities',
            icon: 'briefcase',
            label: 'Opportunities',
          },
        ],
      },
    });

    try {
      expect(
        container.querySelectorAll('[data-testid="custom-icon"]'),
      ).toHaveLength(2);
      expect(
        container.querySelector('a[aria-current="page"]')?.textContent,
      ).toContain('Tasks');
    } finally {
      unmount(component);
    }
  });

  it('marks items that need attention with a labelled dot', () => {
    const component = mount(TenantNav, {
      target: container,
      props: {
        currentHref: '/admin/tasks',
        items: [
          { href: '/admin/tasks', label: 'Tasks' },
          {
            href: '/admin/jobs',
            label: 'Jobs',
            attention: 'A background job failed recently',
          },
          { href: '/admin/health', label: 'Health', attention: true },
        ],
      },
    });

    try {
      const links = [...container.querySelectorAll('a')];
      expect(links[0].querySelector('[data-attention]')).toBeNull();
      expect(links[1].querySelector('[data-attention]')).not.toBeNull();
      expect(
        links[1].querySelector('[data-attention]')?.getAttribute('aria-hidden'),
      ).toBe('true');
      expect(links[1].textContent).toContain(
        '(A background job failed recently)',
      );
      expect(links[2].textContent).toContain('(Needs attention)');
    } finally {
      unmount(component);
    }
  });

  it('keeps the attention dot on a collapsed icon link', () => {
    const component = mount(TenantNav, {
      target: container,
      props: {
        collapsed: true,
        iconComponent: TestIcon,
        items: [
          { href: '/admin/jobs', icon: 'jobs', label: 'Jobs', attention: true },
        ],
      },
    });

    try {
      const link = container.querySelector('a');
      expect(link?.querySelector('[data-attention]')).not.toBeNull();
      expect(link?.textContent).toContain('Jobs');
      expect(link?.textContent).toContain('(Needs attention)');
    } finally {
      unmount(component);
    }
  });

  it('uses top-level icon links when collapsed', () => {
    const component = mount(TenantNav, {
      target: container,
      props: {
        collapsed: true,
        currentHref: '/admin/experience',
        iconComponent: TestIcon,
        items: [
          {
            href: '/admin/resume',
            icon: 'file-text',
            label: 'Career',
            children: [
              {
                href: '/admin/experience',
                icon: 'briefcase',
                label: 'Experience',
              },
            ],
          },
        ],
      },
    });

    try {
      expect(
        container.querySelector('.smrt-tenant-nav--collapsed'),
      ).not.toBeNull();
      expect(
        container.querySelectorAll('[data-testid="custom-icon"]'),
      ).toHaveLength(1);
      expect(container.querySelector('a[href="/admin/experience"]')).toBeNull();
      const parentLink = container.querySelector('a[href="/admin/resume"]');
      expect(parentLink).not.toHaveAttribute('aria-current');
      expect(parentLink).toHaveClass('smrt-tenant-nav__link--visible-active');
      expect(
        container.querySelector('a[href="/admin/resume"]'),
      ).toHaveAttribute('title', 'Career');
    } finally {
      unmount(component);
    }
  });

  it('renders a placeholder glyph for iconless collapsed items', () => {
    const component = mount(TenantNav, {
      target: container,
      props: {
        collapsed: true,
        currentHref: '/admin/memory',
        items: [{ href: '/admin/memory', label: 'Memory' }],
      },
    });

    try {
      const link = container.querySelector('a[href="/admin/memory"]');
      const placeholder = link?.querySelector(
        '.smrt-tenant-nav__icon--placeholder svg path',
      );

      expect(placeholder).not.toBeNull();
      expect(link?.textContent?.trim()).toBe('Memory');
      expect(link).toHaveAttribute('aria-current', 'page');
    } finally {
      unmount(component);
    }
  });

  it('marks the current item with aria-current and no placeholder when expanded', () => {
    const component = mount(TenantNav, {
      target: container,
      props: {
        currentHref: '/a',
        items: [
          { href: '/a', label: 'A', icon: 'users' },
          { href: '/b', label: 'B' },
        ],
      },
    });
    try {
      expect(container.querySelector('a[href="/a"]')).toHaveAttribute(
        'aria-current',
        'page',
      );
      expect(container.querySelector('a[href="/a"] svg path')).not.toBeNull();
      expect(
        container.querySelector('.smrt-tenant-nav__icon--placeholder'),
      ).toBeNull();
    } finally {
      unmount(component);
    }
  });

  describe('item action', () => {
    const groups = [
      {
        heading: 'Sales',
        items: [
          {
            href: '/sales',
            label: 'Sales Orders',
            action: {
              href: '/sales/options',
              label: 'Sales options',
              visibility: 'active' as const,
            },
          },
          { href: '/sales/reports', label: 'Reports' },
        ],
      },
      { heading: 'Stock', items: [{ href: '/stock', label: 'Stock' }] },
    ];

    function render(props: Record<string, unknown>) {
      return mount(TenantNav, { target: container, props });
    }

    it('renders a separate link with its accessible name and tooltip', () => {
      const component = render({
        currentHref: '/sales',
        items: [
          {
            href: '/home',
            label: 'Home',
            action: { href: '/home/settings', label: 'Home settings' },
          },
        ],
      });
      try {
        const action = container.querySelector('a[aria-label="Home settings"]');
        expect(action).toHaveAttribute('href', '/home/settings');
        expect(action).toHaveAttribute('title', 'Home settings');
        expect(action?.closest('a[href="/home"]')).toBeNull();
        // Default icon is an SVG gear (no text glyph) when no iconComponent is given.
        expect(action?.textContent?.trim()).toBe('');
        expect(action?.querySelector('svg path')).not.toBeNull();
      } finally {
        unmount(component);
      }
    });

    it('uses the icon component with the default or supplied icon name', () => {
      const component = render({
        iconComponent: NamedIcon,
        items: [
          {
            href: '/a',
            label: 'A',
            action: { href: '/a/x', label: 'A default' },
          },
          {
            href: '/b',
            label: 'B',
            action: { href: '/b/x', label: 'B custom', icon: 'wrench' },
          },
        ],
      });
      try {
        const html = (label: string) =>
          container.querySelector(`a[aria-label="${label}"]`)?.innerHTML;
        expect(html('A default')).toContain('data-icon="settings"');
        expect(html('B custom')).toContain('data-icon="wrench"');
      } finally {
        unmount(component);
      }
    });

    it("hides a visibility 'active' action until the group is current", () => {
      const away = render({ currentHref: '/stock', groups });
      try {
        expect(
          container.querySelector('[aria-label="Sales options"]'),
        ).toBeNull();
      } finally {
        unmount(away);
      }
      const sibling = render({ currentHref: '/sales/reports', groups });
      try {
        expect(
          container.querySelector('a[aria-label="Sales options"]'),
        ).not.toBeNull();
      } finally {
        unmount(sibling);
      }
    });

    it('marks the action current on its own page', () => {
      const component = render({ currentHref: '/sales/options', groups });
      try {
        expect(
          container.querySelector('a[aria-label="Sales options"]'),
        ).toHaveAttribute('aria-current', 'page');
        expect(
          container.querySelector('a[href="/sales/reports"]'),
        ).not.toHaveAttribute('aria-current');
      } finally {
        unmount(component);
      }
    });

    it('shows a top-level active action when a child is current', () => {
      const items = [
        {
          href: '/orders',
          label: 'Orders',
          children: [{ href: '/orders/open', label: 'Open' }],
          action: {
            href: '/orders-settings',
            label: 'Orders settings',
            visibility: 'active' as const,
          },
        },
      ];
      const away = render({ currentHref: '/other', items });
      try {
        expect(
          container.querySelector('[aria-label="Orders settings"]'),
        ).toBeNull();
      } finally {
        unmount(away);
      }
      const child = render({ currentHref: '/orders/open', items });
      try {
        expect(
          container.querySelector('a[aria-label="Orders settings"]'),
        ).not.toBeNull();
      } finally {
        unmount(child);
      }
    });

    it('omits actions from the collapsed nav', () => {
      const component = render({
        currentHref: '/sales',
        collapsed: true,
        groups,
        items: [
          {
            href: '/home',
            label: 'Home',
            action: { href: '/home/settings', label: 'Home settings' },
          },
        ],
      });
      try {
        expect(container.querySelector('[aria-label$="options"]')).toBeNull();
        expect(
          container.querySelector('[aria-label="Home settings"]'),
        ).toBeNull();
        expect(container.querySelector('a[href="/sales/options"]')).toBeNull();
      } finally {
        unmount(component);
      }
    });
  });

  describe('palette presentation (Tools + Layers)', () => {
    it('renders primary items as tool grid tiles and stacked context layers below with independent badge action', () => {
      const onBadgeClick = vi.fn((event: MouseEvent) => {
        event.preventDefault();
      });
      const component = mount(TenantNav, {
        target: container,
        props: {
          navPresentation: 'palette',
          currentHref: '/projects/p1',
          items: [
            { href: '/home', label: 'Home', icon: 'home', exact: true },
            {
              href: '/questions',
              label: 'Questions',
              icon: 'info',
              badge: 4,
              badgeLabel: '4 open questions',
              tone: 'warning',
              attention: true,
            },
          ],
          groups: [
            {
              id: 'projects',
              heading: 'Projects',
              href: '/projects',
              icon: 'folder',
              items: [
                {
                  id: 'project:p1',
                  href: '/projects/p1',
                  label: 'Alpha Site',
                  icon: 'folder',
                  kind: 'project',
                  action: {
                    href: '/questions?project=p1&review=1',
                    label: 'Review 2 unanswered questions for Alpha Site',
                    badge: 2,
                    tone: 'warning',
                    onclick: onBadgeClick,
                  },
                  children: [
                    {
                      id: 'chat:s1',
                      href: '/projects/p1?thread=s1',
                      label: 'Checkout bug triage',
                      status: 'Active',
                      tone: 'info',
                      kind: 'session',
                    },
                  ],
                },
              ],
            },
          ],
        },
      });
      try {
        const navEl = container.querySelector('nav');
        expect(navEl).toHaveAttribute('data-nav-presentation', 'palette');
        expect(navEl).toHaveClass('smrt-tenant-nav--palette');

        // Top tools include Home, Questions, and non-layer Projects group link.
        const tools = container.querySelectorAll('.smrt-tenant-nav__tool');
        expect(tools).toHaveLength(3);
        expect(tools[1].getAttribute('title')).toBe(
          'Questions (4 open questions)',
        );
        expect(tools[1].querySelector('[data-attention]')).not.toBeNull();
        expect(tools[2]).toHaveAttribute('aria-current', 'true');

        // Project link and its unanswered question badge are sibling links (never nested).
        const projectLink = container.querySelector(
          'a[href="/projects/p1"]',
        ) as HTMLAnchorElement;
        const badgeLink = container.querySelector(
          'a[aria-label="Review 2 unanswered questions for Alpha Site"]',
        ) as HTMLAnchorElement;
        expect(projectLink).not.toBeNull();
        expect(badgeLink).not.toBeNull();
        expect(badgeLink.getAttribute('href')).toBe(
          '/questions?project=p1&review=1',
        );
        expect(projectLink.contains(badgeLink)).toBe(false);
        expect(badgeLink.textContent).toContain('2');

        // Clicking badge fires onclick without triggering navigation.
        fireEvent.click(badgeLink);
        expect(onBadgeClick).toHaveBeenCalledTimes(1);

        // Parent row orders link first, badge action middle, and chevron toggle on the right.
        // Individual project sublayers default to collapsed (aria-expanded="false").
        const projectRow = projectLink.closest(
          '.smrt-tenant-nav__row',
        ) as HTMLElement;
        const rowChildren = Array.from(projectRow.children);
        const subToggle = container.querySelector(
          'button[aria-label="Expand Alpha Site"]',
        ) as HTMLButtonElement;
        expect(subToggle).not.toBeNull();
        expect(subToggle.getAttribute('aria-expanded')).toBe('false');
        expect(rowChildren.indexOf(projectLink)).toBeLessThan(
          rowChildren.indexOf(badgeLink),
        );
        expect(rowChildren.indexOf(badgeLink)).toBeLessThan(
          rowChildren.indexOf(subToggle),
        );
        expect(
          container.querySelector('a[href="/projects/p1?thread=s1"]'),
        ).toBeNull();

        // Expanding sub-layer toggle reveals child sessions while keeping project row visible.
        fireEvent.click(subToggle);
        flushSync();
        expect(
          container
            .querySelector('button[aria-label="Collapse Alpha Site"]')
            ?.getAttribute('aria-expanded'),
        ).toBe('true');

        // Session sub-row preserves semantic data-nav-kind + status badge when explicitly supplied.
        const sessionLink = container.querySelector(
          'a[href="/projects/p1?thread=s1"]',
        );
        expect(sessionLink).not.toBeNull();
        expect(sessionLink?.getAttribute('data-nav-kind')).toBe('session');
        expect(sessionLink?.textContent).toContain('Checkout bug triage');
        expect(
          sessionLink?.querySelector('.smrt-tenant-nav__status')?.textContent,
        ).toBe('Active');

        // Collapsing again hides child sessions while keeping project row visible.
        const collapseToggle = container.querySelector(
          'button[aria-label="Collapse Alpha Site"]',
        ) as HTMLButtonElement;
        fireEvent.click(collapseToggle);
        flushSync();
        expect(
          container.querySelector('a[href="/projects/p1?thread=s1"]'),
        ).toBeNull();
        expect(
          container.querySelector('a[href="/projects/p1"]'),
        ).not.toBeNull();
      } finally {
        unmount(component);
      }
    });

    it('collapses palette tools cleanly to an icon rail without duplicate group links', () => {
      const component = mount(TenantNav, {
        target: container,
        props: {
          navPresentation: 'palette',
          collapsed: true,
          currentHref: '/projects',
          items: [{ href: '/home', label: 'Home', icon: 'home', exact: true }],
          groups: [
            {
              id: 'projects',
              heading: 'Projects',
              href: '/projects',
              icon: 'folder',
              items: [
                {
                  href: '/projects/p1',
                  label: 'Alpha Site',
                  kind: 'project',
                },
              ],
            },
            {
              id: 'pinned-project',
              heading: 'Pinned Layer',
              href: '/pinned',
              kind: 'layer',
              icon: 'layers',
              items: [{ href: '/pinned/1', label: 'Spec' }],
            },
          ],
        },
      });
      try {
        expect(
          container.querySelectorAll('.smrt-tenant-nav__tool'),
        ).toHaveLength(2);
        // 'Projects' is in top tools so it is not duplicated in collapsed layers;
        // 'Pinned Layer' (kind: 'layer') appears once in collapsed rail.
        expect(container.querySelectorAll('a[href="/projects"]')).toHaveLength(
          1,
        );
        expect(container.querySelectorAll('a[href="/pinned"]')).toHaveLength(1);
        expect(container.querySelector('a[href="/projects/p1"]')).toBeNull();
      } finally {
        unmount(component);
      }
    });

    it('keeps project sublayers collapsed by default and toggles them in both contextual-tree and palette modes', () => {
      for (const navPresentation of ['contextual-tree', 'palette'] as const) {
        const component = mount(TenantNav, {
          target: container,
          props: {
            navPresentation,
            currentHref: '/projects/p1',
            groups: [
              {
                id: 'projects',
                heading: 'Projects',
                href: '/projects',
                items: [
                  {
                    id: 'project:p1',
                    href: '/projects/p1',
                    label: 'Alpha Site',
                    kind: 'project',
                    children: [
                      {
                        id: 'chat:s1',
                        href: '/projects/p1?thread=s1',
                        label: 'Checkout bug triage',
                        kind: 'session',
                      },
                    ],
                  },
                ],
              },
            ],
          },
        });
        try {
          const toggle = container.querySelector(
            'button[aria-label="Expand Alpha Site"]',
          ) as HTMLButtonElement;
          expect(toggle).not.toBeNull();
          expect(toggle.getAttribute('aria-expanded')).toBe('false');
          expect(
            container.querySelector('a[href="/projects/p1?thread=s1"]'),
          ).toBeNull();

          fireEvent.click(toggle);
          flushSync();
          expect(
            container
              .querySelector('button[aria-label="Collapse Alpha Site"]')
              ?.getAttribute('aria-expanded'),
          ).toBe('true');
          expect(
            container.querySelector('a[href="/projects/p1?thread=s1"]'),
          ).not.toBeNull();
        } finally {
          unmount(component);
        }
      }
    });

    it('honors explicit ShellNavGroup.current overrides over URL matching in both presentations', () => {
      const groups = [
        {
          id: 'projects',
          heading: 'Projects',
          href: '/projects',
          current: false,
          items: [{ href: '/projects/p1', label: 'Alpha Site' }],
        },
        {
          id: 'inbox',
          heading: 'Inbox',
          href: '/inbox',
          current: true,
          items: [{ href: '/inbox/1', label: 'Question' }],
        },
      ];

      // Palette presentation: top tools & layer headers respect current=false/true.
      const paletteComp = mount(TenantNav, {
        target: container,
        props: {
          navPresentation: 'palette',
          currentHref: '/projects',
          groups,
        },
      });
      try {
        const projectsTool = container.querySelector(
          '.smrt-tenant-nav__tool[href="/projects"]',
        );
        const inboxTool = container.querySelector(
          '.smrt-tenant-nav__tool[href="/inbox"]',
        );
        const projectsLayerLink = container.querySelector(
          '.smrt-tenant-nav__layer-link[href="/projects"]',
        );
        const inboxLayerLink = container.querySelector(
          '.smrt-tenant-nav__layer-link[href="/inbox"]',
        );
        expect(projectsTool).not.toHaveAttribute('aria-current');
        expect(projectsTool).not.toHaveClass(
          'smrt-tenant-nav__link--visible-active',
        );
        expect(projectsLayerLink).not.toHaveAttribute('aria-current');
        expect(inboxTool).toHaveAttribute('aria-current', 'page');
        expect(inboxLayerLink).toHaveAttribute('aria-current', 'true');
      } finally {
        unmount(paletteComp);
      }

      // Contextual-tree sections presentation: section links respect current=false/true.
      const treeComp = mount(TenantNav, {
        target: container,
        props: {
          navPresentation: 'contextual-tree',
          navMode: 'sections',
          currentHref: '/projects',
          groups,
        },
      });
      try {
        const projectsSection = container.querySelector(
          '.smrt-tenant-nav__section-link[href="/projects"]',
        );
        const inboxSection = container.querySelector(
          '.smrt-tenant-nav__section-link[href="/inbox"]',
        );
        expect(projectsSection).not.toHaveAttribute('aria-current');
        expect(projectsSection).not.toHaveClass(
          'smrt-tenant-nav__link--visible-active',
        );
        expect(inboxSection).toHaveAttribute('aria-current', 'true');
      } finally {
        unmount(treeComp);
      }
    });

    it('preserves top-level item child links and actions when switching from contextual-tree to palette', () => {
      const items = [
        {
          id: 'project:top',
          href: '/projects/top',
          label: 'Top Project',
          icon: 'folder',
          kind: 'project' as const,
          action: {
            href: '/questions?project=top',
            label: 'Top Project questions',
            badge: 3,
          },
          children: [
            {
              id: 'chat:top-1',
              href: '/projects/top?thread=1',
              label: 'Top Thread',
              kind: 'session' as const,
            },
          ],
        },
      ];
      const paletteComp = mount(TenantNav, {
        target: container,
        props: {
          navPresentation: 'palette',
          currentHref: '/projects/top',
          items,
        },
      });
      try {
        expect(
          container.querySelector(
            '.smrt-tenant-nav__tool[href="/projects/top"]',
          ),
        ).not.toBeNull();
        expect(
          container.querySelector('a[aria-label="Top Project questions"]'),
        ).not.toBeNull();
        const toggle = container.querySelector(
          'button[aria-label="Expand Top Project"]',
        ) as HTMLButtonElement;
        expect(toggle).not.toBeNull();
        fireEvent.click(toggle);
        flushSync();
        expect(
          container.querySelector('a[href="/projects/top?thread=1"]'),
        ).not.toBeNull();
      } finally {
        unmount(paletteComp);
      }
    });
  });
});
