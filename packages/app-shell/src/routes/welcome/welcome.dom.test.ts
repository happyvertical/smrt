import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import type { TemplateSummary } from '#lib/templates/catalog.js';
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
const TEMPLATES: TemplateSummary[] = [
  {
    id: 'contacts',
    name: 'Contacts',
    description: 'Keep the people and organizations you work with.',
    icon: 'people',
    source: 'shipped',
    models: [{ name: 'Contact', label: 'Contacts', fields: ['Name', 'Email'] }],
  },
  {
    id: 'appointments',
    name: 'Appointments',
    description: 'Keep a calendar of who is coming and when.',
    icon: 'calendar',
    source: 'shipped',
    models: [{ name: 'Appointment', label: 'Appointments', fields: ['Day'] }],
  },
];
const XLSX_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
// One fetch stub for the whole step: the AI-state read, onboarding, the
// importer, the template command and the waiting changes.
const stub = (configured = true) => {
  let added = false;
  return vi.fn(async (url: string) => {
    if (url.startsWith('/api/shell/templates')) added = true;
    if (url.startsWith('/api/shell/changes') && !url.includes('apply'))
      return new Response(
        JSON.stringify({
          count: added ? 1 : 0,
          cards: added ? [{ id: 'c1', status: 'active', revision: 1 }] : [],
          digest: 'd1',
          generation: 4,
          checkState: 'ok',
          canApply: true,
          blockers: [],
        }),
      );
    if (url.startsWith('/api/shell/changes/apply'))
      return new Response(JSON.stringify({ id: 'x', status: 'applied' }));
    if (url.startsWith('/api/shell/templates'))
      return new Response(
        JSON.stringify({
          result: {
            status: 'change_waiting',
            cardId: 'c1',
            attempt: 'contacts:attempt',
          },
        }),
      );
    if (url === '/api/shell/import')
      return new Response(JSON.stringify({ import: {} }));
    return new Response(
      JSON.stringify({
        engine: 'api',
        apiReady: configured,
        tools: [],
        chatgpt: { signedIn: false, signingIn: false },
        hosted: false,
        onboarding: 'fresh',
      }),
    );
  });
};
const mountStep3 = async (
  send: ReturnType<typeof vi.fn>,
  data = {},
  search = '?step=3',
) => {
  page.url = new URL(`http://localhost/welcome${search}`);
  vi.stubGlobal('fetch', send);
  component = mount(Page, {
    target: document.body,
    props: { data: { templates: TEMPLATES, ...data } },
  });
  await settle(40);
};
const settle = async (ms = 0) => {
  await new Promise((resolve) => setTimeout(resolve, ms));
  await tick();
};
const button = (label: RegExp | string) =>
  [...document.querySelectorAll('button')].find((b) =>
    typeof label === 'string'
      ? b.textContent?.trim() === label
      : label.test(b.textContent?.trim() ?? ''),
  );
