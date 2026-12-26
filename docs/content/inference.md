---
title: Inference tiers, bindings and usage
---

# Inference tiers, bindings and usage

Every smrt object can call a model: `is()`, `do()`, `describe()`,
`evaluate()`, prompts and agents. This guide is for the app author who
decides which model answers those calls, who else may change that, what
happens when a model fails, and how to see how each model does. Each section
is short and links to the package document that holds the full contract.

An app with one provider and no `inference` config needs none of this: every
call runs on the one configured client, exactly as before. Read on when you
want a second model, a fallback, user or tenant choice, or hosted inference.

> **Scope boundary (no weight or adapter fine-tuning):** Shipped AI telemetry
> (`_smrt_ai_usage`, `_smrt_ai_runs`, evaluations, and opt-in transcripts),
> prompt overrides, inference tier fallbacks/fusions, and persona reflection do
> **not** include weight or adapter fine-tuning. Model-training and
> `smrt-learning` contracts (`#6185`) remain open, and `smrt-training-studio`
> is a separate private repository.

## Vocabulary

These words mean one thing everywhere in the smrt docs.

| Term | Meaning |
| --- | --- |
| **tier** | The quality a call asks for: `cheap < good < great < best`, plus `auto`. Never a model name. |
| **target** | What a tier is bound to: one model, an alias, a candidate list, or a fusion. |
| **binding** | A tier → target assignment made by some layer (app config, a tenant, a user). |
| **candidate** | One entry of a chain: a provider and model, a preset and model, or another alias. |
| **chain** | An ordered candidate list, walked until one answers. |
| **alias** | A named chain (`frontier`), defined once and bound to any tier. |
| **substitution** | A recorded step from one candidate (or tier) to the next, with its reason. |
| **latency** | `interactive` or `background`: whether a caller waits for the answer. A hint a binding may honor, not a tier. |
| **effort** | Reasoning effort (`low` to `max`), set on a prompt with `ai: { effort }` or by a tier binding. It travels beside the tier and never picks the model. |
| **prompt key** | The registered name of a prompt (`definePrompt({ key })`). Every tracked call carries one; usage, comparison and evaluation are grouped by it. |
| **tracked client** | The AI client that records a call: it mints the call id, reserves budget, and writes the usage row. `createTrackedAiClient()` builds one for code that is not a `SmrtObject`. |
| **fusion** | A consumer-defined multi-call recipe over prompt keys, run as one call. |
| **seat** | One prompt + target inside a fusion. |
| **mode** | A principal's stored choice: `byo`, `local`, `hosted` or `off`. |
| **source** | Where a binding came from: `byo`, `local`, `hosted` or `app`. Recorded on every usage row. |
| **call** | One model request; one `_smrt_ai_usage` row. |
| **run** | One piece of AI work with its own record (a fusion, a chat turn, a workflow): one `_smrt_ai_runs` row, its events, and one usage row per call. A call on its own is not a run. See [AI runs](./ai-runs.md). |
| **run type** | The shape of a run: `fusion`, `turn` or `workflow`, or an app's own `@scope/pkg:type`. |
| **trajectory** | The ordered events of one run, read with `getRunTrajectory(runId)`. |
| **budget** | The limits a run must stay within (`maxTokens`, `maxCost`, `maxCalls`, `maxSteps`, `maxDurationMs`, `repairRetries` and more). A call reserves room before it is sent; a limit stops the run with a typed reason and a durable run can be resumed. |
| **evaluation** | A judgment recorded later about a call or a run (a label such as `good` or `wrong`, a score), by a person, the app or a grader. It replaces the older "outcome". |
| **transcript** | The stored, redacted text of a call, opt-in; one `_smrt_ai_transcripts` row. |

### Tracking a client the host has selected

Use the ordinary tracked client when the prompt's tier and the principal's
settings should choose a route. A configured `ai` client is still the
default for that route. When the host has already authorized and selected
a client for this caller, pass it as an explicit binding instead.

```ts
const tracked = createTrackedAiClient({
  db,
  tenantId,
  binding: {
    ai: selectedClient,
    label: { provider: selectedProvider, model: selectedModel },
    source: 'byo',
  },
});
const client = await tracked.client(trackedPromptCall(prompt), { runContext });
```

