import { render } from 'svelte/server';
import { expect, it } from 'vitest';
import MarkdownDocument from '../svelte/MarkdownDocument.svelte';

it('renders documented Markdown blocks and escapes inline HTML', () => {
  const { body } = render(MarkdownDocument, {
    props: {
      content: [
        '# Guide',
        '',
        'Use <script>inline markup</script>',
        'on two lines.',
        '',
        '- First',
        '- Second',
        '',
        '1. One',
        '2. Two',
        '',
        '```ts',
        'let example = 42;',
        '```',
      ].join('\r\n'),
    },
  });

  expect(body).toMatch(/<h2\b[^>]*>Guide(?:<!---->)?<\/h2>/);
  expect(body).toMatch(
    /<p\b[^>]*>Use &lt;script>inline markup&lt;\/script> on two lines\.<\/p>/,
  );
  expect(body).toMatch(
    /<ul\b[^>]*>[\s\S]*?<li\b[^>]*>First<\/li><li\b[^>]*>Second<\/li>[\s\S]*?<\/ul>/,
  );
  expect(body).toMatch(
    /<ol\b[^>]*>[\s\S]*?<li\b[^>]*>One<\/li><li\b[^>]*>Two<\/li>[\s\S]*?<\/ol>/,
  );
  expect(body).toContain('>ts</p>');
  expect(body).toMatch(/<pre\b[^>]*><code>let example = 42;<\/code><\/pre>/);
});
