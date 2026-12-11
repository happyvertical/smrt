import { render } from 'svelte/server';
import { expect, it, vi } from 'vitest';

vi.mock('./ContentAgentChat.svelte', async () => ({
  default: (await import('../../../test-stubs/ContentAgentChatStub.svelte'))
    .default,
}));
vi.mock('@happyvertical/smrt-images/svelte', async () => ({
  ImageUploader: (await import('../../../test-stubs/ImageUploaderStub.svelte'))
    .default,
}));

import ContentEditor from './ContentEditor.svelte';
import GovernedContentEditor from './GovernedContentEditor.svelte';

const props = {
  hideChat: true,
  onSave: vi.fn(),
  onCancel: vi.fn(),
};

it('server-renders the initial fields and only browser-ready asset previews', () => {
  const { body } = render(ContentEditor, {
    props: {
      ...props,
      content: {
        id: 'content-1',
        title: 'Initial article',
        body: '<p>Initial body</p>',
        assets: [
          { id: 'web', sourceUri: 'https://example.com/web.jpg' },
          {
            id: 'served',
            sourceUri: 'file:///local/storage/served.jpg',
            deliveryUrl: '/api/v1/assets/served/download',
          },
          {
            id: 'missing',
            name: 'Unavailable picture',
            sourceUri: 'file:///local/storage/missing.jpg',
          },
        ],
      },
    },
  });

  expect(body).toContain('value="Initial article"');
  expect(body).toContain('<p>Initial body</p>');
  expect(body).toContain('src="https://example.com/web.jpg"');
  expect(body).toContain('src="/api/v1/assets/served/download"');
  expect(body).toContain('Unavailable picture');
  expect(body).not.toContain('/local/storage/');
});

it('server-renders both a governed record and a new editor', () => {
  const governed = render(GovernedContentEditor, {
    props: {
      ...props,
      showGovernancePanel: false,
      content: { id: 'content-1', title: 'Governed article' },
    },
  }).body;
  const empty = render(ContentEditor, { props }).body;

  expect(governed).toContain('value="Governed article"');
  const titleInput = empty.match(/<input\b[^>]*\bname="title"[^>]*>/)?.[0];
  expect(titleInput).toContain('value=""');
  expect(empty).not.toContain('Governed article');
});
