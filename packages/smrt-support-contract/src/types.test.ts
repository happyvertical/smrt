import { describe, expect, it } from 'vitest';
import { signSupportRequest } from './signing.js';
import {
  adminSummaryToCaseView,
  isSupportAttachmentId,
  isSupportExternalUserId,
  normalizeSupportCategory,
  SUPPORT_ATTACHMENT_MIME_TYPES,
  SUPPORT_CATEGORIES,
  SUPPORT_DEFAULT_CATEGORY,
  SUPPORT_LIMITS,
  type SupportAdminCaseSummary,
  supportAttachmentKind,
  validateSupportDiagnostics,
} from './types.js';

function nested(depth: number): Record<string, unknown> {
  let value: Record<string, unknown> = { leaf: 1 };
  for (let level = 1; level < depth; level += 1) value = { next: value };
  return value;
}

describe('support categories', () => {
  it('lists the closed set and defaults to other', () => {
    expect(SUPPORT_CATEGORIES).toEqual([
      'bug',
      'feature_request',
      'question',
      'account',
      'other',
    ]);
    expect(SUPPORT_DEFAULT_CATEGORY).toBe('other');
  });

  it('coerces unknown or non-string values to other and keeps known ones', () => {
    for (const category of SUPPORT_CATEGORIES) {
      expect(normalizeSupportCategory(category)).toBe(category);
    }
    for (const value of ['Bug', 'ai-guess', '', null, undefined, 7, {}]) {
      expect(normalizeSupportCategory(value)).toBe('other');
    }
  });

  it('adapts a summary to the case view with a normalized category', () => {
    const summary = {
      caseNumber: 'SC-1',
      subject: 's',
      category: 'bug',
      status: 'new',
      severity: null,
      priority: null,
      openedAt: null,
      lastActivityAt: null,
      submissionId: null,
    } satisfies SupportAdminCaseSummary;
    expect(adminSummaryToCaseView(summary).category).toBe('bug');
    expect(
      adminSummaryToCaseView({ ...summary, category: undefined as never })
        .category,
    ).toBe('other');
  });
});

describe('diagnostics bounds', () => {
  it('accepts plain structured data within the bounds', () => {
    expect(
      validateSupportDiagnostics({
        build: 'abc',
        gpu: { name: 'M3' },
        flags: [1, 2],
      }),
    ).toBeNull();
    expect(
      validateSupportDiagnostics(nested(SUPPORT_LIMITS.diagnosticsMaxDepth)),
    ).toBeNull();
  });

  it('rejects non-objects', () => {
    for (const value of [[], 'x', 1, null, undefined]) {
      expect(validateSupportDiagnostics(value)).toMatch(/object/);
    }
  });

  it('rejects values nested deeper than the depth cap, including through arrays', () => {
    expect(
      validateSupportDiagnostics(
        nested(SUPPORT_LIMITS.diagnosticsMaxDepth + 1),
      ),
    ).toMatch(/nested/);
    expect(validateSupportDiagnostics({ a: [[[[[[{ b: 1 }]]]]]] })).toMatch(
      /nested/,
    );
  });

  it('caps the serialized UTF-8 size in bytes, not characters', () => {
    const edge = 'x'.repeat(
      SUPPORT_LIMITS.diagnosticsMaxBytes - '{"k":""}'.length,
    );
    expect(validateSupportDiagnostics({ k: edge })).toBeNull();
    expect(validateSupportDiagnostics({ k: `${edge}x` })).toMatch(/bytes/);
    // Multi-byte characters count by their encoded size.
    const wide = 'é'.repeat(SUPPORT_LIMITS.diagnosticsMaxBytes / 2);
    expect(validateSupportDiagnostics({ k: wide })).toMatch(/bytes/);
  });

  it('rejects values that cannot be serialized', () => {
    expect(validateSupportDiagnostics({ n: 1n })).toMatch(/serializable/);
  });

  it('keeps maximal ASCII fields inside the request body cap', () => {
    const worstCase =
      SUPPORT_LIMITS.descriptionMax +
      SUPPORT_LIMITS.logExcerptMax +
      SUPPORT_LIMITS.diagnosticsMaxBytes +
      SUPPORT_LIMITS.subjectMax +
      4_096; // envelope, ids, version/platform/build, email
    expect(worstCase).toBeLessThan(SUPPORT_LIMITS.maxBodyBytes);
  });
});

