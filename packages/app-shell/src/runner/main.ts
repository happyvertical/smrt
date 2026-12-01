// The production entry (`smrt-method-runner`). Linux, uid 0 with SETUID,
// SETGID and KILL, started with its own Node flags, or it does not start.
// There is no switch here, in the environment or on the command line, that
// loosens isolation.
import { readFileSync, realpathSync } from 'node:fs';
import { assertProcess, readConfig } from './config.ts';
import { IsolatedLauncher } from './isolated-launcher.ts';
import { readStatus } from './proc.ts';
import { checkSupervisor, looksLikeGvisor, selfTest } from './self-test.ts';
import { type RunnerLog, Supervisor } from './supervisor.ts';

// Filled in by the bundler.
declare const __RUNNER_VERSION__: string;
declare const __RUNNER_BUILD__: string;

const log: RunnerLog = (event, fields = {}) => {
  let line = `smrt-method-runner event=${event}`;
  for (const [k, v] of Object.entries(fields))
    line += ` ${k}=${String(v).replace(/[^\x21-\x7e]/g, '_')}`;
  process.stdout.write(`${line}\n`);
};

process.on('uncaughtException', (e) => {
  log('uncaught', {
    name: e.name,
    code: String((e as { code?: string }).code),
  });
  process.exit(1);
});

try {
  assertProcess({
    platform: process.platform,
    uid: process.getuid?.(),
    execArgv: process.execArgv,
    argv: process.argv.slice(2),
    env: process.env,
  });
  const config = readConfig(process.env);
  // Wrong privileges end the process here; the rest of the self-test needs
  // children, and leaves the runner up and unready when it fails.
  checkSupervisor(
    readStatus('self'),
    looksLikeGvisor(readFileSync('/proc/version', 'latin1')),
  );
  const launcher = new IsolatedLauncher({
    dir: realpathSync(import.meta.dirname),
    node: realpathSync(process.execPath),
  });
  const supervisor = new Supervisor({
    audience: config.audience,
    keys: config.keys,
    launcher,
    selfTest: () =>
      selfTest({ launcher, requireGvisor: config.requireGvisor, log }),
    onStop: (code) => process.exit(code),
    log,
    version: __RUNNER_VERSION__,
    build: __RUNNER_BUILD__,
    readyDelayMs: config.readyDelayMs,
  });
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.on(signal, () => void supervisor.drain(0, 'signal'));
  const address = await supervisor.start(config.port, config.host);
  log('listening', { port: address.port });
} catch (e) {
  log('refused_to_start', { reason: (e as Error).message });
  process.exit(1);
}