const click = async (label: RegExp | string) => {
  button(label)?.click();
  await settle();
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

it('step 3 shows three choices without an outer card and no Skip, Start or Start fresh button', async () => {
  await mountStep3(stub());
  const choices = document.querySelector('section[aria-label="Ways to start"]');
  expect(choices?.closest('.smrt-app-shell__card')).toBeNull();
  const cards = [
    ...(choices?.querySelectorAll('button.smrt-app-shell-welcome__option') ??
      []),
  ];
  expect(cards.map((c) => c.querySelector('strong')?.textContent)).toEqual([
    'Import data',
    'Choose a template',
    'Start blank and chat with the assistant',
  ]);
  const labels = [...document.querySelectorAll('button')].map((b) =>
    b.textContent?.trim(),
  );
  expect(labels).not.toContain('Skip for now');
  expect(labels.some((l) => /Start fresh|^Start$/.test(l ?? ''))).toBe(false);
  expect(document.querySelector('input[type="radio"]')).toBeNull();
  expect(
    document.querySelector('[aria-current="step"]')?.textContent,
  ).toContain('How do you want to start');
});

it('Import data opens the drop zone sub-view; Back returns to the options', async () => {
  await mountStep3(stub());
  await click(/^Import data/);
  expect(document.body.textContent).toContain(
    'Drop a spreadsheet here, or choose a file',
  );
  expect(document.body.textContent).toContain(
    'You can import spreadsheets any time later',
  );
  expect(
    document.querySelectorAll('.smrt-app-shell-welcome__option'),
  ).toHaveLength(0);
  await click(/Back$/);
  expect(
    document.querySelectorAll('.smrt-app-shell-welcome__option'),
  ).toHaveLength(3);
});

it('dropping a workbook completes onboarding, posts the file to the importer and opens /import', async () => {
  const send = stub();
  await mountStep3(send);
  await click(/^Import data/);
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
      headers: { 'content-type': XLSX_TYPE, 'x-file-name': 'plan.xlsx' },
    }),
  );
  expect(navigation.goto).toHaveBeenCalledWith('/import');
});

it('choosing a file with the picker starts the import too', async () => {
  const send = stub();
  await mountStep3(send);
  await click(/^Import data/);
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

it('acknowledges a workbook through onboarding, upload and accepted navigation, then links to the saved job if navigation fails', async () => {
  const onboarding = Promise.withResolvers<Response>();
  const upload = Promise.withResolvers<Response>();
  const handoff = Promise.withResolvers<void>();
  const fallback = stub();
  const send = vi.fn((url: string) => {
    if (url.startsWith('/api/shell/onboarding/complete'))
      return onboarding.promise;
    if (url === '/api/shell/import') return upload.promise;
    return fallback(url);
  });
  await mountStep3(send);
  await click(/^Import data/);
  const file = new File(['x'], 'Quarterly budget.xlsx', { type: XLSX_TYPE });
  await dropOn(file);

  const progress = () =>
    document.querySelector(
      '[role="progressbar"][aria-label="Import progress"]',
    );
  expect(
    document.querySelector('[role="status"]')?.textContent ?? '',
  ).toContain('Starting import for Quarterly budget.xlsx');
  expect(progress()).toBeTruthy();
  expect(progress()?.hasAttribute('aria-valuenow')).toBe(false);
  expect(
    document.querySelector('[data-smrt-component="ImportProgress"]'),
  ).toBeNull();
  expect(button('Choose file')?.disabled).toBe(true);
  expect(button(/Back$/)?.disabled).toBe(true);
  expect(
    document.querySelector<HTMLButtonElement>('nav button')?.disabled,
  ).toBe(true);
  expect(send).not.toHaveBeenCalledWith('/api/shell/import', expect.anything());

  onboarding.resolve(new Response('{}'));
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      '/api/shell/import',
      expect.objectContaining({ method: 'POST', body: file }),
    ),
  );
  expect(progress()).toBeTruthy();
  expect(navigation.goto).not.toHaveBeenCalled();
  await dropOn(file);
  expect(
    send.mock.calls.filter(([url]) => url === '/api/shell/import'),
  ).toHaveLength(1);

  navigation.goto.mockImplementationOnce(() => handoff.promise);
  upload.resolve(new Response(JSON.stringify({ import: {} }), { status: 202 }));
  await vi.waitFor(() =>
    expect(navigation.goto).toHaveBeenCalledWith('/import'),
  );
  expect(progress()).toBeTruthy();
  handoff.reject(new Error('Navigation interrupted'));
  await settle();

  expect(progress()).toBeNull();
  expect(document.querySelector('[role="status"]')?.textContent).toContain(
    'Quarterly budget.xlsx was accepted.',
  );
  expect(document.querySelector('a[href="/import"]')?.textContent).toBe(
    'Open import',
  );
  expect(button('Choose file')).toBeUndefined();
  await dropOn(file);
  expect(
    send.mock.calls.filter(([url]) => url === '/api/shell/import'),
  ).toHaveLength(1);
});

