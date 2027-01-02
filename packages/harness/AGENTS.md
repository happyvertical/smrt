# @happyvertical/smrt-harness

Node-only, single-process orchestration. The public root exports job/worker,
workspace, checker, publisher, transport and artifact contracts, registries,
the principal-bound headless foreman, first-party 4-tool sandbox worker,
read-only review/investigation helpers, and the CLI/ACP adapters.

- SMRT Agents' `ExternalCodingAgentRuns` owns sessions, attempts and outcomes.
  `HarnessRuns` adapts that public API without managing tables.
- Explicit `HostRunOptions` lets an application bind its own canonical run and
  single attempt via `HarnessRunAuthority`. The host must fence and authorize
  writes and reconcile uncertainty. Host mode forbids retries and advances the
  same attempt for terminal reporting. `FixedWorkerForeman` uses a registered
  host-selected worker without calling a model, with all normal gates intact.
- SMRT Chat's `runHeadlessToolTurn` owns model/tool dispatch and principal RBAC.
  The foreman selects a worker and writes its instruction. Only host-approved
  read operations can be offered as tools.
- SMRT Inference's `runAgentTurn` owns CLI execution, authentication and
  worktree confinement. The host resolves worktree, MCP and login bindings
  for each attempt. The worker never receives forge or Work credentials.
- A host validates workspace scope, resolves live job authority, stores and
  authorizes artifact references, implements checker and publisher plugins,
  and authenticates the transport. Never let model or worker text supply these
  services or their credentials.
- Publishing occurs after checks, through a separate host operation. An
  uncertain publication must be reconciled before retrying.

## Commands

```bash
pnpm --filter @happyvertical/smrt-harness typecheck
pnpm --filter @happyvertical/smrt-harness test
pnpm --filter @happyvertical/smrt-harness build
pnpm --filter @happyvertical/smrt-harness verify:pack
```
