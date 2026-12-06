import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
/**
 * The Export tab mounted in a DOM: the summary, prompt and download cards all
 * visible by default, Import and Reset collapsed apart from them, and the Copy
 * button with a stubbed clipboard.
 */
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ExportPanel from '../src/lib/components/ExportPanel.svelte';
import { buildAgentPrompt } from '../src/lib/cookbook/prompt.ts';
import {
  CookbookStore,
  cookbookStore,
} from '../src/lib/cookbook/store.svelte.ts';
import { DATA_SOURCE_KEY } from '../src/lib/data/context.ts';
import { resolvePlannerSnapshot } from '../src/lib/i18n/snapshot.ts';
import { kitchenState } from '../src/lib/kitchen/state.svelte.ts';
import { getLibraryCookbook } from '../src/lib/library/index.ts';
import Fixture from './localization-export.fixture.svelte';

const bakery = getLibraryCookbook('bakery');
if (!bakery) throw new Error('the bakery cookbook is missing');

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  flushSync();
}

const buttons = (root: ParentNode) =>
  [...root.querySelectorAll('button')].map((b) => b.textContent?.trim());

describe('the export panel', () => {
  let target: HTMLElement;
  let app: ReturnType<typeof mount> | undefined;
  const previous = new CookbookStore();
  const context = new Map<unknown, unknown>([[DATA_SOURCE_KEY, {}]]);

  beforeEach(() => {
    previous.apply(cookbookStore.snapshot());
    cookbookStore.apply({ ...bakery.document, name: 'Bakery' });
    kitchenState.configure(undefined);
    target = document.createElement('div');
    document.body.append(target);
  });
  afterEach(() => {
    if (app) unmount(app);
    app = undefined;
    target.remove();
    cookbookStore.apply(previous.snapshot());
    vi.useRealTimers();
  });

  it('keeps caller-authored option and More labels in the export summary', async () => {
    const section = 'section:more';
    cookbookStore.apply({
      ...bakery.document,
      layout: {
        ...bakery.document.layout,
        version: 1,
        sections: { [section]: { label: 'My VAT Records' } },
      },
      policies: [
        {
          objectRef: '@happyvertical/smrt-commerce:Customer',
          fieldName: 'taxId',
          scopeType: 'app',
          label: 'VAT ID',
        },
      ],
      overviews: {
        [section]: {
          version: 1,
          added: [
            {
              id: 'vat-note',
              type: 'note',
              span: 2,
              options: { body: 'Host note' },
            },
          ],
        },
      },
    });
    const before = cookbookStore.snapshot();
    const store = createI18nContext(resolvePlannerSnapshot('en'));
    app = mount(Fixture, { target, context, props: { store } });
    const summary = () =>
      target.querySelector('[data-export-section="summary"]')?.textContent;
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = resolvePlannerSnapshot(locale);
      await settle();
      expect(summary()).toContain('VAT ID');
      expect(summary()).toContain('My VAT Records');
      expect(cookbookStore.snapshot()).toEqual(before);
    }
    cookbookStore.apply({ ...before, layout: undefined });
    store.snapshot = resolvePlannerSnapshot('es');
    await settle();
    expect(summary()).toContain('Más');
  });

  it('runs a host action first with exact context and preserves download after failure', async () => {
    const run = vi.fn(
      async (
        _context: import('../src/lib/planner/types.ts').PlannerExportContext,
      ) => {
        throw new Error('Host unavailable');
      },
    );
    app = mount(ExportPanel, {
      target,
      context,
      props: { exportAction: { label: 'Continue', run } },
    });
    await settle();
    const actions = target.querySelector('[data-export-actions="primary"]');
    if (!actions) throw new Error('Expected primary export actions');
    expect(buttons(actions)[0]).toBe('Continue');
    const hostAction = actions.querySelector('button');
    if (!hostAction) throw new Error('Expected primary host action');
    hostAction.click();
    await settle();
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0]?.[0]).toMatchObject({
      export: { cookbook: cookbookStore.snapshot() },
      conversation: [],
    });
    expect(target.textContent).toContain('Host unavailable');
    const download = [
      ...target.querySelectorAll(
        '[data-export-section="file"] [data-export-actions="download"] button',
      ),
    ].find((b) => b.textContent?.trim() === 'Download cookbook') as
      | HTMLButtonElement
      | undefined;
    expect(download?.disabled).toBe(false);
  });

  it('puts the host action above the cards and keeps only Import and Reset collapsed', async () => {
    app = mount(ExportPanel, {
      target,
      context,
      props: { exportAction: { label: 'Build it', run: vi.fn() } },
    });
    await settle();
    expect(buttons(target).slice(0, 3)).toEqual([
      'Build it',
      'Copy prompt',
      'Copy command',
    ]);
    const build = target.querySelector('.smrt-export-panel__build-step');
    const cards = [...target.querySelectorAll('[data-smrt-component="Card"]')];
    expect(build?.textContent).toContain('Build your app');
    expect(cards).toHaveLength(2);
    for (const card of cards)
      expect(
        (build?.compareDocumentPosition(card) ?? 0) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    expect(target.querySelector('h2')?.textContent).toBe('Export');
    expect(
      [...target.querySelectorAll('h3')].map((h) => h.textContent),
    ).toEqual([
      'Build your app',
      'In this cookbook',
      'Copy prompt',
      'Download cookbook',
    ]);
    const closed = [...target.querySelectorAll('details')];
    expect(
      closed.map((d) =>
        d.querySelector('summary')?.textContent?.replace('⌄', '').trim(),
      ),
    ).toEqual(['Preview JSON', 'Import or reset project']);
    for (const details of closed) expect(details.open).toBe(false);
  });

  it('downloads the exact same native export text and filename the host receives', async () => {
    let captured:
      | import('../src/lib/planner/types.ts').PlannerExportContext
      | undefined;
    let blob: Blob | undefined;
    let filename = '';
    const create = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation((value) => {
        blob = value as Blob;
        return 'blob:export-test';
      });
    const revoke = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {});
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        filename = this.download;
      });
    try {
      app = mount(ExportPanel, {
        target,
        context,
        props: {
          exportAction: {
            label: 'Continue',
            run(
              value: import('../src/lib/planner/types.ts').PlannerExportContext,
            ) {
              captured = value;
            },
          },
        },
      });
      await settle();
      const find = (label: string) => {
        const found = [...target.querySelectorAll('button')].find(
          (b) => b.textContent?.trim() === label,
        );
        if (!found) throw new Error(`Expected a ${label} button`);
        return found;
      };
      find('Continue').click();
      await settle();
      find('Download cookbook').click();
      await settle();
      expect(filename).toBe(captured?.export.fileName);
      expect(await blob?.text()).toBe(captured?.export.text);
    } finally {
      create.mockRestore();
      revoke.mockRestore();
      click.mockRestore();
    }
  });

  it('renders the summary, the prompt, the file and the replace sections', async () => {
    app = mount(ExportPanel, { target, context });
    await settle();
    const section = (id: string) =>
      target.querySelector(`[data-export-section="${id}"]`);
    const summary = section('summary');
    expect(summary?.querySelector('dt')?.textContent).toBe(
      `${bakery.document.recipes.length} recipes`,
    );
    expect(
      summary?.querySelectorAll('[data-smrt-component="Chip"]').length,
    ).toBeGreaterThanOrEqual(bakery.document.recipes.length);
    expect(summary?.textContent).toContain('Theme');
    expect(summary?.textContent).toContain('brand colour #b45309');
    expect(summary?.textContent).toContain('Layout');

    // Summary, prompt and run command are never inside a closed disclosure.
    expect(summary?.closest('details')).toBeNull();
    expect(section('prompt')?.closest('details')).toBeNull();
    const box = section('prompt')?.querySelector('textarea');
    expect(box?.closest('details')).toBeNull();
    expect(box?.readOnly).toBe(true);
    expect(box?.getAttribute('aria-label')).toBe(
      'Prompt for your coding agent',
    );
    expect(box?.value).toBe(buildAgentPrompt(cookbookStore.snapshot()).text);
    expect(section('prompt')?.textContent).toMatch(/About \d+(\.\d)? KB/);

    const file = section('file');
    expect(file?.textContent).toContain('bakery.cookbook.json');
    expect(file?.textContent).toMatch(/\(\d+(\.\d)? KB\)/);
    expect(
      file?.querySelector('[data-export-command]')?.closest('details'),
    ).toBeNull();
    expect(file?.querySelector('[data-export-command]')?.textContent).toMatch(
      /^npx -y @happyvertical\/smrt-cli@\d+\.\d+\.\d+ cookbook apply bakery\.cookbook\.json bakery$/,
    );
    const preview = file?.querySelector('details');
    expect(preview?.textContent).toContain('Preview JSON');
    expect(
      JSON.parse(preview?.querySelector('pre')?.textContent ?? ''),
    ).toEqual(cookbookStore.snapshot());
  });

  it('keeps Import and Reset collapsed, apart from the cards', async () => {
    app = mount(ExportPanel, { target, context });
    await settle();
    const download = target.querySelector('[data-export-actions="download"]');
    const replace = target.querySelector('[data-export-actions="replace"]');
    expect(download && buttons(download)).toEqual(['Download cookbook']);
    expect(replace && buttons(replace)).toEqual(['Import cookbook…']);
    const section = target.querySelector('[data-export-section="replace"]');
    expect(section?.textContent).toContain('Reset project');
    expect(section?.querySelector('details')?.open).toBe(false);
    expect(section?.querySelector('summary')?.textContent).toContain(
      'Import or reset project',
    );
    const all = buttons(target);
    expect(all.indexOf('Reset project')).toBeGreaterThan(
      all.indexOf('Copy command'),
    );
  });

  it('adds Send to kitchen to the download card when a kitchen is linked', async () => {
    kitchenState.configure({ endpoint: '/api/kitchen/cookbook' }, 'tok');
    app = mount(ExportPanel, { target, context });
    await settle();
    const download = target.querySelector('[data-export-actions="download"]');
    expect(download && buttons(download)).toEqual([
      'Download cookbook',
      'Send to kitchen',
    ]);
  });

  it('says nothing is customised for an empty cookbook', async () => {
    cookbookStore.reset();
    app = mount(ExportPanel, { target, context });
    await settle();
    const summary = target.querySelector('[data-export-section="summary"]');
    expect(summary?.textContent).toContain('Nothing customised yet');
    expect(summary?.querySelector('dl')).toBeNull();
    expect(target.textContent).toContain('my-app.cookbook.json');
  });

  it('copies the prompt and confirms, then returns to its label', async () => {
    vi.useFakeTimers();
    const write = vi.fn(async (_text: string) => {});
    app = mount(ExportPanel, { target, props: { write }, context });
    flushSync();
    const copy = [...target.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Copy prompt',
    );
    copy?.click();
    await vi.advanceTimersByTimeAsync(0);
    flushSync();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][0]).toBe(
      buildAgentPrompt(cookbookStore.snapshot()).text,
    );
    expect(copy?.textContent?.trim()).toBe('Copied');
    expect(
      target.querySelector('[data-export-section="prompt"] [role="status"]')
        ?.textContent,
    ).toBe('Prompt copied.');
    await vi.advanceTimersByTimeAsync(2100);
    flushSync();
    expect(copy?.textContent?.trim()).toBe('Copy prompt');
  });

  it('selects the text and says how to copy when the clipboard fails', async () => {
    const write = vi.fn(async (_text: string) => {
      throw new DOMException('denied', 'NotAllowedError');
    });
    app = mount(ExportPanel, { target, props: { write }, context });
    flushSync();
    const copy = [...target.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Copy prompt',
    );
    copy?.click();
    await settle();
    expect(copy?.textContent?.trim()).toBe('Copy prompt');
    const box = target.querySelector<HTMLTextAreaElement>(
      '[data-export-section="prompt"] textarea',
    );
    expect(box?.closest('details')).toBeNull();
    expect(document.activeElement).toBe(box);
    expect(
      target.querySelector('[data-export-section="prompt"] [role="status"]')
        ?.textContent,
    ).toContain('Ctrl+C');
  });
  it('resolves both owned clipboard notices while switching locale and keeps exact raw exports', async () => {
    vi.useFakeTimers();
    cookbookStore.apply({ ...bakery.document, name: 'Mi café {name}' });
    const canonical = JSON.stringify(cookbookStore.snapshot());
    const store = createI18nContext(resolvePlannerSnapshot('en'));
    const write = vi.fn(async (_text: string) => {});
    app = mount(Fixture, { target, context, props: { store, write } });
    flushSync();
    for (const section of ['prompt', 'file']) {
      const root = target.querySelector(`[data-export-section="${section}"]`)!;
      const button = [...root.querySelectorAll('button')].find(
        (b) =>
          b.textContent?.trim() ===
          (section === 'prompt' ? 'Copy prompt' : 'Copy command'),
      )!;
      const payload =
        section === 'prompt'
          ? buildAgentPrompt(cookbookStore.snapshot()).text
          : root.querySelector('[data-export-command]')!.textContent;
      button.click();
      await vi.advanceTimersByTimeAsync(0);
      flushSync();
      expect(write.mock.calls.at(-1)?.[0]).toBe(payload);
      for (const locale of ['en', 'es', 'en']) {
        store.snapshot = resolvePlannerSnapshot(locale);
        flushSync();
        expect(button.textContent?.trim()).toBe(
          store.t('planner.copy.copied_8d525e'),
        );
        expect(root.querySelector('[role="status"]')?.textContent).toBe(
          store.t(
            section === 'prompt'
              ? 'planner.copy.prompt_copied_76091b'
              : 'planner.copy.command_copied_35e1ed',
          ),
        );
        expect(JSON.stringify(cookbookStore.snapshot())).toBe(canonical);
      }
      await vi.advanceTimersByTimeAsync(2100);
      flushSync();
      expect(button.textContent?.trim()).toBe(
        section === 'prompt' ? 'Copy prompt' : 'Copy command',
      );
    }
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('keeps an opaque host error literal even when it equals an owned message key', async () => {
    const literal = 'planner.copy.prompt_copied_76091b';
    const store = createI18nContext(resolvePlannerSnapshot('es'));
    app = mount(Fixture, {
      target,
      context,
      props: {
        store,
        exportAction: {
          label: 'Host {name}',
          run: () => {
            throw new Error(literal);
          },
        },
      },
    });
    await settle();
    const button = [...target.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Host {name}',
    )!;
    button.click();
    await settle();
    expect(target.textContent).toContain(literal);
    expect(button.textContent?.trim()).toBe('Host {name}');
  });

  it('localizes only locally owned Kitchen failures while retaining canonical public errors', async () => {
    kitchenState.configure({ endpoint: '/api/kitchen/cookbook' }, 'tok');
    const store = createI18nContext(resolvePlannerSnapshot('en'));
    app = mount(Fixture, { target, context, props: { store } });
    await settle();
    await kitchenState.send(
      cookbookStore.snapshot(),
      async () => new Response('broken', { status: 500 }),
    );
    await settle();
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = resolvePlannerSnapshot(locale);
      await settle();
      expect(target.textContent).toContain(
        store.t('planner.copy.the_kitchen_answered_status_1db74a', {
          status: 500,
        }),
      );
      expect(kitchenState.outcome).toEqual({
        ok: false,
        errors: ['The kitchen answered 500.'],
      });
      expect(kitchenState.status).toBe('failed');
    }
    store.snapshot = resolvePlannerSnapshot('es');
    await kitchenState.send(
      cookbookStore.snapshot(),
      async () =>
        new Response(
          JSON.stringify({ errors: ['The kitchen answered 500.'] }),
          { status: 500 },
        ),
    );
    await settle();
    expect(kitchenState.errorPresentation).toBeUndefined();
    expect(target.textContent).toContain('The kitchen answered 500.');
    kitchenState.configure(undefined);
    await settle();
    expect(kitchenState.errorPresentation).toBeUndefined();
    expect(kitchenState.outcome).toBeUndefined();
  });
  it.each([
    'prompt',
    'file',
  ])('keeps denied %s clipboard selection and manual-copy guidance across locale changes', async (section) => {
    const store = createI18nContext(resolvePlannerSnapshot('en'));
    const write = vi.fn(async (_text: string) => {
      throw new DOMException('denied', 'NotAllowedError');
    });
    app = mount(Fixture, { target, context, props: { store, write } });
    await settle();
    const root = target.querySelector(`[data-export-section="${section}"]`)!;
    const button = [...root.querySelectorAll('button')].find(
      (b) =>
        b.textContent?.trim() ===
        (section === 'prompt' ? 'Copy prompt' : 'Copy command'),
    )!;
    const raw =
      section === 'prompt'
        ? root.querySelector('textarea')!.value
        : root.querySelector('[data-export-command]')!.textContent;
    button.click();
    await settle();
    expect(write).toHaveBeenCalledExactlyOnceWith(raw);
    if (section === 'prompt')
      expect(document.activeElement).toBe(root.querySelector('textarea'));
    else expect(window.getSelection()?.toString()).toBe(raw);
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = resolvePlannerSnapshot(locale);
      await settle();
      expect(button.textContent?.trim()).toBe(
        store.t(
          section === 'prompt'
            ? 'planner.copy.copy_prompt_ffc64b'
            : 'planner.copy.copy_command_9a01fe',
        ),
      );
      expect(root.querySelector('[role="status"]')?.textContent).toContain(
        'Ctrl+C',
      );
    }
  });
});
