# Request-scoped mail executors

`runWithMailAccess(config, operation)` and
`runWithMailSendApprovals(config, operation)` replace startup configuration only
inside the callback's async context. They reuse the package's server handoff
context (AsyncLocalStorage), shared across duplicate module loads; browser
context entry fails closed. Startup `configureMailAccess` and
`configureMailSendApprovals` remain unchanged fallbacks outside the scope.

A scoped config replaces the whole config; missing principal resolver or gate
does not inherit a global human principal or broader gate. Nested and sibling
requests keep their own principal, database and policy, including on exception
or rejection. Transaction handles are never learned into process-global fallback
state. A closed scoped database fails closed, rather than disappearing as an
expired learned database.

The host owns the actual transaction and authority. Pass its exact executor to
every canonical service/model constructor, to `MailAccessConfig.options.db`,
and to the existing `ApprovalService` used by the scoped mail-send gate. A
pool-bound gate or a preconstructed pool-bound service does not become
transaction-bound merely because another scope is active. Keep the real agent
principal, account/scopes ceilings and canonical mail ACL; neither scope lifts
any permission. Never call global configure functions per request or use mail
system access to stand in for an agent.

Use core's `withEmbeddedWriteTransaction` (or an equivalent documented framework
transaction) so embedded write-queue and connection-lock ordering remains
correct. Callback scopes are for awaited work: await every operation before
commit/return, and never retain a callback, executor or scoped service for a
detached job. Scope selection is not a transaction, row lock or authority proof.
Human send/release remains an external side effect; do not put it in a
rollback-prone transaction and claim that rollback unsends mail.

## Direct triage: lane before executor and locks

`MailAccessConfig.aroundTriage({accountId}, operation)` is an optional trusted
server callback for a direct `EmailAccount.triage` call. It runs only after the
existing native account/sync lane is acquired. Open the host transaction and
appropriate locks there, perform the fresh host semantic authorization, install
fresh scoped principal/access/approval configuration over its executor, and
**return/await operation exactly once**. Do not open a held connection or take
row locks while waiting for the native lane; its holder may need them.

The final account reload, canonical ACL checks, actor attribution, email/folder
collections, provider account and local projection writes are constructed after
scope entry from the current scoped database. This replaces the stale database
options on a prequeue account instance. Early prechecks do not confer final
authority. A changed grant, owner, capability or ceiling must still deny before
the provider mutation. The host's semantic gate belongs inside the callback;
the framework does not know the host's credential or service appointment model.

The continuation cannot be called twice or after the callback exits. Missing,
duplicate or unawaited invocation rejects the canonical result; the native lane
stays occupied until a started body settles, even if the hook throws. These
guards detect a broken host callback; they cannot undo a premature host commit
or an external effect that already occurred. The framework never retries the
continuation or exports a reentrant lane/bypass. Request JSON cannot supply this
setup callback, and REST/CLI/MCP method argument shapes are unchanged.

Absent this callback, the existing direct triage behavior is preserved. Provider
updates remain external and irreversible: partial results, stale read-back and
absolute/idempotent provider operations retain their existing semantics. A local
database rollback is not a distributed transaction with a mail server.

## Composite callers remain responsible for the whole operation

The callback covers only direct canonical triage, not the calling service's
work before or after it. In particular, Nuntius 0.1.3 loads/groups suggestions
through preconstructed dependencies, calls triage midway, and later writes
decision status; no-op groups can skip triage, and failures can become friendly
pending outcomes. This seam does not make that composite atomic. A separate
Nuntius-owned whole-group design and release is required before a host claims
same-executor suggestion acceptance. Do not copy Nuntius into the host, export
a reentrant lane or label a pool a transaction to work around this limit.

Work #711/#717 adoption is a separate follow-on. New delegated mail mutations
remain unavailable until actual reviewed upstream release and end-to-end Work
adoption prove the relevant entire operation; core issuer deployment does not
wait for this optional capability. No enrollment, provider consent or host
deployment is granted by these APIs.

Executable contracts: `src/__tests__/mail-executor-context.test.ts` and
`mail-triage-executor.test.ts`; existing mail access, held-send, triage and browser
boundary suites retain the legacy behavior checks.