it('clears the pending state after a rejected upload and allows choosing the same file again', async () => {
  const rejected = Promise.withResolvers<Response>();
  const fallback = stub();
  const send = vi.fn((url: string) => fallback(url));
  await mountStep3(send);
  await click(/^Import data/);
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('Workbook picker did not render');
  const file = new File(['x'], 'Retry.xlsx');
  Object.defineProperty(input, 'files', { value: [file] });
  send
    .mockImplementationOnce(async () => new Response('{}'))
    .mockImplementationOnce(() => rejected.promise);
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  expect(document.querySelector('[role="progressbar"]')).toBeTruthy();
  rejected.resolve(
    new Response(
      JSON.stringify({ error: 'The workbook could not be uploaded.' }),
      { status: 400 },
    ),
  );
  await settle();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    'The workbook could not be uploaded.',
  );
  expect(document.querySelector('[role="progressbar"]')).toBeNull();
  expect(document.querySelector('[role="status"]')?.textContent).not.toContain(
    'Retry.xlsx',
  );
  expect(input.disabled).toBe(false);
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  expect(navigation.goto).toHaveBeenCalledWith('/import');
  expect(
    send.mock.calls.filter(([url]) => url === '/api/shell/import'),
  ).toHaveLength(2);
});

it('another file type gets a friendly inline error and starts nothing', async () => {
  const send = stub();
  await mountStep3(send);
  await click(/^Import data/);
  send.mockClear();
  await dropOn(new File(['x'], 'notes.pdf', { type: 'application/pdf' }));
  expect(send).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    'Choose an Excel workbook saved as .xlsx.',
  );
  expect(document.querySelector('[role="progressbar"]')).toBeNull();
  expect(navigation.goto).not.toHaveBeenCalled();
});

it('Choose a template lists the catalog; a detail view says what it creates; Add applies it as a change and opens the app', async () => {
  const send = stub();
  await mountStep3(send);
  await click(/^Choose a template/);
  expect(document.body.textContent).toContain('Contacts');
  expect(document.body.textContent).toContain('Appointments');
  await click(/^Contacts/);
  // detail: nothing is added yet
  expect(document.body.textContent).toContain('What this creates');
  expect(document.body.textContent).toContain('Name, Email');
  expect(send).not.toHaveBeenCalledWith(
    '/api/shell/templates',
    expect.anything(),
  );
  await click('Add to my app');
  await settle(20);
  expect(send).toHaveBeenCalledWith(
    '/api/shell/templates',
    expect.objectContaining({
      body: JSON.stringify({ id: 'contacts', surface: 'welcome' }),
    }),
  );
  expect(send).toHaveBeenCalledWith(
    '/api/shell/changes/apply',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        expect: 'd1',
        generation: 4,
        welcomeAttempt: 'contacts:attempt',
      }),
    }),
  );
  expect(send).toHaveBeenCalledWith(
    '/api/shell/onboarding/complete?target=live',
    expect.objectContaining({
      body: JSON.stringify({ start: 'template', attempt: 'contacts:attempt' }),
    }),
  );
  const requests = send.mock.calls.map(([url]) => url);
  expect(requests.indexOf('/api/shell/changes/apply')).toBeLessThan(
    requests.indexOf('/api/shell/onboarding/complete?target=live'),
  );
  expect(navigation.goto).toHaveBeenCalledWith('/');
});

