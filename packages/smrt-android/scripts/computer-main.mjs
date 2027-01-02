/**
 * "Connect to my computer", as the Android app runs it: started by
 * `launch.mjs`, which reports when this server is up. Bundled into one file.
 */
import { createPairingStore } from '../../smrt-mobile/src/computer/pairing.mjs';
import { createComputerProxy } from '../../smrt-mobile/src/computer/proxy.mjs';

function take(name) {
  const value = process.env[name];
  delete process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const { server } = createComputerProxy({
  store: createPairingStore(take('SMRT_COMPUTER_DIRECTORY')),
  launchSecret: take('SMRT_COMPUTER_LAUNCH_SECRET'),
  controlSecret: take('SMRT_COMPUTER_CONTROL_SECRET'),
});
server.listen(Number(process.env.PORT), '127.0.0.1');
