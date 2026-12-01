// Production configuration: environment scalars only, checked before anything
// starts. Values are never echoed.
import type { KeyObject } from 'node:crypto';
import { SUPERVISOR_FLAGS } from './limits.ts';
import { assertAudience, parsePublicKeys } from './wire.ts';

const PREFIX = 'SMRT_METHOD_RUNNER_';
const NAMES = new Set([
  'AUDIENCE',
  'PUBLIC_KEYS',
  'REQUIRE_GVISOR',
  'HOST',
  'PORT',
  'READY_DELAY_MS',
]);

/** Set by the official Node image and by service managers; they change nothing. */
const HARMLESS_NODE_VARIABLES = new Set(['NODE_VERSION', 'NODE_ENV']);

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export interface RunnerConfig {
  audience: string;
  keys: Map<string, KeyObject>;
  requireGvisor: boolean;
  host: string;
  port: number;
  readyDelayMs: number;
}

export function readConfig(env: NodeJS.ProcessEnv): RunnerConfig {
  for (const name of Object.keys(env))
    if (name.startsWith(PREFIX) && !NAMES.has(name.slice(PREFIX.length)))
      throw new ConfigError(`unknown setting ${name}`);
  const get = (name: string) => env[PREFIX + name];
  const integer = (name: string, fallback: number, max: number) => {
    const text = get(name);
    if (text === undefined) return fallback;
    const n = /^[0-9]{1,6}$/.test(text) ? Number(text) : Number.NaN;
    if (!(n <= max)) throw new ConfigError(`${PREFIX}${name} is not valid`);
    return n;
  };
  const checked = <T>(name: string, read: (text: string) => T): T => {
    try {
      return read(get(name) ?? '');
    } catch {
      throw new ConfigError(`${PREFIX}${name} is missing or not valid`);
    }
  };
  const gvisor = get('REQUIRE_GVISOR');
  // No default: whoever runs this says which kernel it must be.
  if (gvisor !== '0' && gvisor !== '1')
    throw new ConfigError(`${PREFIX}REQUIRE_GVISOR must be 0 or 1`);
  const host = get('HOST') ?? '0.0.0.0';
  if (!/^[0-9A-Fa-f.:]{1,45}$/.test(host))
    throw new ConfigError(`${PREFIX}HOST is not an address`);
  return {
    audience: checked('AUDIENCE', assertAudience),
    keys: checked('PUBLIC_KEYS', parsePublicKeys),
    requireGvisor: gvisor === '1',
    host,
    port: integer('PORT', 8080, 65_535),
    readyDelayMs: integer('READY_DELAY_MS', 15_000, 300_000),
  };
}

/** What the process itself must be started with. Throws naming the first fault. */
export function assertProcess(p: {
  platform: string;
  uid: number | undefined;
  execArgv: readonly string[];
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
}): void {
  if (p.platform !== 'linux')
    throw new ConfigError('the method runner runs on Linux only');
  if (p.uid !== 0)
    throw new ConfigError(
      'the method runner must start as uid 0: each child gets a uid of its own',
    );
  for (const name of Object.keys(p.env))
    if (
      (name.startsWith('NODE_') && !HARMLESS_NODE_VARIABLES.has(name)) ||
      name.startsWith('LD_')
    )
      throw new ConfigError(`${name} must not be set`);
  const flags = [...p.execArgv].sort().join('\n');
  if (flags !== [...SUPERVISOR_FLAGS].sort().join('\n'))
    throw new ConfigError(
      'the method runner was not started with its own Node flags; start it with smrt-method-runner',
    );
  if (p.argv.length)
    throw new ConfigError('the method runner takes no arguments');
}
