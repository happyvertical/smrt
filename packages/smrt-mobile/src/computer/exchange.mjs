import { request } from 'node:http';

/** Connections that may end before anything was sent on them. */
const FRESH_ATTEMPTS = 3;

/**
 * Send one request to the computer. Resolves with the response once its
 * headers are here; the body is the caller's to read.
 *
 * A connection can turn out to be unusable. Nothing has been sent on it until
 * the `socket` event, and the body is not touched before that, so any request
 * may be tried again up to there. After it, only one that changes nothing.
 */
export async function exchange({
  agent,
  method = 'GET',
  path,
  headers = {},
  body,
  signal,
}) {
  const harmless = (method === 'GET' || method === 'HEAD') && !body;
  let repeated = false;
  for (let attempt = 1; ; attempt++) {
    let sent = false;
    let reused = false;
    try {
      return await new Promise((resolve, reject) => {
        const outgoing = request({
          agent,
          method,
          path,
          headers,
          // Never looked up: the agent knows one computer only.
          host: 'computer.invalid',
          signal,
        });
        outgoing.on('error', reject);
        outgoing.once('response', resolve);
        outgoing.once('socket', () => {
          sent = true;
          reused = outgoing.reusedSocket;
          if (!body) outgoing.end();
          else if (typeof body === 'string') outgoing.end(body);
          else {
            body.once('error', () => outgoing.destroy());
            body.once('close', () => {
              if (!body.readableEnded) outgoing.destroy();
            });
            body.pipe(outgoing);
          }
        });
      });
    } catch (error) {
      if (signal?.aborted || error?.code === 'computer_offline') throw error;
      if (!sent && attempt < FRESH_ATTEMPTS) continue;
      if (sent && reused && harmless && !repeated) {
        repeated = true;
        continue;
      }
      throw error;
    }
  }
}
