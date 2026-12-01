# Method-code entitlement (#5194, decision on #5597)

A hosted app runs app-authored method code only for a tenant whose plan grants
the standard feature `app.methods` (`FEATURE_APP_METHODS`, smrt-features), AND
only where an executor outside the credential-holding process exists: a cloud
tenant's method code is never run by the in-process QuickJS sandbox (see
"Where it runs" below and engine.md "Method executors"). The desktop and every
non-cloud profile always run it in-process, with no lookup. Formulas are expression trees the database
evaluates; they never need the key.

Source: engine `src/engine/method-code.ts` (`MethodCodeGate`, `methodCodeTarget`,
`introducedCode`), the checks in `engine/host.ts` (`requireMethodCode`,
`onApp`, `applyChange`, `analyse` `addMethod`/`importTemplate`, `publishInputs`);
shell `src/lib/server/method-code.ts` (`installMethodCodeGate`,
`isMethodCodeEntitled`), `ShellContext.methodCode`, `hooks.server.ts` `init`,
`smrt.ts`. Tests: `engine/method-code.test.ts`, `lib/server/method-code.test.ts`.

- **Where it runs.** On the HOST, never in the worker. `HostOptions.methodCode`
  is `(tenantId) => boolean | Promise<boolean>`, called with the host's own
  tenant. Absent means allowed. A forked draft inherits it; the shell passes it
  to the live host and to a draft reopened after a restart, cloud holders only.
  Asked per call (no caching), so a plan change applies on the next call.
- **Run.** `onApp` refuses `runMethod`, a method tool (`callTool`) and a REST
  request whose path names a code-bearing method (`methodCodeTarget`) with
  `EngineError('refused')` and `details.code = 'method_code_not_enabled'`
  (routes keep that code, like `app_limit`). Any other op reaches the
  sandbox only through a method installed on the model prototype, which the
  hook-named rule below closes; the test pins `methodCodeTarget` over `WORKER_OPS`. A call that cannot run code is
  never charged a lookup.
- **Publish: refuse new code, keep old code inert.** `applyChange` (every
  structural command, undo, import) and `publishInputs` (preview and publish of
  a draft) refuse a definition that ADDS or CHANGES a method's code
  (`introducedCode`). `addMethod` and template import refuse before
  `checkSyntax`, so unentitled code never reaches a parser. Code already stored
  stays in the definition and is refused only at run. Chosen over refusing every
  definition that carries code because boot never validates against the key and
  an app that loses the key keeps booting, serving data and accepting unrelated
  changes (add a field, publish a draft); only its methods stop.
- **Hook-named methods.** A method named like a member the framework calls
  itself (`initialize`, `validateBeforeSave`, any `SmrtObject` or recipe-parent
  member) is not installed on the model prototype (`AppRuntime.register`), so it
  never runs on a record load or save, and gets no generated tool or route (they
  would call the framework member); it stays runnable through `runMethod` (and
  is gated there). Otherwise stored code could run on ordinary record ops
  with no run-time check.
- **Reserved names (#5194).** `validate(def, stored?)` refuses a method added or
  renamed to a reserved name, with an error naming the conflict. Reserved is
  `reservedMethodReason` (definition.ts), the one rule the runtime also uses: a
  CRUD action (`CRUD_ACTIONS`: `list`, `get`, `create`, `update`, `delete`,
  which the generated `<model>_<action>` tools and routes own) or a framework
  member (hook names, any `SmrtObject` or recipe-parent member). `stored` is
  the definition already in place: a method it has keeps loading, so
  `applyChange`, `assertValid` and import pass the current definition, and the
  boot, recovery and draft-chain checks pass the stored definition itself.
  Such a stored method stays inert: never installed, no generated tool or
  route, and `methodCodeTarget` never reads `<model>_list` or `/api/<route>/list`
  as the method, so a tenant without `app.methods` still gets the CRUD list.
  It remains runnable (and gated) through `runMethod` only.
- **Undo.** `analyseUndo` applies the same rule as a change: an undo that
  brings back code the current definition lacks needs the key.
- **Fail closed.** A gate that throws (stores down, check not installed) refuses
  with `unavailable`; a non-`true` answer is a refusal.
- **Messages.** Owner-facing, no plan names or prices: the method, "not enabled
  for this workspace", records, reports and formulas keep working, method code
  runs in the desktop app.
- **Startup.** Cloud `init` builds the check (`installMethodCodeGate`) over the
  deployment database, or the server does not start. The desktop imports
  nothing.
- **Where it runs (#5780, #5597).** The entitlement is necessary, not
  sufficient. A cloud holder passes `methods` from `ShellContext.methodExecutor`;
  absent, `refusedMethodExecutor`: `runMethod`, a method tool, a method REST
  route, `addMethod` and a template import carrying code all answer
  `EngineError('refused')` with `details.code = 'method_runner_not_configured'`,
  after the entitlement check and before anything is queued or parsed. Stored
  code stays inert; records, reports and formulas are unaffected. A PostgreSQL
  host in the engine refuses on its own, whatever the shell passes. At startup
  (`installMethodRunner`, `lib/server/method-runner.ts`) the cloud profile logs
  one structured warning when nothing is configured. With
  `SMRT_APP_SHELL_METHOD_RUNNER_URL` set it builds the remote executor
  (engine.md "Remote method executor") from the audience and signing keys, or
  the server does NOT start (a half-configured runner must never quietly become
  "no runner"); settings are in [cloud profile](cloud-profile.md) and
  [deploy](deploy.md). No setting selects the in-process sandbox on cloud.
- **Runner failure.** A runner that cannot be reached, answers wrongly or is
  out of time is `method_runner_unavailable` (503), before any snapshot or
  write, the operation rolled back; every runner slot busy for the whole
  budget is a 503 "busy". Records, reports, formulas and publishing keep
  working, and the engine's readiness does not depend on the runner.
