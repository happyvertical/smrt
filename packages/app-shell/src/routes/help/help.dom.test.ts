// The Help chapter page, mounted (jsdom): navigation, current chapter, headings with anchors.
import { createProductManual } from '@happyvertical/smrt-manual';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from './[chapter]/+page.svelte';

let component: ReturnType<typeof mount>;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => {
  unmount(component);
  vi.unstubAllGlobals();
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
    expect(
      container.querySelector('form[role=search] input')?.getAttribute('name'),
    ).toBe('q');
    expect(container.querySelector('form:not([role=search])')).toBeNull();
  });
});

function openAskHelp(selectHelpTarget = false) {
  const manual = createProductManual({
    chapters: [
      { id: 'one', title: 'One', markdown: '# One\n\n## Step\n\nDo it.\n' },
    ],
    chapterUrl: (id) => `/help/${id}`,
  });
  component = mount(Page, {
    target: container,
    props: {
      data: {
        chapters: manual.chapters,
        chapter: manual.getChapter('one'),
        askHelp: true,
        selectHelpTarget,
      },
    } as never,
  });
}

async function ask(question: string) {
  const input = container.querySelector('input');
  if (!input) throw new Error('Ask Help input missing');
  input.value = question;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  container
    .querySelector('button[type="submit"]')
    ?.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
  await tick();
}

it('shows an excerpt and its real chapter link, and leaves Help browsable on abstention', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: 'answer',
          excerpts: [
            {
              chapterTitle: 'One',
              heading: 'Step',
              quote: 'Do it.',
              url: '/help/one#step',
            },
          ],
        }),
      ),
    )
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 'no-coverage' })),
    );
  vi.stubGlobal('fetch', fetchMock);
  openAskHelp();
  await ask('What is the step?');
  await vi.waitFor(() =>
    expect(container.querySelector('blockquote')?.textContent).toBe('Do it.'),
  );
  expect(
    container.querySelector('[role="status"] a')?.getAttribute('href'),
  ).toBe('/help/one#step');
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/shell/help/ask',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ question: 'What is the step?' }),
    }),
  );
  await ask('What is a comet?');
  await vi.waitFor(() =>
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'Help does not cover that question.',
    ),
  );
  expect(container.querySelector('[id="step"] h2')?.textContent).toBe('Step');
});

it('cancels the pending request and keeps the chapter visible', async () => {
  const fetchMock = vi.fn().mockImplementation(() => new Promise(() => {}));
  vi.stubGlobal('fetch', fetchMock);
  openAskHelp();
  await ask('What is the step?');
  const cancel = [...container.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Cancel',
  );
  expect(cancel).toBeDefined();
  cancel?.click();
  await tick();
  expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  expect(container.querySelector('[role="status"]')?.textContent).toContain(
    'Question cancelled.',
  );
  expect(container.querySelector('[id="step"] h2')?.textContent).toBe('Step');
});

it('shows an unqualified target as disabled and submits the actual selected model', async () => {
  const model = 'qwen4-35b-a3b-ud-q4-k-m';
  const providerRows = [
    {
      id: 'apple',
      label: 'Apple Foundation Models',
      kind: 'system',
      state: 'check-on-ask',
    },
    {
      id: model,
      label: 'Qwen 4',
      kind: 'managed',
      state: 'unavailable',
      action: 'qualification-required',
    },
    {
      id: 'qualified-managed',
      label: 'Ready managed test model',
      kind: 'managed',
      state: 'check-on-ask',
    },
  ];
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({ defaultTargetId: 'apple', targets: providerRows }),
      ),
    )
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 'no-coverage' })),
    );
  vi.stubGlobal('fetch', fetchMock);
  openAskHelp(true);
  await vi.waitFor(() =>
    expect(container.querySelector('select')?.value).toBe('apple'),
  );
  const select = container.querySelector('select');
  if (!select) throw new Error('Model select missing');
  const blocked = select.options[1];
  expect(blocked.value).toBe(model);
  expect(blocked.disabled).toBe(true);
  expect(blocked.textContent).toContain('Device testing required');
  select.value = 'qualified-managed';
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await tick();

  await ask('What is the step?');
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
    '/api/shell/help/targets',
    '/api/shell/help/ask',
  ]);
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
    question: 'What is the step?',
    targetId: 'qualified-managed',
  });
  expect(container.querySelector('[id="step"] h2')?.textContent).toBe('Step');
});
