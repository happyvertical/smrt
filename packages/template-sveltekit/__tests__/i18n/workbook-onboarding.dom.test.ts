import type { OnboardingState } from '@happyvertical/smrt-svelte/onboarding';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import HomePage from '../../cookbook-template/src/routes/+page.svelte';
import OnboardingPage from './WorkbookOnboardingHarness.svelte';

beforeEach(() => vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })));
afterEach(() => vi.unstubAllGlobals());

const { change, ai, goto } = vi.hoisted(() => ({ change: vi.fn(), ai: { hosted: true }, goto: vi.fn(async (_href: string) => {}) }));
vi.mock('$app/navigation', async (importOriginal) => ({ ...await importOriginal<object>(), goto }));
vi.mock('@happyvertical/smrt-svelte/onboarding', async (importOriginal) => ({
  ...await importOriginal<typeof import('@happyvertical/smrt-svelte/onboarding')>(),
  createOnboardingClient: () => ({ change, state: vi.fn() }),
}));
vi.mock('@happyvertical/smrt-svelte/connect-ai', async (importOriginal) => ({
  ...await importOriginal<typeof import('@happyvertical/smrt-svelte/connect-ai')>(),
  createConnectAiClient: () => ({ state: vi.fn(async () => ({ engine: null, configured: false, tools: [], chatgpt: { signedIn: false, signingIn: false }, apiReady: false, hosted: ai.hosted })) }),
}));

const start: OnboardingState = {
  step: 'welcome', completed: false, rerunning: false, selected: null,
  approvalId: null, approval: null, revision: 'one', preview: null,
  templates: [ { id: 'stock-market', name: 'Stock market starter', description: '', lists: [], missing: [] } ],
};
const proposal: OnboardingState = {
  ...start, step: 'template',
  proposal: {
    id: 'synthetic-proposal', uploadId: 'synthetic-upload', sourceDigest: 'digest', sourceAvailable: true,
    title: 'Inventory and sales',
    recipes: [{ id: 'inventory', label: 'Inventory', reason: 'Quantity and product headings', selected: true }],
    evidence: [{ recipeId: 'inventory', sheet: 'Warehouse', headerRow: 3, headers: ['Product', 'Quantity', 'Available'], reason: 'Product and quantity headings' }],
    uncertainties: ['Verify the unit of measurement.'],
    mappingHints: [{ sheet: 'Warehouse', headerRow: 3, role: 'stock', recipeId: 'inventory', fields: { quantity: 2 }, missing: ['unit'], availableColumns: [{ column: 1, header: 'Product' }, { column: 2, header: 'Quantity' }, { column: 3, header: 'Available' }] }],
  },
};

function render(state: OnboardingState, workbookAvailable = true) {
  const target = document.createElement('div');
  document.body.append(target);
  const page = mount(OnboardingPage, { target, props: { data: {
    onboarding: state, workbookAvailable, uploadId: state.proposal?.uploadId ?? null,
    filename: state.proposal ? 'example.xlsx' : null,
    expired: false, returnToWorkbook: null, inference: null, accent: { light: '#1a1a1a', dark: '#e6e6e6' }, maxWorkbookBytes: 32 * 1024 * 1024,
  } } });
  return { target, page };
}