A binding keeps the prompt's identity and the run's budget, reservations,
and usage records without resolving its tier again. The provider comes
from the bound client, and a response can report the model that served the
call. Pass operator-verified attribution and source. The host still owns
authorization and model selection. The hosted inference gate checks
each bound hosted request before it is sent. Any fallback stays with
the component that owns the provider policy.

| Caller | Where the route is selected |
| --- | --- |
| App-shell workbook import and its retries | The owner's selected assistant engine, before the tracked planning call. |
| App-shell API-key assistant and review | The owner's verified single-provider binding. An unresolved chain remains on the normal routing path. |
| App-shell ChatGPT assistant and review | The sign-in adapter selects and calls its own model. This path uses its existing direct transport. |
| Shared SvelteKit assistant and its hosted workflow turns | The host's first verified provider selection. Caller-supplied defaults keep automatic routing unless the host supplies an explicit binding. |
| Prompt comparison with a configured client | The comparison setup fixes the client for both prompt variants. |
| Generic workflow jobs | Inference resolves each step's prompt profile. |
| Local CLI engines | The external driver makes the call. The run records the external call. |

## 1. One provider

Configure the one client as you always have: `SMRT_AI_PROVIDER`,
`SMRT_AI_API_KEY`, `SMRT_AI_MODEL` (and `SMRT_AI_BASE_URL` for a gateway or
local server), or `ai` in `smrt.config.ts` / `config({ ai })`. The resolution
order is in the [smrt-config README](./packages/config.md). With nothing
else, every tier is bound to that client, so `tier: 'great'` and no tier run
on the same model.

```bash
smrt doctor --ai          # offline: providers, key variables, models, aliases, cycles
smrt doctor --ai --probe  # also asks each endpoint for its model list
```

`smrt doctor --ai` checks each tier, alias and fusion binding offline: the
provider is known, its key variable is set, a model is named, aliases
resolve and do not loop. It exits 1 when a binding cannot resolve. `--probe`
asks each endpoint for its model list (key sent only to its own endpoint)
and reports the model's JSON, tool and context capabilities. Keys never
appear in its output.

To let people change the provider, key and model from your app, mount
`InferenceSettingsPanel` from `@happyvertical/smrt-inference/svelte` in your
settings page. Its default view is the whole screen a one-provider app
needs; the tier ladder, aliases and fusions stay behind "Advanced". Keys go
from the panel to your server action and into smrt-secrets, never back to
the browser. Wiring: [Inference settings](./inference-settings.md).

## 2. Tiers

Ask for quality, not a model. `tier` works on `is()`, `do()`, `describe()`
and `evaluate()`'s generative route:

```ts
await article.is('is about local politics', { tier: 'cheap' });
await article.do('Write a headline', { tier: 'good', latency: 'interactive' });
```

- `auto` resolves to `inference.defaultTier` (default `good`) and records
  `auto → good`; it never consults a model to choose.
- `latency: 'interactive' | 'background'` is a hint a binding may honor.
  `fast` is not a tier: a cheap model is not always a fast one.
- A call without `tier` keeps the configured client and never consults a
  binding, unless the principal has chosen a mode (section 5).
