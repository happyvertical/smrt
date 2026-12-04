// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ContentBodyEditor from './ContentBodyEditor.svelte';

const mounted: Array<ReturnType<typeof mount>> = [];

function renderEditor(props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ContentBodyEditor, {
    target,
    props: { value: '<p>Hello</p>', format: 'html', ...props },
  });
  mounted.push(component);
  flushSync();
  return target;
}

const panel = createRawSnippet(() => ({
  render: () =>
    '<div class="test-panel"><button type="button">Upload</button></div>',
}));

it.each([
  'html',
  'markdown',
] as const)('saves and reloads inserted image alt in %s', (format) => {
  const target = document.body.appendChild(document.createElement('div'));
  const onChange = vi.fn();
  const component = mount(ContentBodyEditor, {
    target,
    props: { value: 'Intro', format, onChange },
  });
  mounted.push(component);
  flushSync();
  component.insertImageAsset({
    id: 'missing',
    sourceUri: '/media/missing.png',
  });
  component.insertImageAsset({
    id: 'authored',
    sourceUri: '/media/authored.png',
    alt: 'Image',
  });
  component.insertImageAsset({
    id: 'empty',
    sourceUri: '/media/empty.png',
    alt: '',
    name: 'File name',
  });
  const saved = onChange.mock.lastCall?.[0];
  if (!saved) throw new Error('The editor did not emit the saved body');
  const altOf = (root: ParentNode, id: string) =>
    root.querySelector(`img[data-smrt-asset-id="${id}"]`)?.getAttribute('alt');
  const missingAlt = format === 'html' ? null : 'Image';
  expect.soft(altOf(target, 'missing')).toBe(missingAlt);
  expect.soft(altOf(target, 'authored')).toBe('Image');
  expect.soft(altOf(target, 'empty')).toBe('');
  const reloaded = renderEditor({
    value: saved.body,
    format: saved.bodyFormat,
  });
  expect.soft(altOf(reloaded, 'missing')).toBe(missingAlt);
  expect.soft(altOf(reloaded, 'authored')).toBe('Image');
  expect.soft(altOf(reloaded, 'empty')).toBe('');
});

afterEach(() => {
  while (mounted.length) {
    const component = mounted.pop();
    if (component) unmount(component);
  }
  document.body.innerHTML = '';
});

describe('ContentBodyEditor toolbar icons', () => {
  it('draws every toolbar icon at one size', () => {
    const target = renderEditor();
    const icons = Array.from(
      target.querySelectorAll('.smrt-content-body-editor__toolbar svg'),
    );
    expect(icons.length).toBeGreaterThanOrEqual(2);
    const sizes = new Set(
      icons.map(
        (icon) =>
          `${icon.getAttribute('width')}x${icon.getAttribute('height')}`,
      ),
    );
    expect(sizes).toEqual(new Set(['18x18']));
    for (const icon of icons) {
      expect(icon.getAttribute('viewBox')).toBe('0 0 24 24');
    }
  });

  it('keeps icon buttons from squeezing their icons (CSS contract)', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/svelte/components/ContentBodyEditor.svelte'),
      'utf8',
    );
    const buttonRule =
      /\.smrt-content-body-editor__toolbar :global\(\.editor-toolbar-button\) \{([^}]*)\}/.exec(
        source,
      )?.[1] ?? '';
    // smrt-ui's size="sm" padding would leave ~6px for the icon in a 2rem box.
    expect(buttonRule).toMatch(/padding:\s*0;/);
    const popoverRule =
      /\.smrt-content-body-editor__image-control-popover :global\(\.editor-popover-button\) \{([^}]*)\}/.exec(
        source,
      )?.[1] ?? '';
    expect(popoverRule).toMatch(/padding:\s*0;/);
    const iconRule =
      /:global\(\.editor-toolbar-button svg\),\s*\.smrt-content-body-editor__image-control-popover :global\(\.editor-popover-button svg\) \{([^}]*)\}/.exec(
        source,
      )?.[1] ?? '';
    expect(iconRule).toMatch(/flex-shrink:\s*0;/);
    expect(source).toMatch(
      /@media \(pointer: coarse\) \{[\s\S]*?\.editor-toolbar-button\) \{[^}]*width: 2\.75rem;[^}]*height: 2\.75rem;/,
    );
    expect(iconRule).toMatch(
      /width:\s*var\(--smrt-content-editor-icon-size, 1\.125rem\);/,
    );
    expect(iconRule).toMatch(
      /height:\s*var\(--smrt-content-editor-icon-size, 1\.125rem\);/,
    );
  });
});

describe('ContentBodyEditor format picker', () => {
  it('is hidden by default', () => {
    const target = renderEditor();
    expect(
      target.querySelector('.smrt-content-body-editor__format-select'),
    ).toBeNull();
  });

  it('shows the HTML/Markdown picker when the host opts in', () => {
    const target = renderEditor({ showFormatPicker: true });
    const options = Array.from(
      target.querySelectorAll(
        '.smrt-content-body-editor__format-select option',
      ),
    ).map((option) => option.getAttribute('value'));
    expect(options).toEqual(['html', 'markdown']);
  });
});

