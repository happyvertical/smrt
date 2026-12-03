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
/** Translate only the framework's known labels; arbitrary host labels stay verbatim. */
export function targetLabel(
  label: string,
  t: Translate,
  locale: string,
): string {
  if (label === 'Same as default (configured client)')
    return t(M['inference.interface.target_default']);
  if (label.startsWith('Fusion '))
    return t(M['inference.interface.target_fusion'], { name: label.slice(7) });
  if (label.startsWith('Alias '))
    return t(M['inference.interface.target_alias'], { name: label.slice(6) });
  const match = /^(\d+) inline candidate\(s\)$/.exec(label);
  if (match)
    return t(
      Number(match[1]) === 1
        ? M['inference.interface.target_candidate_one']
        : M['inference.interface.target_candidate_other'],
      { count: new Intl.NumberFormat(locale).format(Number(match[1])) },
    );
  const defaultModel = /^([^/]+)\/default model$/.exec(label);
  if (defaultModel)
    return t(M['inference.interface.target_default_model'], {
      provider: defaultModel[1] ?? '',
    });
  return label;
}
