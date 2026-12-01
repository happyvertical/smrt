// DEVELOPMENT ONLY: the method runner without isolation, on loopback.
//   pnpm dev:method-runner --audience dev --public-keys <id>:<raw key, base64url>
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { developmentRunner } from '../src/runner/development.ts';
import { parsePublicKeys } from '../src/runner/wire.ts';
import { bundleMethodRunner } from './bundle-method-runner.ts';

const { values } = parseArgs({
  options: {
    audience: { type: 'string', default: 'dev' },
    'public-keys': { type: 'string', default: '' },
    port: { type: 'string', default: '8787' },
  },
});
const dir = join(import.meta.dirname, '..', '.svelte-kit', 'method-runner-dev');
await bundleMethodRunner(dir);
const runner = developmentRunner({
  dir: realpathSync(dir),
  audience: values.audience,
  keys: parsePublicKeys(values['public-keys']),
  log: (event, fields) => console.log(event, fields ?? ''),
  onStop: (code) => process.exit(code),
});
process.once('SIGINT', () => void runner.drain());
process.once('SIGTERM', () => void runner.drain());
const { port } = await runner.start(Number(values.port), '127.0.0.1');
console.log(`DEVELOPMENT method runner, no isolation: http://127.0.0.1:${port}`);
