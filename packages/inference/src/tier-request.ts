import type { InferenceTierRequest } from '@happyvertical/smrt-core';

/** Canonical request identity for resolving the app's concrete default tier. */
export const AUTO_TIER = 'auto' as const satisfies InferenceTierRequest;
