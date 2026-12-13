import { render } from 'svelte/server';
import { expect, it } from 'vitest';
import { createProductManual } from '../index.js';
import { ManualChapter, ManualNavigation } from './index.js';

it('renders the current chapter in a labelled navigation and maps citations to real anchors', async () => {
  const manual = createProductManual({
    chapters: [
      {
        id: 'stock',
        title: 'Stock',
        markdown: '# Stock\n\nWelcome.\n\n## Count stock\n\n1. Enter quantity.',
      },
      {
        id: 'orders',
        title: 'Orders',
        markdown: '## Create an order\n\nEnter the customer.',
      },
    ],
    chapterUrl: (id) => `/help/${id}`,
  });
  const navigation = render(ManualNavigation, {
    props: {
      chapters: manual.chapters,
      currentChapterId: 'stock',
      label: 'Help',
    },
  }).body;
  expect(navigation).toContain('<nav data-smrt-component="ManualNavigation"');
  expect(navigation).toContain('aria-label="Help"');
  expect(navigation).toContain('href="/help/stock" aria-current="page"');
  expect(navigation).toContain('href="/help/orders">');

  const chapter = manual.getChapter('stock');
  if (!chapter) throw new Error('Missing stock chapter');
  const body = render(ManualChapter, { props: { chapter } }).body;
  expect(body).toContain('<article data-smrt-component="ManualChapter">');
  expect(body.match(/<h1>/g)).toHaveLength(1);
  expect(body).toContain('<div id="intro">');
  expect(body.replaceAll(/<!--.*?-->/g, '')).toContain('<h2>Count stock</h2>');
  expect(body).toContain('<ol>');
  const [result] = await manual.search('count stock');
  expect(body).toContain(`id="${result.url.split('#')[1]}"`);
});
