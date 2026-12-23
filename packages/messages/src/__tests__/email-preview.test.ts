import { describe, expect, it } from 'vitest';
import { Email } from '../models/Email';

const preview = (htmlBody: string, maxLength?: number) =>
  new Email({ htmlBody }).getPreview(maxLength);

describe('Email.getPreview for HTML-only mail', () => {
  it('returns text without markup or script content', () => {
    expect(
      preview('<style>p{}</style><p>Hello &amp; welcome</p><script>x()'),
    ).toBe('Hello & welcome');
  });

  it('prefers the text body and truncates', () => {
    expect(
      new Email({ textBody: 'plain', htmlBody: '<b>x</b>' }).getPreview(),
    ).toBe('plain');
    expect(preview('<p>abcdefgh</p>', 3)).toBe('abc...');
  });

  it('stays fast on a long run of unclosed tag openers', () => {
    const body = '<'.repeat(200_000);
    const email = new Email({ htmlBody: body });
    const started = performance.now();
    email.getPreview();
    expect(performance.now() - started).toBeLessThan(1500);
  });
});
