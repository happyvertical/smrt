import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { page } from '../../test/app-state.ts';
import Page from './+page.svelte';
import WelcomeHarness from './WelcomeHarness.svelte';

const navigation = vi.hoisted(() => ({
  goto: vi.fn(async () => {}),
  invalidateAll: vi.fn(async () => {}),
}));
vi.mock('$app/navigation', () => navigation);
let component: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it('keeps Fresh selected and completes onboarding before opening a spreadsheet import', async () => {
  page.url = new URL('http://localhost/welcome?step=3');
  const send = vi.fn(
    async () => new Response(JSON.stringify({ onboarding: 'fresh' })),
  );
  vi.stubGlobal('fetch', send);
  component = mount(Page, { target: document.body });
  await tick();
  expect(
    document.querySelector<HTMLInputElement>('input[value="fresh"]')?.checked,
  ).toBe(true);
  expect(document.body.textContent).toContain('From a spreadsheet');
  document
    .querySelector<HTMLInputElement>('input[value="spreadsheet"]')
    ?.click();
  await tick();
  document
    .querySelector('form')
    ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
  expect(send).toHaveBeenCalledWith(
    '/api/shell/onboarding/complete?target=live',
    expect.objectContaining({ body: JSON.stringify({ start: 'fresh' }) }),
  );
  expect(navigation.invalidateAll).toHaveBeenCalledOnce();
  expect(navigation.goto).toHaveBeenCalledWith('/import');
});

const hostedState = {
  engine: 'api',
  hosted: true,
  apiReady: false,
  onboarding: null,
  tools: [],
  chatgpt: { signedIn: false, signingIn: false },
};

it('hosted: the connect step offers only the API key (no ChatGPT, no local tool)', async () => {
  page.url = new URL('http://localhost/welcome?step=2');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(hostedState))),
  );
  component = mount(Page, {
    target: document.body,
    props: { data: { hosted: true } },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
  const text = document.body.textContent ?? '';
  expect(text).toMatch(/your\s+own\s+API key/);
  expect(text).not.toMatch(/ChatGPT|Claude Code|Codex/);
  expect(document.querySelector('#chatgpt')).toBeNull();
});

it('hosted: no spreadsheet start (the desktop’s workbook import is refused there)', async () => {
  page.url = new URL('http://localhost/welcome?step=3');
  component = mount(Page, {
    target: document.body,
    props: { data: { hosted: true } },
  });
  await tick();
  expect(document.body.textContent).toContain('Fresh');
  expect(document.body.textContent).not.toContain('From a spreadsheet');
  expect(document.querySelector('input[value="spreadsheet"]')).toBeNull();
});

it('step 1 is the look picker with a preselected default: Continue from first load, never Skip, and the stepper moves between steps', async () => {
  page.url = new URL('http://localhost/welcome');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({}))),
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  component = mount(WelcomeHarness, { target: document.body });
  await tick();
  const text = () => document.body.textContent ?? '';
  const headBtn = () =>
    [...document.querySelectorAll('button')].filter((b) =>
      /^(Skip for now|Continue →)$/.test(b.textContent?.trim() ?? ''),
    );
  expect(text()).toContain('Choose a look');
  expect(text()).not.toMatch(/Step \d of \d/);
  expect(
    document.querySelector('[aria-current="step"]')?.textContent,
  ).toContain('Choose a look');
  expect(headBtn().map((b) => b.textContent?.trim())).toEqual(['Continue →']);
  expect(
    [...document.querySelectorAll('button')].some((b) =>
      /^(Next|Back)$/.test(b.textContent?.trim() ?? ''),
    ),
  ).toBe(false);
  // a valid default is already selected: scheme and look
  expect(
    document.querySelectorAll('input[type="radio"]:checked').length,
  ).toBeGreaterThanOrEqual(1);
  document.querySelector<HTMLInputElement>('input[value="glass"]')?.click();
  await tick();
  expect(headBtn().map((b) => b.textContent?.trim())).toEqual(['Continue →']);
  headBtn()[0].click();
  await tick();
  expect(
    document.querySelector('[aria-current="step"]')?.textContent,
  ).toContain('Connect your AI');
});

it('the colour row picks a palette (Continue stays) and is off for the happyvertical look', async () => {
  page.url = new URL('http://localhost/welcome');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({}))),
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  component = mount(WelcomeHarness, { target: document.body });
  await tick();
  const radios = () => [
    ...document.querySelectorAll<HTMLInputElement>(
      'input[name="theme-palette"]',
    ),
  ];
  expect(radios().map((r) => r.value)).toEqual([
    'blue',
    'violet',
    'teal',
    'green',
    'orange',
    'rose',
  ]);
  expect(
    [...document.querySelectorAll('label')].some(
      (l) => l.textContent?.trim() === 'Violet',
    ),
  ).toBe(true);
  const button = () =>
    [...document.querySelectorAll('button')].find((b) =>
      /^(Skip for now|Continue →)$/.test(b.textContent?.trim() ?? ''),
    );
  expect(button()?.textContent?.trim()).toBe('Continue →');
  expect(radios().find((r) => r.checked)?.value).toBe('blue');
  radios()
    .find((r) => r.value === 'rose')
    ?.click();
  await tick();
  expect(button()?.textContent?.trim()).toBe('Continue →');
  expect(document.documentElement.getAttribute('data-palette')).toBe('rose');
  expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
    true,
  );
  document
    .querySelector<HTMLInputElement>('input[value="happyvertical"]')
    ?.click();
  await tick();
  expect(radios().every((r) => r.closest('fieldset')?.disabled)).toBe(true);
  expect(document.body.textContent).toContain('keeps its own colours');
});
