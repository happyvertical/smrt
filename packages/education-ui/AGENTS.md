# SMRT Education UI

This package owns the Svelte activity controls, lesson presentation, print
views, and local authoring previews. Use the browser-safe
`@happyvertical/smrt-education/activity` entry for validation and sample
evaluation. The Education services own authorization, durable attempts,
grading, and release history. The host supplies prompts, a permitted asset
renderer, and delivery callbacks.

Use the same control in learner, preview, and review modes. Keep keyboard/tap
paths and labelled review available without animation, audio, or figures. Use
SMRT UI primitives and tokens. Add the public component root styling hooks
described in [SMRT UI](../smrt-ui/AGENTS.md).

Run `pnpm --filter @happyvertical/smrt-education-ui build`, `typecheck`,
`test`, and `verify:pack`.