it('refusing a template leaves onboarding open so the owner can choose a blank start', async () => {
  const base = stub();
  const send = vi.fn(async (url: string) => {
    if (url === '/api/shell/templates' || url === '/api/shell/changes')
      return new Response(
        JSON.stringify({ count: 1, error: 'Other changes are waiting.' }),
        { status: url.endsWith('templates') ? 409 : 200 },
      );
    return base(url);
  });
  await mountStep3(send);
  await click(/^Choose a template/);
  await click(/^Contacts/);
  await click('Add to my app');
  expect(document.body.textContent).toContain('Other changes are waiting.');
  expect(document.querySelector('a[href="/changes"]')?.textContent).toBe(
    'Changes waiting',
  );
  expect(
    send.mock.calls.some(([url]) => url.includes('/onboarding/complete')),
  ).toBe(false);
  expect(navigation.goto).not.toHaveBeenCalled();

  await click(/Back$/);
  await click(/^Start blank/);
  expect(
    send.mock.calls.some(([url]) => url.includes('/onboarding/complete')),
  ).toBe(true);
  expect(navigation.goto).toHaveBeenCalledWith('/');
});

it('reopens the exact pending template after a reload and finishes without applying twice', async () => {
  const base = stub();
  const send = vi.fn(async (url: string) => {
    if (url === '/api/shell/templates')
      return Response.json({
        result: { status: 'applied', attempt: 'contacts:attempt' },
      });
    return base(url);
  });
  await mountStep3(send, { pendingTemplate: 'contacts' }, '');
  expect(document.body.textContent).toContain('What this creates');
  expect(document.body.textContent).toContain('Name, Email');
  await click('Add to my app');
  expect(
    send.mock.calls.some(([url]) => url === '/api/shell/changes/apply'),
  ).toBe(false);
  expect(
    send.mock.calls.some(([url]) => url.includes('/onboarding/complete')),
  ).toBe(true);
  expect(navigation.goto).toHaveBeenCalledWith('/');
});

it.each([
  ['on reload', '', null],
  ['after Connect AI', '?step=2', /^Continue.*→$/],
  ['after Back', '', /Back$/],
] as const)('finishes a verified published template absent from the catalog %s', async (_route, search, navigate) => {
  const send = stub();
  await mountStep3(
    send,
    {
      templates: [],
      pendingTemplate: 'contacts',
      publishedTemplateAttempt: 'contacts:attempt',
    },
    search,
  );
  if (navigate) await click(navigate);
  expect(button('Continue')).toBeDefined();
  await click('Continue');
  expect(send).toHaveBeenCalledWith(
    '/api/shell/onboarding/complete?target=live',
    expect.objectContaining({
      body: JSON.stringify({ start: 'template', attempt: 'contacts:attempt' }),
    }),
  );
  expect(
    send.mock.calls.some(
      ([url]) =>
        url === '/api/shell/templates' || url === '/api/shell/changes/apply',
    ),
  ).toBe(false);
  expect(navigation.goto).toHaveBeenCalledWith('/');
});

it('Back steps from a template detail to the list, then to the options', async () => {
  await mountStep3(stub());
  await click(/^Choose a template/);
  await click(/^Appointments/);
  expect(document.body.textContent).toContain('What this creates');
  await click(/Back$/);
  expect(document.body.textContent).toContain('Contacts');
  expect(document.body.textContent).not.toContain('What this creates');
  await click(/Back$/);
  expect(
    document.querySelectorAll('.smrt-app-shell-welcome__option'),
  ).toHaveLength(3);
});

it('Start blank finishes into the app, opens the assistant and asks it to open the conversation', async () => {
  const send = stub();
  const opened = vi.fn();
  window.addEventListener('smrt-app-shell:open-assistant', opened);
  sessionStorage.removeItem('smrt-app-shell:assistant-kickoff');
  await mountStep3(send);
  await click(/^Start blank/);
  expect(send).toHaveBeenCalledWith(
    '/api/shell/onboarding/complete?target=live',
    expect.objectContaining({ body: JSON.stringify({ start: 'blank' }) }),
  );
  expect(send).not.toHaveBeenCalledWith('/api/shell/import', expect.anything());
  expect(navigation.goto).toHaveBeenCalledWith('/');
  expect(opened).toHaveBeenCalled();
  expect(sessionStorage.getItem('smrt-app-shell:assistant-kickoff')).toBe('1');
  window.removeEventListener('smrt-app-shell:open-assistant', opened);
});

