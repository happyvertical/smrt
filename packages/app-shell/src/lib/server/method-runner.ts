// Where a cloud tenant's method code runs (decision on #5597): never in the
// engine process that holds the database credentials. This build has no
// remote method executor yet, so every cloud method run is refused
// (`method_runner_not_configured`); the server still starts and serves
// records, reports and formulas. There is no value that selects the
// in-process sandbox on cloud.
//
// `SMRT_APP_SHELL_METHOD_RUNNER_URL` is reserved for the remote executor. Set
// to a value this build cannot honour, the server does not start, the same as
// an entitlement gate that cannot be built: a half-configured runner must
// never quietly become "no runner".
import type { MethodExecutor } from '../../engine/index.ts';
import { refusedMethodExecutor } from '../../engine/index.ts';
import { shellProfile } from './host.ts';

export const METHOD_RUNNER_URL_ENV = 'SMRT_APP_SHELL_METHOD_RUNNER_URL';

let warned = false;

/** The executor of cloud tenants' method code: none, in this build. */
export function cloudMethodExecutor(): MethodExecutor {
  return refusedMethodExecutor;
}

/**
 * Cloud only, at startup: refuse to start on a runner setting this build
 * cannot honour, else log once that methods are refused. Local: does nothing.
 */
export async function installMethodRunner(
  env: NodeJS.ProcessEnv = process.env,
  log: (line: string) => void = (l) => process.stderr.write(`${l}\n`),
): Promise<void> {
  if ((await shellProfile()) !== 'cloud') return;
  if (env[METHOD_RUNNER_URL_ENV]?.trim())
    throw new Error(
      `${METHOD_RUNNER_URL_ENV} is set, but this build has no remote method executor; method code never runs in the server process, so the server will not start with it set. Unset it, or deploy a build that has one.`,
    );
  if (warned) return;
  warned = true;
  log(
    JSON.stringify({
      level: 'warn',
      event: 'method_runner_not_configured',
      message:
        'no method runner is configured: method code is refused for every tenant (records, reports and formulas are unaffected)',
    }),
  );
}

/** Tests: log the warning again. */
export function resetMethodRunnerWarning(): void {
  warned = false;
}
