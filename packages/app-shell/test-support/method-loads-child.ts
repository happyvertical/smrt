// Child process for method-loads.test.ts: a host with the given method
// executor adds (or fails to add) a method, serves records and exits. Prints
// how many times the `Function` constructor was handed the method's text.
//   argv: <refused|in-process> <dataDir>
import {
  AppHost,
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

const host = await AppHost.open(dataDir, {
  store: new MemoryVersionStore(),
  methods: mode === 'refused' ? refusedMethodExecutor : inProcessMethodExecutor,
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
await host.create(owner(), 'Note', { t: 'ok' });
await host.list(owner(), 'Note');
await host.close();
process.stdout.write(`RESULT ${JSON.stringify({ hits, outcome })}\n`);
process.exit(0);
