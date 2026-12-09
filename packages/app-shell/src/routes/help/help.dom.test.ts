// The Help chapter page, mounted (jsdom): navigation, current chapter, headings with anchors.
import { createProductManual } from '@happyvertical/smrt-manual';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Page from './[chapter]/+page.svelte';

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

describe('help chapter page', () => {
  it('renders the chapter with its navigation and section anchors', async () => {
    const manual = createProductManual({
      chapters: [
        { id: 'one', title: 'One', markdown: '# One\n\n## Step\n\nDo it.\n' },
        { id: 'two', title: 'Two', markdown: '# Two\n\nText.\n' },
      ],
      chapterUrl: (id) => `/help/${id}`,
    });
    component = mount(Page, {
      target: container,
      props: {
        data: { chapters: manual.chapters, chapter: manual.getChapter('one') },
      } as never,
    });
    await tick();
    expect(container.querySelector('h1')?.textContent).toBe('One');
    expect(
      [...container.querySelectorAll('nav a')].map((a) => [
        a.getAttribute('href'),
        a.getAttribute('aria-current'),
      ]),
    ).toEqual([
      ['/help/one', 'page'],
      ['/help/two', null],
    ]);
    expect(container.querySelector('[id="step"] h2')?.textContent).toBe('Step');
  });
});
