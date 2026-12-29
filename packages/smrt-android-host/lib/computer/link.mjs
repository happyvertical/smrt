/**
 * The link to the paired computer: which endpoint works now, whether the
 * computer answers, and whether it still knows this phone.
 *
 * Only one thing ends the pairing: the computer's own statement, over a
 * connection on which its key was checked, that this phone is not paired. A
 * network failure, another machine at its address, a relay's refusal or an
 * error of a page never does.
 */
import { ComputerAgent, createDialer, isRelay } from './dial.mjs';
import { exchange } from './exchange.mjs';

const HEARTBEAT_MS = 20_000;
const CHECK_TIMEOUT_MS = 10_000;
/** A walk over all endpoints, the relay's own wait included. */
const FIRST_CHECK_TIMEOUT_MS = 40_000;
const RETRY_MS = [1_000, 2_000, 4_000, 8_000, 15_000];
/** Any request does; this one exists on every computer with phone access. */
const CHECK_PATH = '/api/mobile/session';

/** What `smrt-desktop`'s gate, and nothing else, puts on its refusal. */
export const isNotPaired = (response) =>
  response.statusCode === 401 &&
  response.headers['x-smrt-phone-pairing'] === 'none';

/**
 * @param onState called with `connecting`, `connected`, `offline` or `removed`.
 */
export function createLink({ pairing, onState, dialerOptions, timing = {} }) {
  const { heartbeatMs = HEARTBEAT_MS, retryMs = RETRY_MS } = timing;
  const { endpoints, pin, credential } = pairing;
  const dialer = createDialer({ ...dialerOptions, endpoints, pin });
  const agent = new ComputerAgent(dialer);
  let state = 'connecting';
  let failures = 0;
  let timer;
  let active = true;
  let closed = false;
  let checking = null;
  let again = false;

  function enter(next) {
    if (closed || state === next) return;
    state = next;
    onState(next);
  }

  function close() {
    closed = true;
    clearTimeout(timer);
    dialer.close();
    agent.drop();
    agent.destroy();
  }

  function schedule() {
    clearTimeout(timer);
    if (closed || !active) return;
    const wait =
      state === 'connected'
        ? heartbeatMs
        : retryMs[Math.min(failures, retryMs.length) - 1] ?? retryMs[0];
    timer = setTimeout(() => void check(), wait);
    timer.unref?.();
  }

  /** The computer answered. True when it says this phone is not paired. */
  function heard(response) {
    if (closed) return true;
    if (isNotPaired(response)) {
      enter('removed');
      close();
      return true;
    }
    failures = 0;
    enter('connected');
    return false;
  }

  function unreachable() {
    if (closed) return;
    failures += 1;
    // What is still open is dead too: end it, so that pages notice.
    agent.drop();
    enter('offline');
  }

  async function send({ method, path, headers, body, signal }) {
    const response = await exchange({
      agent,
      method,
      path,
      headers: { ...headers, authorization: `Bearer ${credential}` },
      body,
      signal,
    });
    return response;
  }

  async function checkOnce() {
    const before = dialer.route();
    const signal = AbortSignal.timeout(
      before === null ? FIRST_CHECK_TIMEOUT_MS : CHECK_TIMEOUT_MS,
    );
    try {
      const response = await send({ path: CHECK_PATH, signal });
      const { socket } = response;
      response.resume();
      if (heard(response)) return;
      // Fell back to a later way in: the earlier one is gone, and so are the
      // connections made through it.
      const now = endpoints.indexOf(agent.endpointOf(socket));
      agent.drop((endpoint) => endpoints.indexOf(endpoint) < now);
    } catch {
      if (closed) return;
      if (before !== null) {
        // The way that worked does not any more. Look at all of them.
        dialer.reset();
        agent.drop();
        return checkOnce();
      }
      unreachable();
    }
  }

  function check() {
    clearTimeout(timer);
    if (closed) return Promise.resolve();
    if (checking) {
      again = true;
      return checking;
    }
    checking = checkOnce().finally(() => {
      checking = null;
      if (again && !closed) {
        again = false;
        void check();
      } else schedule();
    });
    return checking;
  }

  /** The phone's network changed, or the owner asked to try again. */
  function networkChanged() {
    if (closed) return Promise.resolve();
    failures = 0;
    dialer.reset();
    agent.dropIdle();
    return check();
  }

  return {
    state: () => state,
    /** `direct` or `relay`, or null before anything answered. */
    way() {
      const route = dialer.route();
      return route === null ? null : isRelay(route) ? 'relay' : 'direct';
    },
    check,
    /** One request of a page. Rejects when the computer cannot be reached. */
    async fetch(options) {
      try {
        const response = await send(options);
        heard(response);
        return response;
      } catch (error) {
        // A page that went away, or a broken upload, says nothing about the
        // computer. Anything else is worth a look.
        if (!options.signal?.aborted) {
          if (error?.code === 'computer_offline') {
            unreachable();
            schedule();
          } else void check();
        }
        throw error;
      }
    },
    networkChanged,
    /** While the app is not on screen, nothing is asked for its own sake. */
    setActive(next) {
      if (active === next) return;
      active = next;
      // Away for a while, the connections that were open may be dead.
      if (active) void networkChanged();
      else clearTimeout(timer);
    },
    close,
  };
}
