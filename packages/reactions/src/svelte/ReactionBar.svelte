<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from './strings.js';

const i18n = useI18n();
const { t } = i18n;

import type { ReactionKind, ReactionTally } from '../types.js';

interface Props {
  /** Authorized aggregate counts and selected reaction state for the current actor. */
  reactions: ReactionTally[];
  /** Prevents changes when the host does not permit interaction. */
  disabled?: boolean;
  /** Applies the desired reaction state through a host-authorized service action. */
  onChange: (kind: ReactionKind, active: boolean) => Promise<void>;
}
let { reactions, disabled = false, onChange }: Props = $props();
const reactionLabels: Record<string, string> = {
  like: 'reactions.kind.like',
  love: 'reactions.kind.love',
  celebrate: 'reactions.kind.celebrate',
  insightful: 'reactions.kind.insightful',
  support: 'reactions.kind.support',
};
let busy = $state(false);
let error = $state('');
async function change(kind: ReactionKind, active: boolean) {
  if (disabled || busy) return;
  busy = true;
  error = '';
  try {
    await onChange(kind, active);
  } catch {
    error =
      L['reactions.reactionbar.unable_to_update_reaction_please_try_again'];
  } finally {
    busy = false;
  }
}
</script>
<div role="group" aria-label={t(L['reactions.reactionbar.reactions'])} aria-busy={busy} data-smrt-component="ReactionBar">
  {#each reactions as reaction (reaction.kind)}
    <button type="button" disabled={disabled || busy} aria-pressed={reaction.selected} onclick={() => change(reaction.kind, !reaction.selected)}>{t(Object.hasOwn(reactionLabels, reaction.kind) ? reactionLabels[reaction.kind] : L['reactions.kind.other'])} <span>{new Intl.NumberFormat(i18n.locale).format(reaction.count)}</span></button>
  {/each}
</div>
{#if error}<p role="alert" data-smrt-component="ReactionBar">{t(error)}</p>{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
 div[role="group"] { min-inline-size: 0; overflow-wrap: anywhere; }
 button { max-inline-size: 100%; white-space: normal; overflow-wrap: anywhere; }
 div[role="group"] { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-2); }
}
</style>
