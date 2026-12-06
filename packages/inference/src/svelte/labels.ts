import { M } from './i18n.js';

type Translate = (
  key: string,
  vars?: Record<string, string | number>,
) => string;
/** Display labels only: persisted tiers and target identities remain unchanged. */
export function tierLabel(tier: string, t: Translate): string {
  const keys: Record<string, string> = {
    cheap: M['inference.interface.tier_cheap'],
    good: M['inference.interface.tier_good'],
    great: M['inference.interface.tier_great'],
    best: M['inference.interface.tier_best'],
  };
  return keys[tier] ? t(keys[tier]) : tier;
}
