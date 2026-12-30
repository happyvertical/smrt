import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  submissionCaptureDigest,
  submissionSourceDigest,
} from '../submission-digest.js';
import type { SubmissionPage } from '../submission-service.js';

describe('portable submission digests', () => {
  const bytes = new Uint8Array([99, 0, 128, 255, 42]);
  const pages: SubmissionPage[] = [
    { name: '学習.png', mimeType: 'image/png', data: bytes.subarray(1, 4) },
    {
      name: 'second.jpg',
      mimeType: 'image/jpeg',
      data: new Uint8Array([10, 13]),
    },
  ];

  it('preserves persisted Node capture digests for exact byte views and metadata', () => {
    const intake = {
      intakeItemId: 'receipt-1',
      kind: 'completed_work' as const,
    };
    for (const notes of [undefined, '', 'Worked together ✓']) {
      for (const binding of [undefined, intake]) {
        const legacy = createHash('sha256');
        for (const page of pages)
          legacy
            .update(
              JSON.stringify([page.name, page.mimeType, page.data.length]),
            )
            .update(page.data);
        legacy
          .update(JSON.stringify(notes ?? ''))
          .update(JSON.stringify(binding ?? null));
        expect(submissionCaptureDigest(pages, notes, binding)).toBe(
          legacy.digest('hex'),
        );
      }
    }
  });

  it('preserves source hashes and distinguishes changed bytes and order', () => {
    expect(submissionSourceDigest(pages[0].data)).toBe(
      createHash('sha256').update(pages[0].data).digest('hex'),
    );
    expect(submissionSourceDigest(pages[0].data)).not.toBe(
      submissionSourceDigest(bytes),
    );
    expect(submissionCaptureDigest(pages)).not.toBe(
      submissionCaptureDigest([...pages].reverse()),
    );
    expect(submissionCaptureDigest(pages)).not.toBe(
      submissionCaptureDigest([
        { ...pages[0], data: new Uint8Array([1]) },
        pages[1],
      ]),
    );
  });
});
