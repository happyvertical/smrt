import { join, resolve } from 'node:path';
import { bundleComputer } from '../../smrt-mobile/src/computer/bundle.mjs';

const [output, ...extra] = process.argv.slice(2);
if (!output || extra.length)
  throw new Error('Usage: node bundle-computer.mjs <output-directory>');
await bundleComputer(join(import.meta.dirname, 'computer-main.mjs'), resolve(output));
