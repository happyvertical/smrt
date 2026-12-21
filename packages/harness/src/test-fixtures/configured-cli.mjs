// Offline CLI fixture. Executes as a real subprocess with direct provider args.
import { writeFile } from 'node:fs/promises';

const args = process.argv.slice(2);
const mode = args[0] === 'exec' ? 'codex' : 'claude';
const model = args[args.indexOf('--model') + 1];
const prompt = mode === 'codex'
  ? Buffer.concat(await Array.fromAsync(process.stdin)).toString('utf8')
  : args[args.indexOf('--') + 1];
if (model === 'unavailable') process.exit(1);
await writeFile('result.json', JSON.stringify({ mode, model, prompt, args }));
process.stdout.write('fixture completed\n');
