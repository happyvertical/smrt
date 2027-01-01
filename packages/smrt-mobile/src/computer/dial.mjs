/**
 * Opens connections to the one computer a ticket names: the endpoints in the
 * ticket's order (home network, tailnet, relay), each accepted only when it
 * holds the pinned key. Nothing here can reach any other place.
 */
import { Agent } from 'node:http';
import { Duplex } from 'node:stream';
import { dialRelay } from '@happyvertical/smrt-access-relay/client';
import { connectEndpoints } from '@happyvertical/smrt-connection-ticket/node';

/** An address on another network answers nothing, so the next one starts
 * after this long, while the first may still win. */
const HEAD_START_MS = 1_200;
const DIRECT_TIMEOUT_MS = 6_000;
/** The relay itself waits for the computer before it answers. */
const RELAY_TIMEOUT_MS = 15_000;

export const isRelay = (endpoint) => endpoint.startsWith('relay+');

export class ComputerOfflineError extends Error {
  code = 'computer_offline';

  constructor(cause) {
    super('the computer could not be reached', { cause });
  }
}

/** One attempt at one endpoint: a socket on which the pin was checked. */
export async function connectOne({ endpoint, pin, signal, relayCa }) {
  const { socket } = await connectEndpoints({
    endpoints: [endpoint],
    pin,
    ALPNProtocols: ['http/1.1'],
    timeoutMs: isRelay(endpoint) ? RELAY_TIMEOUT_MS : DIRECT_TIMEOUT_MS,
    dialRelay: (relay) => dialRelay(relay, { signal, ca: relayCa }),
  });
  return socket;
}

export function createDialer({
  endpoints,
  pin,
  relayCa,
  connect = connectOne,
  headStartMs = HEAD_START_MS,
}) {
  /** The endpoint that answered last. */
  let route = null;
  let walking = null;
  let closed = false;

  async function attempt(endpoint, signal) {
    const socket = await connect({ endpoint, pin, signal, relayCa });
    if (signal?.aborted || closed) {
      socket.destroy();
      throw new Error('no longer needed');
    }
    socket.on('error', () => {});
    return { socket, endpoint };
  }

  /** Every endpoint in order, each with a head start over the next. */
  async function walk() {
    const stop = new AbortController();
    const failures = [];
    try {
      return await new Promise((resolve, reject) => {
        let next = 0;
        let open = 0;
        let timer;
        const start = () => {
          clearTimeout(timer);
          if (stop.signal.aborted || next >= endpoints.length) return;
          const endpoint = endpoints[next++];
          open += 1;
          timer = setTimeout(start, headStartMs);
          attempt(endpoint, stop.signal).then(
            (won) => {
              clearTimeout(timer);
              // Two can finish in one turn: the first one is used.
              if (stop.signal.aborted) won.socket.destroy();
              stop.abort();
              resolve(won);
            },
            (error) => {
              failures.push(error);
              open -= 1;
              if (next < endpoints.length) start();
              else if (open === 0) {
                clearTimeout(timer);
                reject(new ComputerOfflineError(failures));
              }
            },
          );
        };
        start();
      });
    } finally {
      stop.abort();
    }
  }

  async function dial() {
    if (closed) throw new ComputerOfflineError();
    if (route !== null) {
      const known = route;
      try {
        return await attempt(known);
      } catch {
        if (route === known) route = null;
      }
    }
    if (walking) {
      // Someone is looking already: use what they find.
      await walking;
      return dial();
    }
    const mine = walk();
    walking = mine.then(({ endpoint }) => {
      route = endpoint;
    });
    walking.catch(() => {});
    try {
      return await mine;
    } finally {
      walking = null;
    }
  }

  return {
    dial,
    route: () => route,
    /** Look again from the first endpoint, such as after a network change. */
    reset() {
      route = null;
    },
    close() {
      closed = true;
    },
  };
}

/**
 * A pinned connection as Node's HTTP client accepts it. Given the TLS socket
 * itself, recent versions of Node throw it away when unread bytes are waiting,
 * and the session tickets that follow every TLS 1.3 handshake are such bytes:
 * about half of all new connections would be lost.
 */
class Connection extends Duplex {
  #socket;

  constructor(socket) {
    super({ allowHalfOpen: false });
    this.#socket = socket;
    socket.on('data', (chunk) => {
      if (!this.push(chunk)) socket.pause();
    });
    socket.once('end', () => this.push(null));
    socket.on('error', (error) => this.destroy(error));
    socket.once('close', () => this.destroy());
  }

  _read() {
    this.#socket.resume();
  }

  _write(chunk, _encoding, done) {
    this.#socket.write(chunk, done);
  }

  _final(done) {
    this.#socket.end(done);
  }

  _destroy(error, done) {
    this.#socket.destroy();
    done(error);
  }

  // What the agent calls on a connection it keeps.
  setKeepAlive() {
    return this;
  }

  setTimeout() {
    return this;
  }

  ref() {
    return this;
  }

  unref() {
    return this;
  }
}

/** An HTTP agent whose every connection comes from the dialer. */
export class ComputerAgent extends Agent {
  #dialer;
  #endpoints = new Map();

  constructor(dialer) {
    super({ keepAlive: true, maxSockets: 12, maxFreeSockets: 6 });
    this.#dialer = dialer;
  }

  createConnection(_options, done) {
    this.#dialer
      .dial()
      .then(({ socket, endpoint }) => {
        const connection = new Connection(socket);
        // Ends with the request, or here when nothing uses it.
        connection.on('error', () => {});
        this.#endpoints.set(connection, endpoint);
        connection.once('close', () => this.#endpoints.delete(connection));
        done(null, connection);
      })
      .catch((error) => done(error));
    // The socket comes through `done`.
    return undefined;
  }

  endpointOf(socket) {
    return this.#endpoints.get(socket);
  }

  dropIdle() {
    for (const socket of Object.values(this.freeSockets).flat()) socket.destroy();
  }

  /** End connections, also those in use, at endpoints `dead` picks. */
  drop(dead = () => true) {
    for (const [connection, endpoint] of this.#endpoints)
      if (dead(endpoint)) connection.destroy();
  }
}
