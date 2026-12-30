# @happyvertical/smrt-education-ui

> **Package status (`Preview`)**. Activity formats carry explicit versions.

Render versioned learning activities in Svelte 5. `ActivityControl` edits or
reviews a structured answer. `ActivityPlayer` adds the prompt, shared context,
Check, feedback, progress, and Continue. `ActivityPaper` shows the linked paper
instructions. `ActivityAuthoring` imports, edits, validates, and exports the
same data for the learner, paper, and parent previews.

```svelte
<script lang="ts">
  import { ActivityPlayer } from '@happyvertical/smrt-education-ui';
  import type { ActivityAnswer } from '@happyvertical/smrt-education/activity';

  let { question, submitAnswer } = $props();
  let answer = $state<ActivityAnswer | null>(null);
  let pending = $state(false);
  let feedback = $state<{ outcome: 'correct' | 'incorrect' | 'ungraded' | 'error' }>();

  async function check(value: ActivityAnswer) {
    if (pending) return;
    pending = true;
    try {
      feedback = { outcome: await submitAnswer(value) };
    } catch {
      feedback = { outcome: 'error' };
    } finally {
      pending = false;
    }
  }
</script>

<ActivityPlayer
  activityKey={question.questionRevisionId}
  definition={question.activity}
  prompt={question.prompt}
  {answer}
  {pending}
  {feedback}
  onanswer={(value) => { answer = value; }}
  oncheck={check}
/>
```

In production, bind `submitAnswer` to the host's authorized
[activity Check](../education/agents/interactive-activities.md). Use the same
request key when retrying an unconfirmed Check. Send a fresh key for a new
deliberate Check. Use `mode="review"` with the saved definition, prompt, and
answer for a static snapshot. Capabilities such as media access, attempt
history, and progression live in the host and Education services.

Pass `quiet` and `reducedMotion` from host preferences. The player also follows
the user's system motion preference. Supply `renderAsset` to render an
authorized figure. The alternative text is available when the visual cannot
load. Spatial controls use an injected figure when available and offer
labelled controls beside the visual. Passage highlighting keeps the original
text intact and marks the saved ranges in review.

Styling uses smrt UI tokens and component root/part hooks. Grouping controls expose
`data-activity-component` and the `placement-board`, `group`, `unplaced`,
`pieces`, `piece`, and `ten-frame` parts. Host-provided effects mount only
when effects are enabled and should clean up when they unmount.

The package exports `activityExamples` and `createActivityExample` for
preview and testing across the supported controls. The examples contain
illustrative teaching material. Pass only the public definition and permitted
feedback to a learner component.

For host localization, include `messageCatalog` from
`@happyvertical/smrt-education-ui/i18n/catalog` in the request-local language
inventory. Standalone components use the shipped English defaults. Prompts
and activity labels remain authored curriculum content.

Verify with `pnpm --filter @happyvertical/smrt-education-ui build`,
`typecheck`, `test`, and `verify:pack`. The package uses the Svelte export
condition for Vite/Svelte SSR and browser consumers.