describe('ContentBodyEditor image panel', () => {
  it('opens between the toolbar and the text, labelled and linked to its button', async () => {
    const target = renderEditor({ imagePanel: panel, imagePanelOpen: true });
    const root = target.querySelector('.smrt-content-body-editor__root');
    const children = Array.from(root?.children ?? []);
    const toolbarIndex = children.findIndex((el) =>
      el.classList.contains('smrt-content-body-editor__toolbar'),
    );
    const panelIndex = children.findIndex((el) =>
      el.classList.contains('smrt-content-body-editor__image-panel'),
    );
    const surfaceIndex = children.findIndex((el) =>
      el.classList.contains('smrt-content-body-editor__surface'),
    );
    expect(toolbarIndex).toBe(0);
    expect(panelIndex).toBeGreaterThan(toolbarIndex);
    expect(panelIndex).toBeLessThan(surfaceIndex);

    const region = children[panelIndex] as HTMLElement;
    expect(region.tagName).toBe('SECTION');
    expect(region.getAttribute('aria-label')).toBe('Pictures');
    expect(region.querySelector('.test-panel')).not.toBeNull();

    const button = target.querySelector('button[aria-label="Insert image"]');
    expect(button?.getAttribute('aria-expanded')).toBe('true');
    expect(button?.getAttribute('aria-controls')).toBe(region.id);

    await Promise.resolve();
    expect(document.activeElement).toBe(region);
  });

  it('stays closed until asked and reports aria-expanded=false', () => {
    const target = renderEditor({ imagePanel: panel, imagePanelOpen: false });
    expect(
      target.querySelector('.smrt-content-body-editor__image-panel'),
    ).toBeNull();
    const button = target.querySelector('button[aria-label="Insert image"]');
    expect(button?.getAttribute('aria-expanded')).toBe('false');
  });

  it('asks to close on Escape and toggles from the toolbar button', () => {
    const onCloseImagePanel = vi.fn();
    const onOpenImageChooser = vi.fn();
    const target = renderEditor({
      imagePanel: panel,
      imagePanelOpen: true,
      onCloseImagePanel,
      onOpenImageChooser,
    });
    const region = target.querySelector(
      '.smrt-content-body-editor__image-panel',
    ) as HTMLElement;
    region
      .querySelector('button')
      ?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    expect(onCloseImagePanel).toHaveBeenCalledTimes(1);

    (
      target.querySelector(
        'button[aria-label="Insert image"]',
      ) as HTMLButtonElement
    ).click();
    expect(onOpenImageChooser).toHaveBeenCalledTimes(1);
  });

  it('has no aria-expanded when no panel is supplied', () => {
    const target = renderEditor();
    const button = target.querySelector('button[aria-label="Insert image"]');
    expect(button?.hasAttribute('aria-expanded')).toBe(false);
    expect(button?.hasAttribute('aria-controls')).toBe(false);
  });
});

describe('ContentBodyEditor pictures', () => {
  function dropEvent(payload: unknown): DragEvent {
    const event = new Event('drop', {
      bubbles: true,
      cancelable: true,
    }) as DragEvent;
    Object.defineProperty(event, 'dataTransfer', {
      value: {
        files: [],
        getData: (type: string) =>
          type === 'application/x-smrt-image' ? JSON.stringify(payload) : '',
      },
    });
    Object.defineProperty(event, 'clientX', { value: 0 });
    Object.defineProperty(event, 'clientY', { value: 0 });
    return event;
  }

  it('inserts every picture dragged in together, resolving each', async () => {
    const onResolveImage = vi.fn(async (picture: { id: string }) => ({
      id: `asset-${picture.id}`,
      sourceUri: `/assets/${picture.id}`,
      name: picture.id,
    }));
    const onChange = vi.fn();
    const target = renderEditor({ onResolveImage, onChange });
    const surface = target.querySelector('[contenteditable]') as HTMLElement;
    surface.dispatchEvent(
      dropEvent([
        { id: 'p-1', name: 'One' },
        { id: 'p-2', name: 'Two' },
      ]),
    );
    await vi.waitFor(() => expect(onResolveImage).toHaveBeenCalledTimes(2));
    await vi.waitFor(() =>
      expect(surface.querySelectorAll('img[data-smrt-asset-id]')).toHaveLength(
        2,
      ),
    );
    const ids = Array.from(surface.querySelectorAll('img')).map((image) =>
      image.getAttribute('data-smrt-asset-id'),
    );
    expect(ids.sort()).toEqual(['asset-p-1', 'asset-p-2']);
  });

  it('replaces a picture in place, keeping its layout', () => {
    const onChange = vi.fn();
    const component = mount(ContentBodyEditor, {
      target: document.body.appendChild(document.createElement('div')),
      props: {
        value:
          '<p>a</p><img src="/a/1.jpg" alt="" data-smrt-asset-id="a-1" data-smrt-placement="right" data-smrt-width="300">',
        format: 'html',
        onChange,
      },
    });
    mounted.push(component);
    flushSync();
    const replaced = (
      component as unknown as {
        replaceImage: (index: number, asset: unknown) => boolean;
      }
    ).replaceImage(0, {
      id: 'a-2',
      sourceUri: '/a/2.jpg?width=800&height=800&fit=cover',
    });
    expect(replaced).toBe(true);
    const image = document.body.querySelector('img') as HTMLImageElement;
    expect(image.getAttribute('src')).toBe(
      '/a/2.jpg?width=800&height=800&fit=cover',
    );
    expect(image.getAttribute('data-smrt-asset-id')).toBe('a-2');
    expect(image.getAttribute('data-smrt-placement')).toBe('right');
    expect(onChange).toHaveBeenCalled();
    expect(
      (
        component as unknown as {
          replaceImage: (i: number, a: unknown) => boolean;
        }
      ).replaceImage(5, {
        sourceUri: '/x.jpg',
      }),
    ).toBe(false);
  });
});