describe('signing is unchanged by the additive fields', () => {
  it('signs a body carrying category and diagnostics exactly like any other body', () => {
    const base = {
      secret: 's',
      method: 'POST',
      pathWithQuery: '/api/public/support-requests',
      timestamp: 1_800_000_000,
    };
    const plain = JSON.stringify({ submissionId: 'a' });
    const rich = JSON.stringify({
      submissionId: 'a',
      category: 'bug',
      product: { diagnostics: { a: 1 } },
    });
    const a = signSupportRequest('boxbones', { ...base, body: plain });
    const b = signSupportRequest('boxbones', { ...base, body: plain });
    const c = signSupportRequest('boxbones', { ...base, body: rich });
    expect(a['x-hv-support-signature']).toBe(b['x-hv-support-signature']);
    expect(a['x-hv-support-signature']).not.toBe(c['x-hv-support-signature']);
    expect(Object.keys(a).sort()).toEqual(Object.keys(c).sort());
  });
});

describe('external user id rule', () => {
  it('stays permissive for 0.1.0 callers, rejecting only control characters and dot segments', () => {
    for (const ok of [
      'u1',
      'guest:7f3a',
      'a.b@c.d',
      'user+tag@x.io',
      'auth0|x',
      'google-oauth2|y',
      'a b',
      'a/b',
      'a#b',
      'a%2Fb',
      'a?b',
      'é\u{1F600}',
      '...',
      'x'.repeat(200),
    ]) {
      expect(isSupportExternalUserId(ok)).toBe(true);
    }
    for (const bad of [
      '',
      '.',
      '..',
      'a\nb',
      'a\tb',
      'a\0b',
      'a\u007fb',
      '\ud800',
      'x'.repeat(201),
      42,
      null,
    ]) {
      expect(isSupportExternalUserId(bad)).toBe(false);
    }
  });
});

describe('transcription limits', () => {
  it('keep the clip bounds coherent and inside the attachment and body caps', () => {
    expect(SUPPORT_LIMITS.transcribeMaxSeconds).toBe(60);
    expect(SUPPORT_LIMITS.transcribeMaxBytes).toBeLessThan(
      SUPPORT_LIMITS.attachmentMaxBytes,
    );
    expect(SUPPORT_LIMITS.transcribeMaxBytes).toBeGreaterThan(
      SUPPORT_LIMITS.maxBodyBytes,
    );
    expect(SUPPORT_LIMITS.transcriptMaxChars).toBeGreaterThan(0);
  });
});

describe('attachment contract', () => {
  it('allowlists exactly the screenshot and voice-note types', () => {
    expect([...SUPPORT_ATTACHMENT_MIME_TYPES]).toEqual([
      'image/png',
      'image/jpeg',
      'image/webp',
      'audio/webm',
      'audio/wav',
      'audio/ogg',
      'audio/mp4',
    ]);
    expect(supportAttachmentKind('image/webp')).toBe('image');
    expect(supportAttachmentKind('audio/ogg')).toBe('audio');
  });

  it('keeps the upload cap well above a JSON body and below the 30 MiB deployment body limit', () => {
    expect(SUPPORT_LIMITS.attachmentMaxBytes).toBeGreaterThan(
      SUPPORT_LIMITS.maxBodyBytes,
    );
    expect(SUPPORT_LIMITS.attachmentMaxBytes).toBeLessThan(30 * 1024 * 1024);
    expect(SUPPORT_LIMITS.attachmentIdsPerRequestMax).toBeLessThanOrEqual(
      SUPPORT_LIMITS.attachmentsPerCaseMax,
    );
  });

  it('recognises upload ids as UUIDs only', () => {
    expect(isSupportAttachmentId('11111111-1111-4111-8111-111111111111')).toBe(
      true,
    );
    for (const value of [
      '',
      'a1',
      '../x',
      7,
      null,
      '11111111-1111-4111-8111-11111111111g',
    ]) {
      expect(isSupportAttachmentId(value)).toBe(false);
    }
  });
});
