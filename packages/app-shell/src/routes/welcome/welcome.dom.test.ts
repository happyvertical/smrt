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
const XLSX_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const mountStep3 = async (send: ReturnType<typeof vi.fn>) => {
  page.url = new URL('http://localhost/welcome?step=3');
  vi.stubGlobal('fetch', send);
  component = mount(Page, { target: document.body });
  await tick();
};
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
};
const dropOn = async (file: File) => {
  const zone = document.querySelector(
    'section[aria-label="Spreadsheet drop zone"]',
  );
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { files: [file] } });
  zone?.dispatchEvent(event);
  await settle();
};

it('step 3: no radios, Start or Skip; a drop zone, a Choose file button and Start fresh', async () => {
  await mountStep3(vi.fn(async () => new Response('{}')));
  const text = document.body.textContent ?? '';
  expect(text).toContain('Drop a spreadsheet here, or choose a file');
  expect(text).toContain('You can import spreadsheets any time later');
  expect(document.querySelector('input[type="radio"]')).toBeNull();
  const labels = [...document.querySelectorAll('button')].map((b) =>
    b.textContent?.trim(),
  );
  expect(labels).toContain('Choose file');
  expect(labels).toContain('Start fresh →');
  expect(labels).not.toContain('Skip for now');
  expect(labels).not.toContain('Start');
  expect(
    document.querySelector('[aria-current="step"]')?.textContent,
  ).toContain('How do you want to start');
});

it('step 3: dropping a workbook completes onboarding, posts the file to the importer and opens /import', async () => {
  const send = vi.fn(
    async (url: string) =>
      new Response(
        JSON.stringify(
          url === '/api/shell/import'
            ? { import: {} }
            : { onboarding: 'fresh' },
        ),
      ),
  );
  await mountStep3(send);
  const file = new File(['x'], 'plan.xlsx', { type: XLSX_TYPE });
  await dropOn(file);
  expect(send).toHaveBeenCalledWith(
    '/api/shell/onboarding/complete?target=live',
    expect.objectContaining({ body: JSON.stringify({ start: 'fresh' }) }),
  );
  expect(send).toHaveBeenCalledWith(
    '/api/shell/import',
    expect.objectContaining({
      method: 'POST',
      body: file,
      headers: { 'content-type': XLSX_TYPE },
    }),
  );
  expect(navigation.goto).toHaveBeenCalledWith('/import');
});

it('step 3: choosing a file with the picker starts the import too', async () => {
  const send = vi.fn(async () => new Response(JSON.stringify({ import: {} })));
  await mountStep3(send);
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  expect(input.accept).toContain('.xlsx');
  const file = new File(['x'], 'Budget.XLSX');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  expect(send).toHaveBeenCalledWith(
    '/api/shell/import',
    expect.objectContaining({ body: file }),
  );
  expect(navigation.goto).toHaveBeenCalledWith('/import');
});

it('step 3: another file type gets a friendly inline error and starts nothing', async () => {
  const send = vi.fn(async () => new Response('{}'));
  await mountStep3(send);
  await dropOn(new File(['x'], 'notes.pdf', { type: 'application/pdf' }));
  expect(send).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    'Choose an Excel workbook saved as .xlsx.',
  );
  expect(navigation.goto).not.toHaveBeenCalled();
});

it('step 3: Start fresh completes onboarding and opens the app with the assistant', async () => {
  const send = vi.fn(
    async () => new Response(JSON.stringify({ onboarding: 'fresh' })),
  );
  await mountStep3(send);
  [...document.querySelectorAll('button')]
    .find((b) => b.textContent?.trim() === 'Start fresh →')
    ?.click();
  await settle();
  expect(send).toHaveBeenCalledWith(
    '/api/shell/onboarding/complete?target=live',
    expect.objectContaining({ body: JSON.stringify({ start: 'fresh' }) }),
  );
  expect(send).not.toHaveBeenCalledWith('/api/shell/import', expect.anything());
  expect(navigation.goto).toHaveBeenCalledWith('/');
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

it('hosted: no spreadsheet drop zone (the desktop’s workbook import is refused there)', async () => {
  page.url = new URL('http://localhost/welcome?step=3');
  component = mount(Page, {
    target: document.body,
    props: { data: { hosted: true } },
  });
  await tick();
  expect(document.body.textContent).toContain('Start fresh');
  expect(document.body.textContent).not.toContain('Drop a spreadsheet');
  expect(document.querySelector('input[type="file"]')).toBeNull();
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
