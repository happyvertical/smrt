# @happyvertical/smrt-facts

Distributed knowledge base with semantic deduplication, provenance tracking, and evolution chains.

## Models

- **Fact**: atomic knowledge unit with `textRefined`, auto-generated embeddings, status (active/pending/superseded), confidence score. Evolution via `previousFactId` (predecessor→successor with corrections/contradictions/refinements). NOT a structural hierarchy — Fact deliberately does not extend `SmrtHierarchical`; `parentId` is reserved for true structural parents elsewhere in the framework.
- **FactSource**: provenance — URL, type, `credibility` (0-1), extraction timestamp.
- **FactSubject**: polymorphic entity linking — `entityType` + `entityId` (no FK, string-based). `conflictColumns: ['fact_id', 'entity_type', 'entity_id']`.
- **FactContent**: join table linking facts to Content. `conflictColumns: ['fact_id', 'content_id', 'relationship']`.

## Semantic Reconciliation

`reconcile()` uses three zones:
- **≥0.85 similarity**: auto-merge (same fact, update metadata)
- **0.60–0.85**: AI disambiguation — asks model to decide create/merge/branch
- **<0.60**: new fact (no match)

## Evolution Chains

`getEvolutionChain()` (root→current), `getLatestInChain()` (highest confidence leaf), `getEvolutionTree()` (BFS all descendants). All traversals use `visited` Set for cycle detection.

## Confidence Scoring

`recalculateConfidence()`: weighted formula from `sourceCount`, `avgSourceCredibility`, `daysSinceLastSource`, `corroborationScore`.

## Prompt tiers (#4755)

Rule in `../prompts/AGENTS.md`. `smrtFacts.extractCandidates`,
`smrtFacts.extractArticleClaims` and `smrtFacts.reconcile` → `great`
(persisted facts and merges); `smrtFacts.assessClaimSupport` → `cheap`
(closed-vocabulary status). `FactCollection.preparePromptCall()` binds the tier
through `prepareAiOperation()`; a message-only client injected as `options.ai`
that core does not adopt (no `embed`) is used as is with `routeTier: false`;
one core adopts binds the tier. A typed-decision client answers
reconciliation without any tier (#3158).

## Gotchas

- **Embedding failures non-fatal**: try/catch with silent fail — doesn't block fact creation
- **Metadata auto-stringify**: constructor `JSON.stringify`s objects; getters return parsed objects
- **AI disambiguation fallback**: if AI fails, defaults to branch (safer than merge)
- **Embeddings config**: `fields: ['textRefined'], autoGenerate: true, combinedField: {...}`
- **Optional tenancy** with nullable tenantId. `findWithGlobals(tenantId)` for tenant + global facts
- **Confidence/credibility must initialize `0.0`, never `0`**: they are rates, not money — inherently fractional. An integer literal compiles to an INTEGER column and a `[0, 1]` score becomes unstorable, so PostgreSQL raises `22P02` while SQLite silently accepts it. `FactEvidence.confidence` carried that bug until #2361; `pnpm --filter @happyvertical/smrt-facts test:postgres` is the lane that holds the line. (Money elsewhere in the framework goes the other way — integer minor units.)

## Validation

`pnpm --filter @happyvertical/smrt-facts typecheck` checks production code and
the in-source TypeScript test suite in separate no-emit projects.
