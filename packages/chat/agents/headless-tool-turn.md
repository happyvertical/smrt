# Headless Node tool turns

Import `runHeadlessToolTurn`, `HeadlessTool`, and the options and result types
from `@happyvertical/smrt-chat/headless` in a trusted Node worker. Supply
a configured SMRT inference client implementing `chat`, an explicit
authenticated user and tenant binding, initial messages, and the host's tool
definitions.

```ts
import {
  type HeadlessTool,
  runHeadlessToolTurn,
} from '@happyvertical/smrt-chat/headless';

const readStatus: HeadlessTool = {
  slug: 'worker.status',
  aiTool: {
    type: 'function',
    function: { name: 'worker_status', description: 'Read project status.' },
  },
  operation: { collection: 'projects', action: 'get' },
  async execute({ run, args, db }) {
    return readScopedProjectStatus({ run, args, db });
  },
};

const result = await runHeadlessToolTurn({
  ai,
  db,
  principal,
  messages: [{ role: 'user', content: 'Summarize the project status.' }],
  tools: [readStatus],
  maxSteps: 3,
  maxTokens: 1_000,
  signal,
});
```

Here `ai`, `db`, `principal`, `signal`, and `readScopedProjectStatus` are
provided by the host. Resolve the principal and choose tools server-side. Each
handler must enforce any narrower resource ownership, argument, or effect
policy and use the supplied principal and database for scoped data operations.
The turn offers only tools whose exact slug appears in `principal.allowedTools`.
Missing or empty grants disable every tool. Each dispatch rechecks that grant
and the live permission for the host-declared collection and action before
entering the handler. The tool name sent by the model cannot change either
permission. The runtime builds no manifest tool catalog or browser tool
continuation. It leaves room, thread, and message persistence to the host.

`maxSteps` defaults to eight tool rounds. The existing loop also honors
`maxTotalTokens` and `deadline` as thresholds before another tool round, then
withdraws tools for a final completion. `maxTokens` limits each completion
when supported by the provider. `requestTimeoutMs` is forwarded to model
calls. Cancellation prevents later calls and is forwarded to the model. A
handler that already started may finish, so tools with effects still need
their own idempotency and cancellation policy.

The result contains final text, the typed stop reason, completed tool round
count, known token usage, and the cap reason when applicable. Transport
failures other than timeouts still reject. Treat model text as untrusted.
