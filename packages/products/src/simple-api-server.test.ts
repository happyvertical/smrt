import { afterEach, describe, expect, it, vi } from 'vitest';

type Middleware = (req: object, res: object, next: () => void) => void;

const use = vi.hoisted(() => vi.fn());

vi.mock('cors', () => ({ default: () => () => undefined }));
vi.mock('express', () => {
  const app = {
    use,
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    listen: vi.fn(() => ({ close: vi.fn() })),
  };
  return { default: Object.assign(() => app, { json: () => () => undefined }) };
});

describe('demo API server request log', () => {
  const listeners = process.listeners('SIGINT');
  afterEach(() => {
    for (const listener of process.listeners('SIGINT'))
      if (!listeners.includes(listener))
        process.removeListener('SIGINT', listener);
    vi.restoreAllMocks();
  });

  it('logs the request path as data, not as a format string', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await import('./simple-api-server');
    const [, middleware] = use.mock.calls.find(
      ([path]) => path === '/api/v1',
    ) as [string, Middleware];

    const body = { name: 'x' };
    const next = vi.fn();
    log.mockClear();
    middleware({ method: 'POST', path: '/%s%o', body }, {}, next);

    expect(log).toHaveBeenCalledExactlyOnceWith('%s %s', 'POST', '/%s%o', body);
    expect(next).toHaveBeenCalledOnce();
  });
});
