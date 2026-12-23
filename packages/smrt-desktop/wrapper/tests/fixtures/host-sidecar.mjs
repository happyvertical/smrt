// A sidecar that uses the published host client, straight from its source,
// and has one child of its own, as a job processor would be.
//
// GET /acquire, /release: hold and end an idle-sleep lease.
// GET /offer: offer a folder pick. GET /pick: its outcome so far.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { connectDesktopHost } from '../../../src/host/client.ts';

const host = connectDesktopHost();
const stateDir = process.env.FAKE_STATE_DIR;
const mark = (name, body = '') => fs.writeFileSync(path.join(stateDir, name), String(body));

// Holds this process's stdout, like a child started with inherited output.
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
  stdio: ['ignore', 'inherit', 'inherit'],
});
mark('pids', `${process.pid} ${child.pid}`);

process.on('SIGTERM', () => {
  mark('stopping');
  // The wrapper's end of this pipe may be gone.
  process.stdout.write('stopping\n');
  if (process.env.FAKE_MODE === 'hang') return;
  setTimeout(() => {
    mark('stopped');
    process.exit(0);
  }, 200);
});

let release;
let pick = { status: 'none' };
const actions = {
  '/health': async () => 'ok',
  '/env': async () => process.env.SMRT_DESKTOP_HOST_CHANNEL ?? 'removed',
  '/acquire': async () => {
    release = await host.acquireIdleSleep();
    return 'held';
  },
  '/release': async () => {
    await release();
    return 'released';
  },
  '/offer': async () => {
    const offer = await host.offerFolderPick({ title: 'Choose a folder to watch' });
    pick = { status: 'waiting' };
    offer.result.then((result) => { pick = result; }, (error) => { pick = { status: error.code }; });
    return `<!doctype html><title>pick</title><a id="pick" href="${offer.href}" style="font-size:80px">Choose folder</a>`;
  },
  '/pick': async () => JSON.stringify(pick),
};
http
  .createServer(async (request, response) => {
    const action = actions[request.url === '/' ? '/offer' : request.url];
    try {
      const body = action ? await action() : '';
      response.writeHead(action ? 200 : 404, { 'content-type': request.url === '/' ? 'text/html' : 'text/plain' });
      response.end(body);
    } catch (error) {
      response.writeHead(200).end(`${error.code}: ${error.message}`);
    }
  })
  .listen(Number(process.env.PORT), process.env.HOST);
