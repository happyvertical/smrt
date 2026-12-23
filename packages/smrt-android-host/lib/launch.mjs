/**
 * Runs inside the Android app, before the server.
 *
 * The host cannot tell from outside who answers on a loopback port: any app on
 * the phone can listen on one, and the page it opens carries the launch
 * secret. So this process reports for itself, through a file only this app can
 * write, once its own server listens on the assigned port and answers its
 * health check. If another app holds the port, listening fails, the process
 * exits and nothing is ever reported.
 */
import { renameSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { enableCompileCache, flushCompileCache } from 'node:module';
import { Server } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function take(name) {
  const value = process.env[name];
  delete process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const readyFile = take('SMRT_ANDROID_READY_FILE');
const entry = take('SMRT_ANDROID_ENTRY');
const healthRoute = take('SMRT_ANDROID_HEALTH_ROUTE');
const limit = Number(take('SMRT_ANDROID_START_LIMIT_MS'));
const port = Number(process.env.PORT);
const host = process.env.HOST;

function healthy() {
  return new Promise((done) => {
    const request = get(
      { host, port, path: healthRoute, agent: false, timeout: 10_000 },
      (response) => {
        response.resume();
        done(response.statusCode >= 200 && response.statusCode < 300);
      },
    );
    request.on('timeout', () => request.destroy());
    request.on('error', () => done(false));
  });
}

async function report() {
  while (!(await healthy())) await new Promise((done) => setTimeout(done, 100));
  writeFileSync(`${readyFile}.partial`, String(port), { mode: 0o600 });
  renameSync(`${readyFile}.partial`, readyFile);
  clearTimeout(deadline);
  // Node writes the cache on exit, but Android ends the process without one.
  flushCompileCache();
}

// Beside this version's files, so an update starts a new one and the old one
// goes with its version.
enableCompileCache(take('SMRT_ANDROID_COMPILE_CACHE'));

// A server that never becomes healthy would leave the start screen up forever.
// Ending the process lets the app count a failure and offer a retry.
const deadline = setTimeout(() => {
  console.error(`The server was not ready after ${limit} ms`);
  process.exit(1);
}, limit).unref();

const { listen } = Server.prototype;
Server.prototype.listen = function (...args) {
  this.once('listening', () => {
    const address = this.address();
    if (address?.port !== port || address.address !== host) return;
    Server.prototype.listen = listen;
    void report();
  });
  return listen.apply(this, args);
};

await import(pathToFileURL(resolve(entry)).href);
