import type { OnboardingState } from '@happyvertical/smrt-svelte/onboarding';
import { mount, tick, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';
import OnboardingPage from '../../cookbook-template/src/routes/onboarding/+page.svelte';

const { change } = vi.hoisted(() => ({ change: vi.fn() }));
vi.mock('@happyvertical/smrt-svelte/onboarding', async (importOriginal) => ({
  ...await importOriginal<typeof import('@happyvertical/smrt-svelte/onboarding')>(),
  createOnboardingClient: () => ({ change, state: vi.fn() }),
}));
vi.mock('@happyvertical/smrt-svelte/connect-ai', async (importOriginal) => ({
  ...await importOriginal<typeof import('@happyvertical/smrt-svelte/connect-ai')>(),
  createConnectAiClient: () => ({ state: vi.fn(async () => ({ engine: null, configured: false, tools: [], chatgpt: { signedIn: false, signingIn: false }, apiReady: false, hosted: true })) }),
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
    expired: false, returnToWorkbook: null,
  } } });
  return { target, page };
}

it('opens workbook selection with a single blank escape and no template/provider picker', async () => {
  const { target, page } = render(start);
  try {
    await tick();
    expect(target.querySelector('h1')?.textContent).toBe('Start with your workbook');
    expect(target.querySelector('input[type=file]')).toBeTruthy();
    expect([...target.querySelectorAll('button')].filter((item) => item.textContent?.trim() === 'Start blank')).toHaveLength(1);
    expect(target.textContent).not.toContain('Stock market starter');
    expect(target.textContent).not.toContain('Connect AI');
  } finally { await unmount(page); target.remove(); }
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
    expect(target.querySelector('input[type=file]')).toBeTruthy();
    expect(target.textContent).toContain('Start blank');
    expect(target.textContent).not.toContain('Stock market starter');
  } finally { await unmount(page); target.remove(); }
});

it('shows evidence, supports destination remapping and requires a second explicit app approval', async () => {
  const { target, page } = render(proposal);
  try {
    await tick();
    expect(target.textContent).toContain('Warehouse (headers at row 3)');
    expect(target.textContent).toContain('Verify the unit of measurement.');
    expect(target.textContent).toContain('It creates no workbook records.');
    const quantity = [...target.querySelectorAll('select')].find((select) => select.value === '2')!;
    expect(quantity).toBeTruthy();
    expect([...quantity.options].map((option) => option.textContent?.trim())).toContain('Skip');
    quantity.value = '3';
    quantity.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    change.mockResolvedValueOnce({ ...proposal, revision: 'edited' }).mockResolvedValueOnce({ ...proposal, revision: 'reviewed', preview: { id: proposal.proposal!.id, previewToken: 'preview', revision: 1, before: [], after: ['Stock movements'] } });
    const review = [...target.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Review app proposal')!;
    review.click();
    await vi.waitFor(() => expect(change).toHaveBeenCalledTimes(2));
    expect(change.mock.calls[0][0]).toMatchObject({ action: 'edit', recipeIds: ['inventory'], mappingHints: [{ fields: { quantity: 3 } }] });
    expect(change.mock.calls[1][0]).toEqual({ action: 'preview', id: proposal.proposal!.id });
    await vi.waitFor(() => expect(target.textContent).toContain('Approve app setup'));
    expect(change.mock.calls.some(([action]) => action.action === 'apply')).toBe(false);
  } finally { await unmount(page); target.remove(); change.mockReset(); }
});
