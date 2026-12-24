import type { AssistantTransport } from '@happyvertical/smrt-chat/svelte';
import type { Cookbook } from '@happyvertical/smrt-types';
import { createDataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { ShortcutEntry } from '../../overview/widgets/data.js';
import { SHELL_ICON_PATHS } from '../../workspace/admin-shell/shell-icons.js';
import { narrowCatalog } from '../catalog.js';
import type { CookbookCatalog } from '../types.js';
import Harness from './app-harness.svelte';
import AssistantFixture from './assistant-fixture.svelte';
import { readFixture, workspaceCatalog } from './workspace-catalog.js';

let catalog: CookbookCatalog;
const cookbook = readFixture('bakery') as Cookbook;
beforeAll(async () => {
  catalog = narrowCatalog(await workspaceCatalog(), cookbook);
}, 120_000);

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('CookbookApp', () => {
  it('owns the assistant panel and phone opener using the host transport and registry', async () => {
    render(Harness, {
      cookbook,
      catalog,
      sectionId: 'custom:shop',
      assistant: {
        component: AssistantFixture,
        registry: createDataSurfaceRegistry(),
        transport: {} as AssistantTransport,
        toolPresentation: 'generic',
        speakReplies: true,
        introduction: {
          lists: [],
          actions: [],
          configured: true,
          textOnly: true,
        },
      },
    });
    const dock = await screen.findByTestId('assistant-dock');
    expect(dock.dataset.context).toBe('server');
    expect(dock.dataset.registry).toBe('true');
    expect(dock.dataset.transport).toBe('true');
    expect(dock.dataset.toolPresentation).toBe('generic');
    expect(dock.dataset.speakReplies).toBe('true');
    expect(dock.dataset.textOnly).toBe('true');
    // The dock stops dictation when the page beside it changes.
    expect(dock.dataset.href).toMatch(/^\/s\//);
    const toggles = screen.getAllByRole('button', { name: 'Assistant' });
    expect(toggles.length).toBeGreaterThan(0);
    const before = dock.dataset.visible;
    await fireEvent.click(toggles[0]);
    await waitFor(() => expect(dock.dataset.visible).not.toBe(before));
  });

  it('forwards the host speech source to the dock, and none when the host has none', async () => {
    const dictation = vi.fn();
    const props = {
      cookbook,
      catalog,
      sectionId: 'custom:shop',
    };
    const assistant = {
      component: AssistantFixture,
      registry: createDataSurfaceRegistry(),
      transport: {} as AssistantTransport,
    };
    const { unmount } = render(Harness, {
      ...props,
      assistant: { ...assistant, dictation },
    });
    expect(
      (await screen.findByTestId('assistant-dock')).dataset.dictation,
    ).toBe('source');
    unmount();
    render(Harness, {
      ...props,
      assistant: {
        ...assistant,
        dictation: null,
        transcribe: vi.fn(),
        dictationSetup: { state: 'needed', language: '', download: vi.fn() },
      },
    });
    const { dataset } = await screen.findByTestId('assistant-dock');
    expect(dataset.dictation).toBe('none');
    expect(dataset.transcribe).toBe('function');
    expect(dataset.dictationSetup).toBe('needed');
  });

  it('renders the assistant recipe only through the authenticated host panel', async () => {
    const resolveExport = vi.fn(() => AssistantFixture);
    render(Harness, {
      cookbook: {
        ...cookbook,
        recipes: [...cookbook.recipes, 'chat.assistant'],
      },
      catalog: await workspaceCatalog(),
      sectionId: 'custom:shop',
      resolveExport,
      assistant: {
        component: AssistantFixture,
        registry: createDataSurfaceRegistry(),
        transport: {} as AssistantTransport,
      },
    });
    await screen.findByTestId('assistant-dock');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getAllByTestId('assistant-dock')).toHaveLength(1);
    expect(resolveExport).not.toHaveBeenCalledWith(
      '@happyvertical/smrt-chat/svelte',
      'AssistantDock',
    );
  });

  it('does not mount or poll an assistant in embed/plugin mode', async () => {
    render(Harness, {
      cookbook,
      catalog,
      sectionId: 'custom:shop',
      embed: true,
      assistant: {
        component: AssistantFixture,
        registry: createDataSurfaceRegistry(),
        transport: {} as AssistantTransport,
      },
    });
    await screen.findByRole('heading', { name: 'Shop', level: 1 });
    expect(screen.queryByTestId('assistant-dock')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Assistant' })).toBeNull();
  });
  it.each([
    ['receipt', 'receipt'],
    [undefined, 'users'],
    ['futureHostIcon', 'folder'],
  ] as const)('renders layout icon %s beside the entry label', async (icon, expected) => {
    const changed = structuredClone(cookbook);
    changed.layout ??= { version: 1 };
    changed.layout.items = {
      ...changed.layout.items,
      'item:commerce:Customer': { label: 'Clients', ...(icon ? { icon } : {}) },
    };
    render(Harness, { cookbook: changed, catalog, sectionId: 'custom:shop' });
    await waitFor(() => {
      const main = document.querySelector(
        'main[data-smrt-component="CookbookSectionPage"]',
      ) as HTMLElement;
      const label = within(main).getByText('Clients');
      const link = label.closest('a');
      expect(link?.getAttribute('href')).toBe('/m/commerce/Customer/');
      expect(
        link?.querySelector('[aria-hidden="true"] path')?.getAttribute('d'),
      ).toBe(SHELL_ICON_PATHS[expected]);
    });
    // The drawer uses the same resolved navigation icon next to the label.
    const drawer = document.querySelector('[data-smrt-component="TenantNav"]');
    const link = drawer?.querySelector('a[href="/m/commerce/Customer/"]');
    expect(link?.textContent).toContain('Clients');
    expect(link?.querySelector('path')?.getAttribute('d')).toBe(
      SHELL_ICON_PATHS[expected],
    );
  });

  it('renders fileText when neither the layout nor the recipe chooses an icon', async () => {
    const simple: CookbookCatalog = {
      recipes: [
        {
          id: 'test.menu',
          label: 'Menu',
          models: ['@test/app:Note'],
          nav: [{ model: '@test/app:Note', label: 'Notes' }],
        },
      ],
      models: [{ id: '@test/app:Note', name: 'Note', packageId: 'app' }],
    };
    const doc: Cookbook = {
      $schema: cookbook.$schema,
      version: 1,
      recipes: ['test.menu'],
      features: [],
      policies: [],
    };
    render(Harness, {
      cookbook: doc,
      catalog: simple,
      sectionId: 'section:test.menu',
    });
    await waitFor(() => {
      const link = document.querySelector(
        'main[data-smrt-component="CookbookSectionPage"] a[href="/m/app/Note/"]',
      );
      expect(link?.textContent).toContain('Notes');
      expect(link?.querySelector('path')?.getAttribute('d')).toBe(
        SHELL_ICON_PATHS.fileText,
      );
    });
  });

  it("lists the cookbook's sections in the sidebar and renders the section page", async () => {
    render(Harness, { cookbook, catalog, sectionId: 'custom:shop' });

    // navMode sections: one link per section, named as the layout names them.
    await screen.findByRole('heading', { level: 1, name: 'Shop' });
    for (const label of [
      'Shop',
      'Wholesale',
      'Kitchen',
      'Buying',
      'Accounting',
    ]) {
      expect(
        screen.getAllByRole('link', { name: label }).length,
      ).toBeGreaterThan(0);
    }
    // Section links go to the section pages.
    expect(
      screen
        .getAllByRole('link', { name: 'Wholesale' })[0]
        ?.getAttribute('href'),
    ).toBe('/s/custom-wholesale/');

    // The section page: its title, and the entries as shortcut cards once the
    // overview's widgets have loaded.
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Shop' }),
    ).toBeTruthy();
    await waitFor(() => {
      const main = document.querySelector(
        'main[data-smrt-component="CookbookSectionPage"]',
      ) as HTMLElement;
      expect(within(main).getByText('Orders')).toBeTruthy();
      expect(within(main).getByText('Customers')).toBeTruthy();
    });
    const orders = within(
      document.querySelector(
        'main[data-smrt-component="CookbookSectionPage"]',
      ) as HTMLElement,
    ).getByText('Orders');
    expect(orders.closest('a')?.getAttribute('href')).toBe(
      '/m/commerce/Order/',
    );
  });

  it('applies the brand theme from the cookbook', async () => {
    render(Harness, { cookbook, catalog, sectionId: 'custom:shop' });
    await screen.findByRole('heading', { level: 1, name: 'Shop' });
    await waitFor(() => {
      expect(
        document.querySelector('[data-theme="cookbook-brand-b45309-georgia"]'),
      ).toBeTruthy();
    });
  });

  it('passes the cookbook radius, density and contrast to the theme provider', async () => {
    const themed: Cookbook = {
      ...cookbook,
      theme: {
        preset: 'glass',
        borderRadius: 'xl',
        density: 'touch',
        contrast: 'more',
      },
    };
    render(Harness, { cookbook: themed, catalog, sectionId: 'custom:shop' });
    await screen.findByRole('heading', { level: 1, name: 'Shop' });
    await waitFor(() => {
      const root = document.querySelector<HTMLElement>(
        '[data-smrt-component="ThemeProvider"]',
      );
      expect(root?.getAttribute('data-theme')).toBe('glass');
      expect(root?.getAttribute('data-density')).toBe('touch');
      expect(root?.getAttribute('data-contrast')).toBe('more');
      expect(root?.getAttribute('style')).toContain(
        '--smrt-control-radius: var(--smrt-radius-xl)',
      );
    });
  });

  it('passes the cookbook palette to the theme provider as the app default', async () => {
    const themed: Cookbook = {
      ...cookbook,
      theme: { preset: 'glass', palette: 'teal' },
    };
    render(Harness, { cookbook: themed, catalog, sectionId: 'custom:shop' });
    await screen.findByRole('heading', { level: 1, name: 'Shop' });
    await waitFor(() => {
      const root = document.querySelector<HTMLElement>(
        '[data-smrt-component="ThemeProvider"]',
      );
      expect(root?.getAttribute('data-palette')).toBe('teal');
      expect(root?.hasAttribute('data-palette-picked')).toBe(false);
    });
  });

  it('hands overview edits to oncookbookchange', async () => {
    const changes: Cookbook[] = [];
    render(Harness, {
      cookbook,
      catalog,
      sectionId: 'custom:shop',
      oncookbookchange: (next: Cookbook) => changes.push(next),
    });
    await screen.findByRole('heading', { level: 1, name: 'Shop' });
    await fireEvent.click(screen.getByText('save-override'));
    expect(changes).toHaveLength(1);
    expect(changes[0]?.overviews?.['custom:shop']).toMatchObject({
      version: 1,
      added: [{ id: 'w1', type: 'note' }],
    });
    // The rest of the cookbook is untouched, layout included.
    expect(changes[0]?.layout).toEqual(cookbook.layout);
    expect(changes[0]?.recipes).toEqual(cookbook.recipes);
    // Reset stores nothing: the key disappears.
    await fireEvent.click(screen.getByText('reset-override'));
    expect(changes[1]?.overviews).toBeUndefined();
  });

  it('says so when the section is not in the app', async () => {
    render(Harness, { cookbook, catalog, sectionId: 'custom:missing' });
    expect(await screen.findByText('Section not found')).toBeTruthy();
  });

  describe('section page presentation (#3888)', () => {
    const shortcuts = () =>
      document.querySelector('[data-smrt-component="ShortcutsWidget"]');

    it('draws shortcuts with existing themed cards by default', async () => {
      render(Harness, { cookbook, catalog, sectionId: 'custom:shop' });
      await waitFor(() => expect(shortcuts()).toBeTruthy());
      expect(shortcuts()?.getAttribute('data-presentation')).toBe('card');
      expect(
        document
          .querySelector('[data-smrt-component="OverviewGrid"]')
          ?.getAttribute('data-presentation'),
      ).toBe('card');
    });

    it('keeps explicit presentation="plain" available', async () => {
      render(Harness, {
        cookbook,
        catalog,
        sectionId: 'custom:shop',
        presentation: 'plain',
      });
      await waitFor(() => expect(shortcuts()).toBeTruthy());
      expect(shortcuts()?.getAttribute('data-presentation')).toBe('plain');
      expect(
        document
          .querySelector('[data-smrt-component="OverviewGrid"]')
          ?.getAttribute('data-presentation'),
      ).toBe('plain');
    });

    it('renders the heading snippet in place of the default header', async () => {
      render(Harness, {
        cookbook,
        catalog,
        sectionId: 'custom:shop',
        customHeading: true,
      });
      expect((await screen.findByTestId('custom-heading')).textContent).toBe(
        'Custom Shop',
      );
      expect(
        document.querySelector(
          '[data-smrt-component="CookbookSectionPage"] > header',
        ),
      ).toBeNull();
    });

    it('shows host-supplied shortcut counts through the shell path', async () => {
      render(Harness, {
        cookbook,
        catalog,
        sectionId: 'custom:shop',
        loaders: {
          shortcuts: async (_ctx: unknown, defaults: ShortcutEntry[]) =>
            defaults.map((entry) => ({ ...entry, count: 7 })),
        },
      });
      await waitFor(() =>
        expect(screen.getAllByText('7 records').length).toBeGreaterThan(0),
      );
    });
  });
});

it('keeps the mounted WebMCP opt-out while mounting the assistant', async () => {
  const registerTool = vi.fn();
  Object.defineProperty(document, 'modelContext', {
    value: { registerTool },
    configurable: true,
  });
  const props = {
    cookbook,
    catalog,
    sectionId: 'custom:shop',
    assistant: {
      component: AssistantFixture,
      registry: createDataSurfaceRegistry(),
      transport: {} as AssistantTransport,
    },
  };
  try {
    const view = render(Harness, { ...props, webmcp: { ui: false } });
    await screen.findByTestId('assistant-dock');
    expect.soft(registerTool).not.toHaveBeenCalled();
    await view.rerender({ webmcp: { ui: { prefix: 'enabled_' } } });
    await waitFor(() =>
      expect(
        registerTool.mock.calls.some(
          ([tool]) => tool.name === 'enabled_list_form_controls',
        ),
      ).toBe(true),
    );
    const enabled = registerTool.mock.calls.find(
      ([tool]) => tool.name === 'enabled_list_form_controls',
    );
    view.unmount();
    expect(enabled?.[1].signal.aborted).toBe(true);
  } finally {
    Reflect.deleteProperty(document, 'modelContext');
  }
});
