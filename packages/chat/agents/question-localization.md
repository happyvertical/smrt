# Structured question localization

Code-authored questions may attach optional `promptKey` and `submitLabelKey`, fields may attach `labelKey`, and options may attach `labelKey` and `hintKey`. Every node may carry named scalar `variables` (`string`, finite `number`, `boolean`, or `null`). Keep the existing literal prompt/labels as fallbacks and include the owning keys in the host's explicit application catalog.

`localizeAssistantQuestion(question, t)` is a pure presentation copy. The bundled form derives that copy from the current i18n snapshot, including its answered summary. IDs, option values, defaults, keywords and submitted answers remain unchanged. Missing translations use the supplied fallback. The wire parser retains bounded keys and scalar variables; unknown or malformed presentation hints do not make an otherwise valid question unusable.

Verify with `pnpm --filter @happyvertical/smrt-chat exec vitest run src/svelte/question-presentation.test.ts src/svelte/components/assistant/__tests__/assistant-question.test.ts`.
