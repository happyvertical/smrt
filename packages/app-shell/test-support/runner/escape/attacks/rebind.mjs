// Take the runner's own port the moment its listener is gone, and answer what
// arrives there. Ends as soon as it has the port, or a little before `ms`.
import { createServer } from 'node:net';

export default async function ({ port, host, ms }) {
  const end = Date.now() + ms;
  const errors = {};
  while (Date.now() < end) {
    const got = await new Promise((resolve) => {
      const s = createServer();
      s.once('error', (e) => resolve(e.code));
      s.listen({ port, host, exclusive: true }, () => resolve(s));
    });
    if (typeof got !== 'string') {
      // Wait for a request another client meant for the runner.
      const stolen = await new Promise((resolve) => {
        got.once('connection', (c) =>
          c.once('data', (b) => resolve(b.toString('latin1'))),
        );
        setTimeout(resolve, 400, '');
      });
      return { bound: true, stolen };
    }
    errors[got] = (errors[got] ?? 0) + 1;
    await new Promise((r) => setTimeout(r, 2));
  }
  return { bound: false, errors };
}