it('with no AI connected, importing and starting blank say so with a way back to step 2, and start nothing', async () => {
  const send = stub(false);
  await mountStep3(send);
  for (const label of [/^Import data/, /^Start blank/]) {
    await click(label);
    expect(document.body.textContent).toContain('Connect an AI first');
    expect(
      document.querySelectorAll('.smrt-app-shell-welcome__option'),
    ).toHaveLength(3);
  }
  expect(navigation.goto).not.toHaveBeenCalled();
  await click('Connect an AI');
  expect(
    document.querySelector('[aria-current="step"]')?.textContent,
  ).toContain('Connect your AI');
});

it('with no AI connected a template still starts the app, and no assistant is opened', async () => {
  const send = stub(false);
  const opened = vi.fn();
  window.addEventListener('smrt-app-shell:open-assistant', opened);
  await mountStep3(send);
  await click(/^Choose a template/);
  expect(document.body.textContent).not.toContain('Connect an AI first');
  await click(/^Contacts/);
  await click('Add to my app');
  await settle(60);
  expect(navigation.goto).toHaveBeenCalledWith('/');
  expect(opened).not.toHaveBeenCalled();
  window.removeEventListener('smrt-app-shell:open-assistant', opened);
});

const STARTER: TemplateSummary = {
  id: 'stock',
  name: 'Stock',
  description: 'Products, stock on hand and what moved.',
  icon: 'box',
  source: 'product',
  models: [],
  recipes: [
    { id: 'products.simple', label: 'Simple products' },
    { id: 'inventory.stock', label: 'Inventory' },
  ],
};

it('offers the product’s starter by name ahead of the general ways to start; picking it shows what it turns on', async () => {
  await mountStep3(stub(false), { templates: [...TEMPLATES, STARTER] });
  const titles = [
    ...document.querySelectorAll('.smrt-app-shell-welcome__option strong'),
  ].map((title) => title.textContent);
  expect(titles).toEqual([
    'Stock',
    'Import data',
    'Choose a template',
    'Start blank and chat with the assistant',
  ]);
  await click(/^Stock/);
  // Still a pick: the detail, with the packages' own names, then Add.
  expect(document.body.textContent).toContain('What this turns on');
  expect(document.body.textContent).toContain('Inventory');
  expect(navigation.goto).not.toHaveBeenCalled();
  await click('Add to my app');
  await settle(60);
  expect(navigation.goto).toHaveBeenCalledWith('/');
});

it('reached with no AI, step 3 keeps a way out to an empty app', async () => {
  const send = stub(false);
  await mountStep3(send);
  await click('Skip for now');
  await settle(20);
  expect(
    send.mock.calls.some(([url]) =>
      String(url).startsWith('/api/shell/onboarding/skip'),
    ),
  ).toBe(true);
  expect(navigation.goto).toHaveBeenCalledWith('/');
});

it('skipping the AI step leads to the ways of starting, not out of Welcome', async () => {
  const send = stub(false);
  await mountStep3(send, {}, '?step=2');
  await click('Skip for now');
  expect(
    document.querySelector('[aria-current="step"]')?.textContent,
  ).toContain('How do you want to start');
  expect(
    send.mock.calls.some(([url]) =>
      String(url).startsWith('/api/shell/onboarding/skip'),
    ),
  ).toBe(false);
  expect(navigation.goto).not.toHaveBeenCalled();
});