it('resumes Look, AI, and Start through the saved revision and offers import or blank only', async () => {
  const { target, page } = render(start);
  const button = (label: string) => [...target.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)!;
  try {
    await tick();
    expect(target.querySelector('h1')?.textContent).toBe('Choose a look');
    expect(target.querySelector('[data-smrt-component="AppearancePicker"]')).toBeTruthy();
    expect(target.querySelector<HTMLElement>('[data-smrt-component="AppearancePicker"] label:has(input[name="theme-palette"][value=""])')?.style.getPropertyValue('--smrt-app-shell-swatch')).toBe('#1a1a1a');
    expect([...target.querySelectorAll<HTMLButtonElement>('[data-smrt-component="Stepper"] button')].every((item) => item.disabled)).toBe(true);
    expect(target.querySelector('input[type=file]')).toBeNull();
    change.mockResolvedValueOnce({ ...start, step: 'ai', revision: 'two' });
    button('Continue →').click();
    await vi.waitFor(() => expect(target.querySelector('h1')?.textContent).toBe('Connect your AI'));
    change.mockResolvedValueOnce({ ...start, step: 'template', revision: 'three' });
    button('Skip for now').click();
    await vi.waitFor(() => expect(target.querySelector('h1')?.textContent).toBe('How do you want to start?'));
    expect(target.textContent).toContain('Start blank');
    expect(target.textContent).not.toContain('Stock market starter');
    [...target.querySelectorAll('button')].find((item) => item.textContent?.includes('Import data'))!.click();
    await tick();
    expect(target.querySelector('input[type=file]')).toBeTruthy();
    expect(target.textContent).toContain('Drop a spreadsheet here');
    expect(change.mock.calls.map(([action, revision]) => [action.action, revision])).toEqual([['welcome','one'],['skip','two']]);
  } finally { await unmount(page); target.remove(); change.mockReset(); }
});

it('resumes the saved AI step and returns to Look through Back', async () => {
  const { target, page } = render({ ...start, step: 'ai', revision: 'two' });
  try {
    await vi.waitFor(() => expect(target.querySelector('h1')?.textContent).toBe('Connect your AI'));
    expect(target.querySelector('[aria-current=step]')?.textContent).toContain('Connect your AI');
    expect([...target.querySelectorAll('button')].some((item) => item.textContent?.trim() === 'Continue →')).toBe(false);
    change.mockResolvedValueOnce({ ...start, revision: 'back' });
    [...target.querySelectorAll('button')].find((item) => item.textContent?.trim() === '← Back')!.click();
    await vi.waitFor(() => expect(target.querySelector('h1')?.textContent).toBe('Choose a look'));
    expect(change.mock.calls[0].slice(0, 2)).toEqual([{ action: 'back' }, 'two']);
  } finally { await unmount(page); target.remove(); change.mockReset(); }
});

it('keeps each AI method inside step 2: its Back returns to the choices and nothing is saved', async () => {
  ai.hosted = false;
  const { target, page } = render({ ...start, step: 'ai', revision: 'two' });
  const button = (label: RegExp) => [...target.querySelectorAll('button')].find((item) => label.test(item.textContent?.trim() ?? ''));
  try {
    await vi.waitFor(() => expect(button(/^Sign in with ChatGPT/)).toBeTruthy());
    button(/^Sign in with ChatGPT/)!.click();
    await vi.waitFor(() => expect(target.querySelector('[data-oai-siwc-button]')).toBeTruthy());
    expect(target.querySelector('h1')?.textContent).toBe('Connect your AI');
    expect(target.querySelector('[aria-current=step]')?.textContent).toContain('Connect your AI');
    expect(button(/^Skip for now$/)).toBeTruthy();
    expect([...target.querySelectorAll('button')].filter((item) => /Back$/.test(item.textContent?.trim() ?? ''))).toHaveLength(1);
    button(/Back$/)!.click();
    await vi.waitFor(() => expect(button(/^I have an API key/)).toBeTruthy());
    expect(target.querySelector('[data-oai-siwc-button]')).toBeNull();
    expect(change).not.toHaveBeenCalled();
  } finally { await unmount(page); target.remove(); change.mockReset(); ai.hosted = true; }
});

