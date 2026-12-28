import type { OnboardingProposal } from '@happyvertical/smrt-svelte/onboarding';
import { mount, tick, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';
import WorkbookDesigner from '../../cookbook-template/src/lib/components/WorkbookDesigner.svelte';
import WorkbookDesignerProgress from '../../cookbook-template/src/lib/components/WorkbookDesignerProgress.svelte';

const proposal: OnboardingProposal = {
  id: 'synthetic-proposal',
  uploadId: 'synthetic-upload',
  sourceDigest: 'digest',
  sourceAvailable: true,
  title: 'Inventory',
  recipes: [
    { id: 'inventory', label: 'Stock', reason: 'Quantity heading', selected: true },
    { id: 'sales', label: 'Sales', reason: 'Date heading', selected: false },
    { id: 'customers', label: 'Customers', reason: 'Available to add', selected: false },
    { id: 'chat', label: 'Team Chat', reason: 'Available to add', selected: false },
  ],
  evidence: [{
    recipeId: 'inventory',
    sheet: 'Warehouse',
    headerRow: 3,
    headers: ['Product', 'Quantity', 'Available'],
    reason: 'Product and quantity headings',
  }, {
    recipeId: 'sales', sheet: 'Sales', headerRow: 1,
    headers: ['Date', 'Amount'], reason: 'Date heading',
  }],
  uncertainties: ['Verify the unit of measurement.'],
  mappingHints: [{
    sheet: 'Warehouse',
    headerRow: 3,
    role: 'stock',
    recipeId: 'inventory',
    fields: { quantity: 2 },
    missing: ['unit'],
    availableColumns: [{ column: 1, header: 'Product' }, { column: 2, header: 'Quantity' }, { column: 3, header: 'Available' }],
  }],
};

it('shows source evidence and actual editable column choices without requiring AI', async () => {
  const target = document.createElement('div');
  const onToggle = vi.fn();
  const onMapField = vi.fn();
  const component = mount(WorkbookDesigner, {
    target,
    props: {
      proposal, recipeIds: ['inventory'], hints: proposal.mappingHints,
      filename: 'example.xlsx', pending: false, busy: false, onToggle, onMapField,
    },
  });
  try {
    await tick();
    expect(target.querySelector('table')?.textContent).toContain('Warehouse (headers at row 3)');
    expect(target.textContent).toContain('Verify the unit of measurement.');
    expect(target.querySelector('textarea')).toBeNull();
    expect(target.querySelectorAll('[data-smrt-part="proposed-tasks"] input[type=checkbox]')).toHaveLength(2);
    expect(target.textContent).not.toContain('Team Chat');
    expect(target.textContent).not.toContain('Customers');
    expect(target.querySelector('[aria-valuemin="0"]')?.getAttribute('aria-valuenow')).toBe('17');
    expect(target.querySelector('[aria-current="step"]')?.textContent).toContain('Design the app');
    expect(target.querySelector('[data-state="waiting"]')).toBeTruthy();
    const field = [...target.querySelectorAll('select')].find(select => select.value === '2')!;
    field.value = '3';
    field.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onMapField).toHaveBeenCalledWith(0, 'quantity', '3');
    field.value = '';
    field.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onMapField).toHaveBeenCalledWith(0, 'quantity', '');
    const choice = target.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    choice.checked = false;
    choice.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onToggle).toHaveBeenCalledWith('inventory', false);
    const reveal = [...target.querySelectorAll('button')].find(button => button.textContent?.includes('Add another task'))!;
    reveal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await tick();
    const search = target.querySelector<HTMLInputElement>('input[type=search]')!;
    expect(search).toBeTruthy();
    search.value = 'customer';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    expect(target.textContent).toContain('Customers');
    expect(target.textContent).not.toContain('Team Chat');
    const additional = target.querySelector<HTMLInputElement>('[data-smrt-part="additional-tasks"] input[type=checkbox]')!;
    additional.checked = true;
    additional.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onToggle).toHaveBeenCalledWith('customers', true);
  } finally {
    await unmount(component);
  }
});

