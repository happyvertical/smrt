/**
 * Security regression: MessageDetail must never inject provider-controlled
 * email HTML into the DOM.
 *
 * The component previously fed `{@html ...}` from a hand-rolled regex
 * "sanitizer" that was bypassable — an unclosed `<script>alert(1)` payload
 * passed through unchanged because the strip pattern required a closing
 * `</script>`. The fix renders the body only as untrusted plain text (via a
 * `<pre>` text interpolation); when the caller opts into the HTML body it is
 * down-rendered to text by stripping tags, never injected as markup.
 *
 * This package has no Svelte component-render harness (vitest runs in `node`
 * with no jsdom), so we assert the security invariant at the source level: the
 * dangerous `{@html}` directive must not exist, and the body must flow through
 * `<pre>` text interpolation. We also run the transform the component uses
 * against the known bypass payload to prove it is reduced to inert text.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { htmlToText } from '../html-to-text';

const here = dirname(fileURLToPath(import.meta.url));
const componentPath = resolve(
  here,
  '../svelte/components/MessageDetail.svelte',
);
const source = readFileSync(componentPath, 'utf8');

describe('MessageDetail XSS hardening', () => {
  it('does not inject provider HTML via {@html}', () => {
    // Strip line comments so the explanatory comment mentioning the directive
    // does not count as a real usage.
    const code = source.replace(/\/\/[^\n]*/g, '');
    expect(code).not.toMatch(/\{@html/);
  });

  it('renders the message body through a <pre> text interpolation', () => {
    expect(source).toMatch(
      /<pre[^>]*data-smrt-part="message"[^>]*>\{[^}]+\}<\/pre>/,
    );
  });

  it('down-renders the HTML body with the linear htmlToText', () => {
    expect(source).toContain(
      "import { htmlToText } from '../../html-to-text.js'",
    );
    expect(source).toContain('return htmlToText(message.htmlBody);');
  });

  it('reduces script and img-onerror payloads to inert text', () => {
    expect(htmlToText('hello <script>alert(1)')).toBe('hello');
    expect(htmlToText('<script>steal()</script>')).toBe('');
    expect(htmlToText('<img src=x onerror=alert(1)>')).toBe('');
  });
});
