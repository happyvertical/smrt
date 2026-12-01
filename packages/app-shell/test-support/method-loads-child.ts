// Child process for method-loads.test.ts: a host with the given method
// executor adds (or fails to add) a method, serves records and exits. Prints
// how many times the `Function` constructor was handed the method's text.
//   argv: <refused|in-process|remote> <dataDir>
// `remote` is the real remote executor against a fake runner in this process
// (no sandbox there either: the runner is a script).
import {
  AUDIENCE,
  FakeRunner,
  okReply,
  signingKey,
} from './runner/fake-runner.ts';
import {
  AppHost,
  type MethodExecutor,
  RemoteMethodExecutor,
  type Command,
  inProcessMethodExecutor,
  MemoryVersionStore,
  refusedMethodExecutor,
} from '../src/engine/index.ts';
import { enginePrincipal, appPermissionSlugs, OWNER_SLUG } from '../src/engine/index.ts';

const [mode, dataDir] = process.argv.slice(2);
let hits = 0;
const RealFunction = globalThis.Function;
globalThis.Function = new Proxy(RealFunction, {
  construct(target, args, nt) {
    if (String(args[args.length - 1] ?? '').includes('USER_CODE_MARKER'))
      hits++;
    return Reflect.construct(target, args, nt);
  },
}) as FunctionConstructor;

let methods: MethodExecutor =
  mode === 'refused' ? refusedMethodExecutor : inProcessMethodExecutor;
let fake: FakeRunner | undefined;
if (mode === 'remote') {
  const key = signingKey('k');
  fake = new FakeRunner(new Map([['k', key.publicKey]]));
  fake.script = (s) =>
    s.path === '/v1/check'
      ? { reply: JSON.stringify({ ok: true, problems: [null] }) }
      : { reply: okReply('from the runner') };
  methods = new RemoteMethodExecutor({
    url: await fake.start(),
    audience: AUDIENCE,
    keys: new Map([['k', key.privateKey]]),
  });
}
const host = await AppHost.open(dataDir, {
  store: new MemoryVersionStore(),
  methods,
});
const owner = () =>
  enginePrincipal({
    kind: 'user',
    tenantId: host.tenantId,
    userId: 'owner',
    permissions: [OWNER_SLUG, ...appPermissionSlugs(host.def)],
  });
const run = (cmd: Command) =>
  host.execute(owner(), cmd, { author: 't', approved: true });
await run({
  type: 'defineModel',
  name: 'Note',
  fields: { t: { type: 'text' } },
});
let outcome = 'added';
try {
  await run({
    type: 'addMethod',
    model: 'Note',
    name: 'go',
    method: { description: 'x', code: "return 'USER_CODE_MARKER';" },
  } as Command);
} catch (e) {
  outcome = `refused:${(e as Error).message.slice(0, 40)}`;
}
if (mode === 'remote') {
  const ran = await host.runMethod(owner(), 'Note', 'go');
  outcome = `${outcome}:${String(ran.result)}`;
}
await host.create(owner(), 'Note', { t: 'ok' });
await host.list(owner(), 'Note');
await host.close();
await fake?.stop();
process.stdout.write(`RESULT ${JSON.stringify({ hits, outcome })}\n`);
process.exit(0);
