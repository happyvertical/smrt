import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import {
  type AttentionItem,
  type AttentionScope,
  type AttentionSource,
  listAttentionItems,
} from '../index.js';
import { AttentionQueue } from '../svelte/index.js';
import QueueExample from './QueueExample.svelte';

const scope: AttentionScope = {
  tenantId: 'north',
  recipient: { type: 'human', id: 'person-1' },
};

describe('attention components', () => {
  it('renders the list, count, safe link and typed host content on the server', async () => {
    const questions: AttentionSource<{ prompt: string }> = {
      id: 'work',
      async list(scope) {
        return [
          {
            ...scope,
            id: '7',
            title: 'Question <7>',
            status: 'pending',
            href: '/questions/7',
            data: { prompt: '<script>untrusted input</script>' },
          },
          {
            ...scope,
            id: '8',
            title: 'Question 8',
            status: 'resolved',
            data: { prompt: 'Answer recorded' },
          },
        ];
      },
    };
    const items = await listAttentionItems(scope, [questions]);
    const { body } = render(QueueExample, { props: { items } });
    expect(body).toContain(
      '<span data-smrt-component="AttentionCount">2</span>',
    );
    expect(body).toContain(
      '<ul data-smrt-component="AttentionQueue" aria-label="Questions">',
    );
    expect(body.match(/<li>/g)).toHaveLength(2);
    expect(body).toContain('<a href="/questions/7">Question &lt;7></a>');
    expect(body.match(/<a /g)).toHaveLength(1);
    expect(body).toContain('Question 8');
    expect(body).toContain('&lt;script>untrusted input&lt;/script>');
    expect(body).not.toContain('<script>');
    expect(body).toContain('Answer recorded');
  });

  it.each([
    '//example.com/',
    'javascript:alert(1)',
    '/\\example.com/',
  ])('renders an unsafe href from a directly supplied item as plain text', (href) => {
    const item: AttentionItem<{ prompt: string }> = {
      ...scope,
      sourceId: 'work',
      key: 'direct-item',
      id: '1',
      title: 'Direct item',
      status: 'pending',
      href,
      data: { prompt: 'Host content' },
    };
    const { body } = render(QueueExample, { props: { items: [item] } });
    expect(body).toContain('Direct item');
    expect(body).toContain('Host content');
    expect(body).not.toContain('<a ');
  });

  it('renders the host empty state and omits the list without an empty snippet', () => {
    const { body } = render(QueueExample, { props: { items: [] } });
    expect(body).toContain(
      '<span data-smrt-component="AttentionCount">0</span>',
    );
    expect(body).toContain('<p>No questions.</p>');
    expect(body).not.toContain('<ul');
    expect(
      render(AttentionQueue, {
        props: {
          items: [],
          item: createRawSnippet(() => ({ render: () => '<p>unused</p>' })),
        },
      }).body,
    ).not.toContain('<ul');
  });
});