it('keeps the real generic initial and restart template wizard without workbook capability', async () => {
  const { target, page } = render(start, false);
  try {
    await tick();
    expect(target.querySelector('[data-smrt-component="FirstRunOnboarding"]')).toBeTruthy();
    expect(target.querySelector('input[type=file]')).toBeNull();
    const startButton = [...target.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Get started')!;
    change.mockResolvedValueOnce({ ...start, step: 'ai' });
    startButton.click();
    await vi.waitFor(() => expect(target.textContent).toContain('Skip for now'));
    change.mockResolvedValueOnce({ ...start, step: 'template' });
    [...target.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Skip for now')!.click();
    await vi.waitFor(() => expect(target.textContent).toContain('Stock market starter'));
    expect(target.textContent).not.toContain('Start blank');
    expect(change.mock.calls.map(([action]) => action.action)).toEqual(['welcome', 'skip']);
  } finally { await unmount(page); target.remove(); change.mockReset(); }
  const rerun = render({ ...start, step: 'template', completed: true, rerunning: true }, false);
  try {
    await tick();
    expect(rerun.target.textContent).toContain('Stock market starter');
    expect(rerun.target.textContent).toContain('Keep my current app');
    expect(rerun.target.querySelector('input[type=file]')).toBeNull();
  } finally { await unmount(rerun.page); rerun.target.remove(); }
});

it('keeps the native workbook path on setup restart before choosing a new composition', async () => {
  const { target, page } = render({ ...start, step: 'template', completed: true, rerunning: true });
  try {
    await tick();
    expect(target.textContent).toContain('Import data');
    expect(target.textContent).toContain('Start blank');
    expect(target.textContent).not.toContain('Stock market starter');
  } finally { await unmount(page); target.remove(); }
});

it('walks a setup rerun back through step 2 to step 1, and Cancel returns to the app', async () => {
  const rerun = { ...start, step: 'template' as const, completed: true, rerunning: true };
  const { target, page } = render(rerun);
  const button = (label: string) => [...target.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)!;
  const title = () => target.querySelector('h1')?.textContent;
  try {
    await tick();
    const steps = () => [...target.querySelectorAll<HTMLButtonElement>('[data-smrt-component="Stepper"] button')];
    expect(steps()[1].disabled).toBe(false);
    change.mockResolvedValueOnce({ ...rerun, step: 'ai', revision: 'two' });
    steps()[1].click();
    await vi.waitFor(() => expect(title()).toBe('Connect your AI'));
    change.mockResolvedValueOnce({ ...rerun, step: 'welcome', revision: 'three' });
    button('← Back').click();
    await vi.waitFor(() => expect(title()).toBe('Choose a look'));
    change.mockResolvedValueOnce({ ...proposal, step: 'done', completed: true });
    button('Cancel setup changes').click();
    await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/', { invalidateAll: true }));
    expect(change.mock.calls.map(([action, revision]) => [action.action, revision])).toEqual([['back', 'one'], ['back', 'two'], ['cancel', 'three']]);
  } finally { await unmount(page); target.remove(); change.mockReset(); goto.mockClear(); }
});

it('promises to import rows only when the app can', async () => {
  const sells = { ...proposal.proposal!, recipes: [{ id: 'commerce.market-stock', label: 'Market', reason: '', selected: true }],
    mappingHints: proposal.proposal!.mappingHints.map((hint) => ({ ...hint, recipeId: 'commerce.market-stock' })) };
  for (const [next, rows] of [[sells, true], [{ ...sells, uploadId: null }, false]] as const) {
    const { target, page } = render({ ...proposal, proposal: next });
    try {
      await tick();
      expect(target.textContent!.includes('Your rows are not added yet')).toBe(rows);
      expect(target.textContent!.includes('Import a workbook instead')).toBe(!rows);
    } finally { await unmount(page); target.remove(); }
  }
});

it('shows evidence, supports destination remapping and requires a second explicit app approval', async () => {
  const { target, page } = render(proposal);
  try {
    await tick();
    expect(target.textContent).toContain('Warehouse (headers at row 3)');
    expect(target.textContent).toContain('Verify the unit of measurement.');
    expect(target.textContent).toContain('This sets up the app only.');
    expect(target.textContent).not.toContain('Your rows');
    const quantity = [...target.querySelectorAll('select')].find((select) => select.value === '2')!;
    expect(quantity).toBeTruthy();
    expect([...quantity.options].map((option) => option.textContent?.trim())).toContain('Skip');
    quantity.value = '3';
    quantity.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    change.mockResolvedValueOnce({ ...proposal, revision: 'edited' }).mockResolvedValueOnce({ ...proposal, revision: 'reviewed', preview: { id: proposal.proposal!.id, previewToken: 'preview', revision: 1, before: [], after: ['Stock movements'] } });
    const review = [...target.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Review this app')!;
    review.click();
    await vi.waitFor(() => expect(change).toHaveBeenCalledTimes(2));
    expect(change.mock.calls[0][0]).toMatchObject({ action: 'edit', recipeIds: ['inventory'], mappingHints: [{ fields: { quantity: 3 } }] });
    expect(change.mock.calls[1][0]).toEqual({ action: 'preview', id: proposal.proposal!.id });
    await vi.waitFor(() => expect(target.textContent).toContain('Create this app'));
    expect(change.mock.calls.some(([action]) => action.action === 'apply')).toBe(false);
  } finally { await unmount(page); target.remove(); change.mockReset(); }
});

it('sends the workbook itself, and sends it again when that stalls', async () => {
  const { target, page } = render({ ...start, step: 'template' });
  const button = (label: string) => [...target.querySelectorAll('button')].find((item) => item.textContent?.includes(label));
  try {
    await tick();
    button('Import data')!.click();
    await tick();
    const input = target.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { value: [new File(['rows'], 'farm.xlsx')] });
    vi.useFakeTimers();
    const sent = vi.fn((_url: unknown, init: RequestInit) => new Promise<Response>((resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(new Error('aborted')));
      if (sent.mock.calls.length > 1) resolve(new Response(JSON.stringify({ type: 'failure', data: { invalidFile: true } })));
    }));
    vi.stubGlobal('fetch', sent);
    input.form!.requestSubmit();
    await tick();
    expect(target.textContent).toContain('Reading your workbook');
    await vi.advanceTimersByTimeAsync(19_000);
    expect(button('Try again')).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(target.textContent).toContain('taking longer than usual');
    button('Try again')!.click();
    await vi.advanceTimersByTimeAsync(10);
    expect(sent).toHaveBeenCalledTimes(2);
    expect(sent.mock.calls[0][1].signal!.aborted).toBe(true);
    expect((sent.mock.calls[1][1].body as FormData).get('workbook')).toMatchObject({ name: 'farm.xlsx' });
    expect(target.textContent).not.toContain('Reading your workbook');
    expect(target.querySelector('[role=alert]')).not.toBeNull();
  } finally { vi.unstubAllGlobals(); vi.useRealTimers(); await unmount(page); target.remove(); }
});

it('names the lists that will leave the menu before a blank start goes ahead', async () => {
  const blank: OnboardingState = {
    ...proposal, completed: true, rerunning: true,
    proposal: { ...proposal.proposal!, uploadId: null, sourceDigest: null, evidence: [], mappingHints: [], uncertainties: [],
      recipes: [{ id: 'orders', label: 'Wholesale orders', reason: '', selected: false, inUse: true, holdsRecords: true }] },
    preview: { id: 'synthetic-proposal', previewToken: 'preview', revision: 1, before: ['Orders', 'Customers'], after: [] },
  };
  const { target, page } = render(blank);
  try {
    await tick();
    const warning = [...target.querySelectorAll('[role=alert]')].find((node) => node.textContent?.includes('will leave your menu'));
    expect(warning?.textContent).toContain('Orders · Customers');
    expect(warning?.textContent).toContain('These tasks have records: Wholesale orders.');
    // The warning comes before the button that goes ahead.
    const apply = [...target.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Create this app')!;
    expect(warning!.compareDocumentPosition(apply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(target.textContent).toContain('An app with no tasks has no lists');
  } finally { await unmount(page); target.remove(); }
});

it('opens setup from the empty app, although setup was finished before', async () => {
  const target = document.body.appendChild(document.createElement('div'));
  const page = mount(HomePage, { target, props: { data: { onboarding: { ...start, step: 'done', completed: true }, workbookAvailable: true } as never } as never });
  try {
    await tick();
    const link = [...target.querySelectorAll('a')].find((item) => item.textContent?.trim() === 'Set up your app')!;
    let opened = '';
    target.addEventListener('click', (event) => { event.preventDefault(); opened = (event.target as HTMLElement).closest('a')!.getAttribute('href')!; });
    link.click();
    // The same address, answered by the setup page's own server code, in cookbookOnboardingRoute.test.ts.
    expect(opened).toBe('/onboarding?restart=1');
  } finally { await unmount(page); target.remove(); }
});