it('offers explicit review actions for AI interpretation and revision', async () => {
  const target = document.createElement('div');
  const onRevise = vi.fn();
  const onInterpret = vi.fn();
  const component = mount(WorkbookDesigner, {
    target,
    props: {
      proposal, recipeIds: ['inventory'], hints: proposal.mappingHints,
      pending: false, busy: false, onToggle: vi.fn(), onMapField: vi.fn(),
      canRevise: true, onRevise, onInterpret,
    },
  });
  try {
    await tick();
    expect(target.textContent).toContain("You'll review what the AI would receive");
    const interpret = [...target.querySelectorAll('button')].find(button => button.textContent?.includes('Ask AI to interpret the workbook'));
    interpret?.click();
    expect(onInterpret).toHaveBeenCalledOnce();
    expect(onRevise).not.toHaveBeenCalled();
    const note = target.querySelector('textarea')!;
    note.value = 'Prefer a stock list';
    note.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    target.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(onRevise).toHaveBeenCalledWith('Prefer a stock list');
  } finally {
    await unmount(component);
  }
});

it('never marks native loading or receipt verification finished while waiting for approval', async () => {
  const target = document.createElement('div');
  const component = mount(WorkbookDesignerProgress, {
    target,
    props: { stage: 'loading', typed: true },
  });
  try {
    await tick();
    expect(target.querySelector('[aria-valuemin="0"]')?.getAttribute('aria-valuenow')).toBe('60');
    expect(target.textContent).toContain('Import');
    expect(target.textContent).toContain('Confirm the result');
    expect(target.textContent).not.toContain('Design the app');
    expect(target.textContent).not.toContain('Workbook imported');
  } finally {
    await unmount(component);
  }
});

it('stays on designing until the app exists, and never claims an import', async () => {
  const target = document.createElement('div');
  const component = mount(WorkbookDesigner, {
    target,
    props: {
      proposal, recipeIds: ['inventory'], hints: proposal.mappingHints,
      pending: false, busy: false,
      onToggle: vi.fn(), onMapField: vi.fn(),
    },
  });
  try {
    await tick();
    expect(target.querySelector('[aria-current="step"]')?.textContent).toContain('Design the app');
    expect(target.querySelector('[aria-valuemin="0"]')?.getAttribute('aria-valuenow')).toBe('17');
    expect(target.textContent).not.toContain('Workbook imported');
  } finally {
    await unmount(component);
  }
});

it('opens the task list for an empty app and says what one is', async () => {
  const target = document.createElement('div');
  const recipes = [
    { id: 'customers', label: 'Customers', reason: '', selected: false },
    { id: 'stock', label: 'Stock', reason: '', selected: false, inUse: true, holdsRecords: true },
    { id: 'tasks', label: 'Tasks', reason: '', selected: false, inUse: true },
  ];
  const component = mount(WorkbookDesigner, {
    target,
    props: {
      proposal: { ...proposal, uploadId: null, recipes, evidence: [], mappingHints: [], uncertainties: [] },
      recipeIds: [], hints: [], pending: false, busy: false, onToggle: vi.fn(), onMapField: vi.fn(),
    },
  });
  try {
    await tick();
    expect(target.textContent).toContain('An app with no tasks has no lists');
    expect(target.querySelector('[data-smrt-part="additional-tasks"]')?.textContent).toContain('Customers');
    const inUse = [...target.querySelectorAll('[data-smrt-part="proposed-tasks"] li')].map((item) => item.textContent?.replace(/\s+/g, ' ').trim());
    expect(inUse).toEqual([
      expect.stringMatching(/^Stock.*it has records.*cannot open them/),
      expect.stringMatching(/^Tasks.*It will leave your menu\.$/),
    ]);
  } finally { await unmount(component); }
});