it('the stepper marks a skipped Connect your AI as skipped, not done; connected shows done', async () => {
  await mountStep3(stub(false));
  const connect = () =>
    [...document.querySelectorAll('nav button')].find((b) =>
      /Connect your AI/.test(b.textContent ?? ''),
    );
  expect(connect()?.textContent).toContain('skipped');
  expect(connect()?.textContent).not.toContain('done');
  document.body.innerHTML = '';
  await unmount(component!);
  await mountStep3(stub(true));
  expect(connect()?.textContent).toContain('done');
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

it('hosted: no Import data card (the desktop’s workbook import is refused there)', async () => {
  page.url = new URL('http://localhost/welcome?step=3');
  vi.stubGlobal('fetch', stub());
  component = mount(Page, {
    target: document.body,
    props: { data: { hosted: true, templates: TEMPLATES } },
  });
  await settle();
  expect(document.body.textContent).toContain('Choose a template');
  expect(document.body.textContent).not.toContain('Import data');
});

it.each([
  [false, true],
  [true, false],
])('step 1 offers a restore on the desktop only (hosted %s, #6445)', async (hosted, offered) => {
  page.url = new URL('http://localhost/welcome');
  vi.stubGlobal('fetch', stub());
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  component = mount(WelcomeHarness, {
    target: document.body,
    props: { data: { hosted } },
  });
  await settle();
  expect(document.querySelector('a[href="/settings/backup"]') !== null).toBe(
    offered,
  );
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
    '',
    'blue',
    'violet',
    'teal',
    'green',
    'orange',
    'rose',
    'charcoal-gold',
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
  expect(radios().find((r) => r.checked)?.value).toBe('');
  document
    .querySelector<HTMLInputElement>(
      'input[name="theme-preset"][value="native"]',
    )
    ?.click();
  await tick();
  expect(document.documentElement.getAttribute('data-theme')).toBe('native');
  expect(document.documentElement.hasAttribute('data-palette')).toBe(false);
  radios()
    .find((r) => r.value === 'blue')
    ?.click();
  await tick();
  expect(document.documentElement.getAttribute('data-palette')).toBe('blue');
  expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
    true,
  );
  radios()
    .find((r) => r.value === 'rose')
    ?.click();
  await tick();
  expect(button()?.textContent?.trim()).toBe('Continue →');
  expect(document.documentElement.getAttribute('data-palette')).toBe('rose');
  expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
    true,
  );
  radios()[0].click();
  await tick();
  expect(radios().find((r) => r.checked)?.value).toBe('');
  expect(document.documentElement.hasAttribute('data-palette')).toBe(false);
  expect(document.documentElement.hasAttribute('data-palette-picked')).toBe(
    false,
  );
  expect(button()?.textContent?.trim()).toBe('Continue →');
  document
    .querySelector<HTMLInputElement>('input[value="happyvertical"]')
    ?.click();
  await tick();
  expect(radios().every((r) => r.closest('fieldset')?.disabled)).toBe(true);
  expect(document.body.textContent).toContain('keeps its own colours');
});

const mountStep2 = async (configured: boolean) => {
  page.url = new URL('http://localhost/welcome?step=2');
  vi.stubGlobal('fetch', stub(configured));
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  component = mount(WelcomeHarness, { target: document.body });
  await settle(60);
};
const footer = () =>
  [...document.querySelectorAll('.smrt-app-shell-welcome__footer button')].map(
    (b) => b.textContent?.replace(/\s+/g, ' ').trim(),
  );

it('step 2 with an AI connected: ← Back bottom-left, primary Continue → bottom-right, no Skip', async () => {
  await mountStep2(true);
  expect(footer()).toEqual(['← Back', 'Continue →']);
  const continueButton = [
    ...document.querySelectorAll('.smrt-app-shell-welcome__footer button'),
  ].at(-1)!;
  expect(continueButton.classList.contains('smrt-app-shell__btn-primary')).toBe(
    true,
  );
  (continueButton as HTMLButtonElement).click();
  await settle();
  expect(
    document.querySelector('[aria-current="step"]')?.textContent,
  ).toContain('How do you want to start');
});