- Prompts declare a tier as their profile: `definePrompt({ key, template,
  ai: { profile: 'good' } })`. Every framework prompt already declares one
  (#4755): classification `cheap`, summaries and translations `good`,
  synthesis over user content `great`, nothing `best`. Tenants change a
  prompt's tier through prompt overrides; see the
  [smrt-prompts README](./packages/prompts.md).
- Bind tiers in config, or per tier with `SMRT_INFERENCE_<TIER>_PROVIDER` /
  `_MODEL` and `SMRT_INFERENCE_DEFAULT_TIER`.
- When every candidate of a tier fails, the call moves down to the next
  cheaper tier and records the step. It never moves up. Pin a floor with
  `minimumTier` on the call or `ai: { minimumTier }` on the prompt; set
  `inference.degrade: false` to stop degrading entirely.
- Reasoning effort travels beside the tier (#5005): `ai: { effort }` on the
  prompt (`low`, `medium`, `high`, `xhigh`, `max`; validated, never an open
  `params` entry, so a tenant override cannot widen it), sent as
  `reasoning: { effort }`. A tier binding may carry a default in its
  `params.reasoning` (config-file tiers). Precedence: the caller's option, the
  prompt, the binding, the provider's default.
- A local agent CLI (Claude Code, Codex) or a ChatGPT plan sign-in has no
  stored binding: its tiers bind to the engine's own ranked models
  (`best`/`great` the strongest, `good` the next, `cheap` the lowest). See
  [inference settings](./inference-settings.md#which-model-answers-on-a-local-ai-or-chatgpt-plan).

> **Behaviour change (#5005).** On a non-API engine the model that answers is
> now chosen by the tier through `engineTierModel`
> (`packages/inference/src/engine-tiers.ts`), not by the engine's own
> default.
> The assistant asks for `best`, so it answers on the engine's strongest
> model (`fable` on Claude Code, `gpt-6-astra` on Codex); `good` and `cheap`
> step down the ranking. An app that relied on the engine's default model
> sees a different model answer until it binds tiers itself.

Work that is more than one call (a fusion, a chat turn, a multi-step
workflow) is a **run** with a budget and a trajectory; see [AI runs](./ai-runs.md).
A new piece of AI work is a registered prompt, a tracked call carrying its
prompt key, and for several steps a `smrt-workflows` definition.

Contract: [core inference.md](https://github.com/happyvertical/smrt/blob/main/packages/core/agents/inference.md).

## 3. Aliases and fallback

Install `@happyvertical/smrt-inference` and import it once at startup; the
import registers the executor that walks chains. An alias is an ordered
chain of candidates; a tier bound to it tries them in order.

A failed candidate is classified, never by message text, and the walk moves
on:

| Class | Typical cause | What happens |
| --- | --- | --- |
| `quota` | rate limit, exhausted credit | next candidate |
| `credential` | bad or missing key, unbound endpoint | next candidate |
| `missing-model` | renamed or retired model | next candidate |
| `transient` | 5xx, timeout | one retry after a short jitter, then next |
| `refusal` | refusal finish with nothing streamed | next candidate |
| `missing-capability` | the call needs JSON or tools the model lacks | next candidate, no model call |

Other client errors (a bad request, context length) are not routing
failures and reach the caller. Text already streamed is never continued by
another model.

Each step is a **substitution** `{ from, to, reason }`. The answering call's
usage row carries `tierRequested`, `tierResolved` (the tier that answered)
and the `substitutions` list. A call nothing could answer leaves one
zero-token row with the full trail and throws `InferenceExhaustedError`
(`INFERENCE_EXHAUSTED`). Contract:
[smrt-inference AGENTS](https://github.com/happyvertical/smrt/blob/main/packages/inference/AGENTS.md),
[README](./packages/inference.md).

## 4. Fusions

A fusion runs several calls as one: two models review independently and a
third weighs them, or one drafts and another answers. smrt ships the
interpreter and three modes; you define every fusion. Callers do not change:
they ask for a tier, and the tier is bound to the fusion.

| Mode | Seat calls | Shape |
| --- | --- | --- |
| `single` | 1 | one seat |
| `pair` | 3 | seats 0 and 1 in parallel, seat 2 merges both |
| `handoff` | 2 | seat 0 drafts, seat 1 answers from the draft |

A seat is a smrt-prompts key (its resolved template is the seat's
instructions, so tenant prompt overrides apply) plus a target: a tier, an
alias, a candidate list or one model, never another fusion. Each seat runs
through its own chain, so one seat's fallback is a substitution of that
seat, not an extra seat. The seat-call count is fixed; actual requests can be
higher: a fallback candidate or a `transient` retry is another request for
that seat, and a gate adds one decision call.

- **Decision gate** (`pair`, `handoff`): one yes/no-style question through
  the typed decision client `evaluate()` uses. When the chosen label clears
  `minConfidence`, the remaining stage is skipped and recorded `skipped`.
  With no decision client the stage always runs and no gate call is made.
  So a gated `pair` makes two seat calls and the gate call when the gate
  skips the merge, and four calls when it does not.
- **Failure semantics.** A dead seat never aborts a `pair`: the merge seat is
  told which seat failed. A dead merge or answer seat falls back to the
  first live output and the run is recorded `degraded`. When every seat
  dies the call throws `InferenceFusionError` (`INFERENCE_FUSION_FAILED`);
  an empty answer is never returned.
- Each fusion is a `fusion` run: its `_smrt_ai_runs` row is written when it
  starts and ends `done` (with `degraded` set when a seat died or
  substituted), `failed`, or `stopped` at a budget limit; every seat call has
  its own usage row and `call` event in the run. A fusion needs usage
  persistence on. See [AI runs](./ai-runs.md).

### Worked example

An app with OpenAI and Anthropic keys (`OPENAI_API_KEY`,
`ANTHROPIC_API_KEY`), all four tiers bound, two aliases, and an
adversarial review on `best`:

```ts
import '@happyvertical/smrt-inference';
import { config } from '@happyvertical/smrt-core';
import { definePrompt } from '@happyvertical/smrt-prompts';

definePrompt({ key: 'review.skeptic', template: 'List every flaw and risk in the input.' });
definePrompt({ key: 'review.advocate', template: 'Make the strongest case for the input.' });
definePrompt({ key: 'review.judge', template: 'Weigh both reviews and give a verdict.' });

config({
  ai: { provider: 'openai', model: 'gpt-5-mini' }, // the configured client
  inference: {
    defaultTier: 'good',
    aliases: {
      frontier: {
        candidates: [
          { provider: 'anthropic', model: 'claude-sonnet-4-5' },
          { provider: 'openai', model: 'gpt-5' },
        ],
      },
      workhorse: {
        candidates: [
          { provider: 'openai', model: 'gpt-5-mini' },
          { provider: 'anthropic', model: 'claude-haiku-4-5' },
        ],
      },
    },
    tiers: {
      cheap: { provider: 'openai', model: 'gpt-5-nano' },
      good: { alias: 'workhorse' },
      great: { alias: 'frontier' },
      best: { fusion: 'adversarial-review' },
    },
    fusions: {
      'adversarial-review': {
        mode: 'pair',
        seats: [
          { name: 'skeptic', prompt: 'review.skeptic', target: { provider: 'anthropic', model: 'claude-sonnet-4-5' } },
          { name: 'advocate', prompt: 'review.advocate', target: { provider: 'openai', model: 'gpt-5' } },
          { name: 'judge', prompt: 'review.judge', target: { alias: 'frontier' } },
        ],
        gate: {
          criteria: 'Both reviews reach the same verdict.',
          sufficientWhen: { choice: 'agree', minConfidence: 0.85 },
        },
      },
    },
  },
});

await proposal.do('Review this proposal', { tier: 'best' }); // 3 seat calls (+ gate), 1 run row
await proposal.do('Summarize it', { tier: 'good' });         // gpt-5-mini, then Claude Haiku
```

If OpenAI rate-limits the `good` call, Claude Haiku answers and the usage row
records `{ from: 'openai/gpt-5-mini', to: 'anthropic/claude-haiku-4-5',
reason: 'quota' }`. If the skeptic seat dies, the judge is told and the run is
`degraded`. Contract:
[fusions.md](https://github.com/happyvertical/smrt/blob/main/packages/inference/agents/fusions.md).

## 5. Who decides what

Bindings are layered. Per tier, highest first: the user's stored binding,
the tenant's stored binding, an allowed tenant override row, the app
override row, the `inference` config, then the configured client. Each
layer replaces a target whole, so a key never follows a target to another
layer's provider.

- **App** (you): the `inference` config, plus app override rows written from
  the settings panel (`_smrt_inference_overrides`, created by
  `smrt db:migrate`). Aliases and fusions are defined only here. A fusion
  saved in the settings panel runs like one from config: for one name, the
  app row wins over `inference.fusions`, which wins over `defineFusion()`
  (the panel's fusion list shows the same winner). A stored fusion is
  checked again before every run, seat prompt keys included; an invalid
  one fails with `InferenceConfigError` and no seat runs.
- **Tenant**: may bind a tier only to a target on the app row's
  **allow-list** (`alias:frontier`, `model:openai/*`); no list means
  tenants bind nothing. Narrowing the list disables existing tenant rows.
- **User**: a stored provider config (their own key, a local server, or a
  hosted key) applies only inside their own tenant.
- **Keys** live only in smrt-secrets (`inference.provider-config`), written
  by your server action, bound to the origin of the endpoint they were
  entered for, never sent anywhere else and never read back by the browser.
  User choices (mode, provider, model, default tier) are smrt-preferences.
- Agents serve many users, so they read only the tenant layer and never a
  user's binding.

Register the composition once at startup:

```ts
import { registerUserInferenceResolver, createUserInferenceResolver } from '@happyvertical/smrt-inference/resolver';
import { createInferenceOverrideResolver } from '@happyvertical/smrt-inference/server';

registerUserInferenceResolver(
  createUserInferenceResolver({ db, fallback: createInferenceOverrideResolver({ db }) }),
);
```

**Modes.** A user or tenant may store a mode. `off` stops every call that
goes through the app's inference clients for that principal; `byo`, `local`
and `hosted` bind only a stored binding of that source and never fall back
to your app config. Modes do not govern a typed decision client the app
configured for `is()` / `evaluate()` (#3158): that route keeps running, so
leave it unconfigured where `off` must mean no model traffic. With no mode, the layers
above apply. When AI cannot run, core throws `InferenceUnavailableError`
(code `AI_UNAVAILABLE`, `reason: off | unconfigured | entitlement |
capability`) before any model call, and nothing is recorded:

- `is()` throws; it never turns "unavailable" into `false`.
- Agents end the run `skipped` with the reason, without retrying.
- Chat routes answer a structured `ai_unavailable` 503, and `AssistantDock`
  with `aiSettingsHref` shows "AI is off" with a link to your settings page.
- Your own UI asks first: `getInferenceStatus()` /
  `isInferenceAvailable()`, `createInferenceStatusHandler()` for a SvelteKit
  route, or the generated `GET {basePath}/_inference`. The answer names the
  mode and reason, never a key, endpoint or model.
- `capability` means the bound model lacks something the call requires
  (JSON mode, tools, context); see capability fallbacks in
  [core inference.md](https://github.com/happyvertical/smrt/blob/main/packages/core/agents/inference.md#capabilities-and-fallbacks-4758).

Contracts: [resolver.md](https://github.com/happyvertical/smrt/blob/main/packages/inference/agents/resolver.md),
[settings.md](https://github.com/happyvertical/smrt/blob/main/packages/inference/agents/settings.md),
[chat ai-unavailable.md](https://github.com/happyvertical/smrt/blob/main/packages/chat/agents/ai-unavailable.md).

## 6. Hosted inference

Hosted inference is AI you pay for and resell: each entitled user gets a
key on your gateway (Bifrost or LiteLLM), stored as their binding with
`source: 'hosted'`.

- **Entitlement.** The paid feature key `inference.hosted`
  (`FEATURE_INFERENCE_HOSTED`, default off) is granted by a subscription
  plan. Register `createHostedInferenceEntitlementListener()` with
  smrt-subscriptions so a plan change provisions or revokes the tenant's
  users, and run the reconciler on a schedule.
- **Provisioning.** `createHostedInferenceProvisioner()` from
  `@happyvertical/smrt-inference/node`, or `smrt inference:hosted provision |
  revoke`, mints and revokes per-user gateway keys. The gateway is configured
  by `SMRT_INFERENCE_HOSTED_*`; with no provider set, hosted is off (local
  installs). Needs `@happyvertical/ai` 0.111.7 or later.
- **Key lifecycle.** A plan change updates each key's gateway budget. A
  downgrade or revoke stops smrt using the key first, then deletes it on
  the gateway. A delete that fails is recorded as owed, and the next revoke
  or reconcile retries it. The tenant's gateway project is looked up before
  one is created, so a crash during provisioning never makes a second one.
- **Spend caps.** Plans cap hosted spend per tenant and per user with plan
  thresholds on `ai.hosted.spend_micros` and `ai.hosted.user_spend_micros`
  (integer micro-dollars). Give hosted models a cost rate: uncosted calls add
  nothing to spend.
- **Gate.** `registerHostedInferenceGate({ killSwitch, spend })` from
  `@happyvertical/smrt-inference/gate` checks every `source: hosted` call
  before it runs: kill switch, tenant, entitlement, then caps. A block throws
  `AI_UNAVAILABLE` (`reason: 'entitlement'`) and writes one `blocked` usage
  row as the audit record; `byo`, `local` and `app` calls never reach it.
- **Kill switch.** `smrt inference:hosted disable [--tenant <id>]` stops
  hosted calls on the next request, with no restart.

**Precedence.** For feature flags, a global override beats a plan grant: a
global DISABLE stops the feature for every tenant, granted or not. A tenant
override still beats both. The hosted kill switch
(`inference.hosted.enabled`) is stricter: a global DISABLE beats
everything, tenant rows included.

Contracts: [hosted.md](https://github.com/happyvertical/smrt/blob/main/packages/inference/agents/hosted.md),
[smrt-features README](./packages/features.md),
[smrt-subscriptions AGENTS](https://github.com/happyvertical/smrt/blob/main/packages/subscriptions/AGENTS.md),
[runtime profiles](./runtime-profiles.md).

## 7. Seeing how models do

Every call writes one `_smrt_ai_usage` row: provider, model, operation,
tokens, estimated cost, duration, class and tenant, plus the prompt key, tier
requested, tier resolved, source, run id and substitutions. Prompt key, tiers
and run id are indexed columns; the rest stay in `tags`.

```bash
smrt ai:usage --by prompt,model,tier --since 7d
smrt ai:usage --by fusion          # also totals fusion runs (_smrt_ai_runs)
smrt ai:usage --runs               # runs of every type, by status
smrt ai:usage --by source --tenant <id>
```

Filters choose what is totalled, never what is accounted for: calls without
a prompt key print as `(unattributed)`, calls without a cost rate are counted
as uncosted, hosted-gate blocks count as `blocked`, and other tenants' rows
are counted as excluded.

**Evaluations.** A call cannot grade itself, so record the verdict when
you know it: `recordAiEvaluation(db, { callId | runId, label?, value?,
metric?, scale?, evidence?, evaluator })`, where `callId` is the usage row's
id and `evaluator` is `human`, `app` or `grader:<name>@<version>`. A fusion
is judged through its run. Evaluations stay in the call's tenant and are never
pruned with usage rows; `smrt ai:usage` reports their labels per bucket.

**What is recorded.** Usage and run rows hold metadata only: never
prompts, responses or keys (content is the opt-in transcript below). The
system retention sweep prunes usage and run rows after 90 days by default
(`config({ retention })`).

**Transcripts.** An app can opt in to storing the text of calls:
`config({ inference: { transcripts: { enabled: true, sample: 0.1, maxBytes:
65536 } } })` or `SMRT_INFERENCE_TRANSCRIPTS=1`. Successful calls are
sampled (per prompt key with `transcripts.prompts: { '<key>': { sample } }`);
failed, fallen-back and degraded calls, and calls passing `transcript: true`,
are always kept, and `transcript: false` is never kept. The setting is
app-level only, with no tenant override. A host redactor
(`setTranscriptRedactor()`) runs before every write and the built-in one
always runs after it: the client's key, the object's `sensitive` field values
and known secret shapes are masked. Chat is excluded (it keeps its own
history), each row is capped at `maxBytes` with a head-and-tail cut, and
transcripts are pruned after 30 days while usage rows and labels stay for
90. A transcript's `callId` is the entry call's id, which its usage rows carry
in `entry_call_id`. Reads name a tenant
and are audited: `listAiTranscripts(db, { actor, tenantId, ... })`,
`smrt ai:transcript <callId> --tenant <id>`, and `smrt ai:usage
--with-transcripts --tenant <id> [--prompt <key>]` for the worst-labelled
calls. In the [settings panel](./inference-settings.md) a platform admin
(`appEditable`) can turn transcripts on or off and set the sample rate and
byte cap, which writes the app-level row (the environment variable still
wins). The Usage tab shows how many calls have transcripts and links to
your own transcript page.

```ts
setTranscriptRedactor((messages, { part }) =>
  messages.map((m) => ({ ...m, content: scrubEmails(m.content) })),
);
const [t] = await listAiTranscripts(db, { actor: user.id, tenantId, callId });
await recordAiEvaluation(db, {
  callId: t.usage[0].id,
  label: 'wrong',
  value: 0,
  evaluator: 'human',
});
```

**Comparing.** `smrt ai:compare --prompt <key> --a hash:<h1> --b
hash:<h2> --tenant <id>` (also `model:` and `tier:` sides) compares two
prompt versions or models on calls, cost, latency percentiles, fallback and
degraded rates, label distribution and mean score; rows matching neither
side are counted, not dropped. `--transcripts N` prints each side's N
worst-labelled transcripts side by side (an audited read). `smrt
prompts:history <key> --tenant <id>` lists the template hashes seen with
first and last seen and call counts. Both read one tenant unless
`--all-tenants`; in code, `compareAiPromptRuns(db, { promptKey, a, b,
tenantId })` and `listAiPromptTemplateHistory()`.

Contract: [core ai-usage.md](https://github.com/happyvertical/smrt/blob/main/packages/core/agents/ai-usage.md).
