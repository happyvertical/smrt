import { afterEach, expect, it, vi } from 'vitest';
import { addTemplate } from './add-template.ts';

afterEach(() => vi.unstubAllGlobals());
const waiting = (count: number, id = 'c1') => ({
  count,
  cards: Array.from({ length: count }, (_, i) => ({
    id: i === 0 ? id : `x${i}`,
    status: 'active',
    revision: 1,
  })),
  digest: 'd',
  generation: 1,
  checkState: 'ready',
  canApply: true,
  blockers: [],
});

it('refuses to add a template while other changes wait, so Apply never approves them', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const apply = vi.fn();
  const changesApi = { get: async () => ({ data: waiting(2) }), apply };
  await expect(addTemplate('contacts', changesApi as never)).rejects.toThrow(
    /Other changes are waiting/,
  );
  expect(fetch).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
});

it('adds the template and applies exactly the checked batch when nothing else waits', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ result: { cardId: 'c1' } }), {
          status: 200,
        }),
    ),
  );
  const states = [waiting(0), waiting(1)];
  const apply = vi.fn(async () => ({}));
  const changesApi = {
    get: async () => ({ data: states.length > 1 ? states.shift() : states[0] }),
    apply,
  };
  await addTemplate('contacts', changesApi as never, async () => {});
  expect(apply).toHaveBeenCalledWith('d', { generation: 1 });
});

it('does not apply when another change lands while the template is checked', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ result: { cardId: 'c1' } }), {
          status: 200,
        }),
    ),
  );
  const states = [waiting(0), waiting(2)];
  const apply = vi.fn();
  const changesApi = {
    get: async () => ({ data: states.length > 1 ? states.shift() : states[0] }),
    apply,
  };
  await expect(
    addTemplate('contacts', changesApi as never, async () => {}),
  ).rejects.toThrow(/Other changes are waiting/);
  expect(apply).not.toHaveBeenCalled();
});

it('does not apply when the single waiting change is not the card this call added', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ result: { cardId: 'c1' } }), {
          status: 200,
        }),
    ),
  );
  const states = [waiting(0), waiting(1, 'other')];
  const apply = vi.fn();
  const changesApi = {
    get: async () => ({ data: states.length > 1 ? states.shift() : states[0] }),
    apply,
  };
  await expect(
    addTemplate('contacts', changesApi as never, async () => {}),
  ).rejects.toThrow(/Other changes are waiting/);
  expect(apply).not.toHaveBeenCalled();
});

it('does not apply when the added card was revised after the POST', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ result: { cardId: 'c1' } }), {
          status: 200,
        }),
    ),
  );
  const revised = waiting(1);
  revised.cards[0].revision = 2;
  const states = [waiting(0), revised];
  const apply = vi.fn();
  const changesApi = {
    get: async () => ({ data: states.length > 1 ? states.shift() : states[0] }),
    apply,
  };
  await expect(
    addTemplate('contacts', changesApi as never, async () => {}),
  ).rejects.toThrow(/Other changes are waiting/);
  expect(apply).not.toHaveBeenCalled();
});