it('step 2 with nothing connected: ← Back and Skip for now, no Continue', async () => {
  await mountStep2(false);
  expect(footer()).toEqual(['← Back', 'Skip for now']);
});

it('step 2 Back returns to Choose a look', async () => {
  await mountStep2(false);
  await click(/Back$/);
  expect(
    document.querySelector('[aria-current="step"]')?.textContent,
  ).toContain('Choose a look');
});

it('step 2 lists the local model among the choices, read on mount, and opens its screen inside the step', async () => {
  page.url = new URL('http://localhost/welcome?step=2');
  const base = stub(false);
  const send = vi.fn(async (url: string) => {
    if (url.startsWith('/api/connect-ai/managed-local-model'))
      return new Response(
        JSON.stringify({
          availability: {
            target: {
              id: 'fixture-local',
              label: 'Fixture 4B',
              kind: 'managed',
            },
            model: {
              revision: 'r1',
              license: { id: 'Fixture', notice: 'https://example.test/l' },
              expectedBytes: 3_413_000_000,
            },
            readiness: { state: 'license-required' },
          },
          offer: 'offer-1',
          selected: false,
        }),
      );
    if (url.startsWith('/api/shell/onboarding/local'))
      return new Response(
        JSON.stringify({
          servers: [
            {
              id: 'ollama',
              label: 'Ollama',
              address: 'localhost:11434',
              available: true,
            },
          ],
          active: null,
        }),
      );
    return base(url);
  });
  vi.stubGlobal('fetch', send);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  component = mount(WelcomeHarness, { target: document.body });
  await settle(80);
  expect(send.mock.calls.map(([url]) => url)).toContain(
    '/api/connect-ai/managed-local-model',
  );
  const card = document.querySelector('.smrt-app-shell__card');
  const choices = [
    ...(card?.querySelectorAll('button[data-screen] strong') ?? []),
  ].map((title) => title.textContent);
  expect(choices).toEqual([
    'Sign in with ChatGPT',
    'Run a model on this computer',
    'I have an API key',
  ]);
  // Only choices on this screen: no model details, licence or server address.
  expect(card?.textContent).not.toMatch(/Fixture 4B|license|localhost/i);
  await click(/^Run a model/);
  await settle(80);
  expect(document.querySelector('h1')?.textContent?.trim()).toBe(
    'Connect your AI',
  );
  expect(document.activeElement?.textContent).toBe(
    'Run a model on this computer',
  );
  expect(card?.textContent).toContain('Fixture 4B');
  expect(card?.textContent).toContain('Runs on this computer');
  expect(button('Use Ollama')).toBeTruthy();
  const footer = document.querySelector('.smrt-app-shell-welcome__footer');
  expect(
    (card?.compareDocumentPosition(footer as Node) ?? 0) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

it('step 2 keeps the open screen in the address: one Back to the choices, Skip unchanged, a reload returns to it', async () => {
  await mountStep2(false);
  await click(/^Sign in with ChatGPT/);
  await settle(20);
  expect(navigation.goto).toHaveBeenLastCalledWith(
    '/welcome?step=2&ai=chatgpt',
    { replace: false, reset: false },
  );
  // The screen has its own Back; the footer keeps only Skip.
  expect(footer()).toEqual(['Skip for now']);
  expect(
    document.querySelector('[aria-current="step"]')?.textContent,
  ).toContain('Connect your AI');
  await click(/Back$/);
  expect(document.querySelector('button[data-screen="chatgpt"]')).toBeTruthy();
  expect(footer()).toEqual(['← Back', 'Skip for now']);
  if (component) await unmount(component);
  page.url = new URL('http://localhost/welcome?step=2&ai=chatgpt');
  component = mount(WelcomeHarness, { target: document.body });
  await settle(60);
  expect(document.querySelector('[data-oai-siwc-button]')).toBeTruthy();
});
