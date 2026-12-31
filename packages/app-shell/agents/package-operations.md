# Package operations run together

One package operation at a time (`host.packageOperation`) is described in
[package recipes](package-recipes.md). This is the call that runs
several as one.

`host.packageOperationBatch(principal, steps, { approved })` runs a list of
`{ recipe, operation, input, from }` steps in order as one transaction: all
are saved or none is.

- Each step is checked and recorded exactly as one operation is
  (`askedPackageOperation`, `surfaceOn` and `runPackageOperation` in
  `src/engine/app-runtime.ts` serve both). `authorize.ts` needs every step's
  recipe on.
- `from` fills an input from what an earlier step of the same batch answered
  (`{ step, result }`, text, number or yes/no only), so the id a set-up made
  can feed the posting after it.
- A step its package refuses and a bad `from` undo the whole batch and are
  answered, not thrown: `{ ok: false, step, message, code? }` with the step's
  place (from 0) and the package's own words, since an error's details do not
  cross the worker boundary. `code` is the package's own code for a refusal a
  screen can act on (`conflict`, `invalid`, `not_found`, `unavailable`), as
  for one operation; a bad `from` has none.
- Who may ask, an operation the caller is not offered, the row caps and an
  engine failure are thrown as for one operation, with nothing saved.
- The host turns a list away before it is sent to the worker
  (`packageBatchProblem` in `worker-protocol.ts`): one that is empty or longer
  than the maximum, unread, and a step whose `input` or `from` is not a plain
  object, since sending strips what kind of thing it was.
- At most `MAX_PACKAGE_BATCH` steps.

Tests: `src/engine/package-operation-batch.test.ts` (SQLite and PGlite).
