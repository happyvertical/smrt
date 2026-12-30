import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { SubmissionIntake, SubmissionPage } from './submission-service.js';

const encoder = new TextEncoder();

/** Preserve the original capture idempotency digest without Node or a full byte copy. */
export function submissionCaptureDigest(
  pages: readonly SubmissionPage[],
  notes?: string,
  intake?: SubmissionIntake,
): string {
  const digest = sha256.create();
  for (const page of pages) {
    digest.update(
      encoder.encode(
        JSON.stringify([page.name, page.mimeType, page.data.length]),
      ),
    );
    digest.update(page.data);
  }
  digest.update(encoder.encode(JSON.stringify(notes ?? '')));
  digest.update(encoder.encode(JSON.stringify(intake ?? null)));
  return bytesToHex(digest.digest());
}

/** Hash the exact source view, including its offset and length. */
export function submissionSourceDigest(data: Uint8Array): string {
  return bytesToHex(sha256(data));
}
