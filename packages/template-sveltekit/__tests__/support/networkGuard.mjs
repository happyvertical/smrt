// Preloaded into the extraction child through NODE_OPTIONS (--import). It
// records any outbound connection to a non-loopback address instead of
// letting it proceed, and a marker proves the guard ran in that process.

import dns from 'node:dns';
import { appendFileSync } from 'node:fs';
import net from 'node:net';

const log = process.env.TRICIA_NET_GUARD_LOG;
const loopback = (host) =>
  host === undefined ||
  host === 'localhost' ||
  host === '::1' ||
  /^127\./.test(host) ||
  host === '::ffff:127.0.0.1';
const note = (line) => log && appendFileSync(log, `${line}\n`);

note('loaded');
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guarded(...args) {
  const first = args[0];
  const options = Array.isArray(first) ? first[0] : first;
  if (options && typeof options === 'object' && !options.path) {
    if (!loopback(options.host)) {
      note(`blocked ${options.host}`);
      throw new Error('network access is blocked in this test');
    }
  }
  return connect.apply(this, args);
};
const lookup = dns.lookup;
dns.lookup = function guarded(host, ...rest) {
  if (!loopback(host)) {
    note(`blocked-dns ${host}`);
    throw new Error('network access is blocked in this test');
  }
  return lookup.call(this, host, ...rest);
};
