<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { pluralKey } from './localization.js';
import { L } from './strings.js';

const i18n = useI18n();
const { t } = i18n;

import type { PollProjection } from '../types.js';

interface Props {
  /** Authorized poll options, selection and optionally visible aggregate results. */
  poll: PollProjection;
  /** Prevents voting when the host does not permit interaction. */
  disabled?: boolean;
  /** Records a choice through a host-authorized service action. */
  onVote: (optionId: string) => Promise<void>;
}
let { poll, disabled = false, onVote }: Props = $props();
let busy = $state(false);
let error = $state('');
async function vote(optionId: string) {
  if (disabled || busy || poll.closed || poll.selectedOptionId !== null) return;
  busy = true;
  error = '';
  try {
    await onVote(optionId);
  } catch {
    error = L['reactions.pollcard.unable_to_record_vote_please_try_again'];
  } finally {
    busy = false;
  }
}
</script>
<section aria-label={poll.question} aria-busy={busy} data-smrt-component="PollCard">
  <h3>{poll.question}</h3>
  {#if poll.closed}<p>{t(L['reactions.pollcard.voting_is_closed'])}</p>{/if}
  <ul>
    {#each poll.options as option (option.id)}
      <li><button type="button" disabled={disabled || busy || poll.closed || poll.selectedOptionId !== null} aria-pressed={poll.selectedOptionId === option.id} onclick={() => vote(option.id)}>{option.label}</button>
        {#if poll.results !== null}<span aria-label={t(L['reactions.poll.votes_for'], { option: option.label })}>{new Intl.NumberFormat(i18n.locale).format(poll.results[option.id] ?? 0)}</span>{/if}
      </li>
    {/each}
  </ul>
  {#if poll.totalVotes !== null}<p>{t(pluralKey('reactions.poll.total_votes', poll.totalVotes, i18n.locale), { count: new Intl.NumberFormat(i18n.locale).format(poll.totalVotes) })}</p>{/if}
  {#if error}<p role="alert">{t(error)}</p>{/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
 section { min-inline-size: 0; overflow-wrap: anywhere; }
 button { max-inline-size: 100%; white-space: normal; overflow-wrap: anywhere; }
}
</style>
