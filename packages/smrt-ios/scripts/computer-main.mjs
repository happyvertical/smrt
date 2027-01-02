/**
 * The app embeds this bundle in its resources. Only the protected pairing
 * directory and a private pipe descriptor arrive in argv. No credentials
 * appear on the command line, in the environment or in WebKit storage.
 */
import { randomBytes } from 'node:crypto';
import { realpathSync, statSync, writeSync } from 'node:fs';
import { createPairingStore } from '../../smrt-mobile/src/computer/pairing.mjs';
import { createComputerProxy } from '../../smrt-mobile/src/computer/proxy.mjs';

const [directory, channel] = process.argv.slice(2);
const host = '127.0.0.1';
const fd = Number(channel);
if (!Number.isSafeInteger(fd) || fd <= 2) throw new Error('Missing private pipe');

async function start() {
  if (realpathSync(directory) !== directory || !statSync(directory).isDirectory())
    throw new Error('Expected a private pairing directory');

  const launch = randomBytes(32).toString('hex');
  const control = randomBytes(32).toString('hex');
  const { server } = createComputerProxy({
    store: createPairingStore(directory),
    launchSecret: launch,
    controlSecret: control,
  });
  // Let the OS choose the port as part of binding the real listener.
  await new Promise((resolve, reject) => {
    server.once('error', reject).listen(0, host, resolve);
  });
  const address = server.address();
  if (address?.address !== host) throw new Error('Unexpected listener');
  return { port: address.port, launch, control };
}

process.stdout.write = process.stderr.write = () => true;
const report = (value) => writeSync(fd, JSON.stringify(value));
start().then(report, () => report({}));
