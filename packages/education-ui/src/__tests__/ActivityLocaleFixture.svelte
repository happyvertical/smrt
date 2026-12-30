<script lang="ts">
import type {
  ActivityAnswer,
  ActivityDefinition,
} from '@happyvertical/smrt-education/activity';
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import ActivityPlayer from '../ActivityPlayer.svelte';

let {
  definition,
  prompt,
  snapshot,
  oncheck,
}: {
  definition: ActivityDefinition;
  prompt: string;
  snapshot: I18nSnapshot;
  oncheck: (answer: ActivityAnswer) => void;
} = $props();

const store = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect(() => {
  store.snapshot = snapshot;
});
</script>

<ActivityPlayer {definition} {prompt} answer={null} {oncheck} />
