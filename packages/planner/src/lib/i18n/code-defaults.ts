import { getRegisteredDefault } from '@happyvertical/smrt-ui/i18n/registry';
import { captionMessages } from './strings.captions.js';
import { M } from './strings.js';
import { RECEIPT_MESSAGES } from './strings.receipts.js';

/** Finite owned declarations; key order matches the public English catalog. */
export const plannerDefaultKeys: readonly string[] = Object.freeze(
  [
    ...new Set([
      ...Object.keys(M),
      ...Object.keys(RECEIPT_MESSAGES),
      ...Object.keys(captionMessages),
    ]),
  ].sort(),
);
const ownedKeys = new Set(plannerDefaultKeys);

/** Read only this package's registered code defaults, never host templates. */
export function plannerCodeDefault(key: string): string | undefined {
  return ownedKeys.has(key) ? getRegisteredDefault(key) : undefined;
}
