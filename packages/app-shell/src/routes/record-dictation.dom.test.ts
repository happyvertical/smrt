import { mount, tick, unmount } from 'svelte';
import { createClassComponent } from 'svelte/legacy';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Description } from '#lib/ui/types.js';
import { description } from '../test/draft-fixtures.ts';
import EditRecord from './m/[model]/[id]/+page.svelte';
import NewRecord from './m/[model]/new/+page.svelte';

vi.mock('$app/navigation', () => ({
  goto: vi.fn(async () => {}),
  invalidate: vi.fn(async () => {}),
}));

let available: string;
let instances: LocalRecognition[];
let deferNativeEnd: boolean;
let fetchMock: ReturnType<typeof vi.fn>;
let component: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;

// Inject only the platform API; exercise the shipped provider and shared Inputs.
class LocalRecognition {
  static available = vi.fn(async () => available);
  static install = vi.fn(async () => {
    available = 'available';
    return true;
  });

  processLocally = false;
  onstart?: () => void;
  onend?: () => void;
  onresult?: (event: unknown) => void;
  onerror?: (event: { error: string }) => void;

  start = vi.fn(() => {
    instances.push(this);
    this.onstart?.();
  });
  stop = vi.fn(() => {
    if (!deferNativeEnd) this.onend?.();
  });
  abort = vi.fn(() => this.onend?.());

  hear(text: string) {
    this.onresult?.({
      resultIndex: 0,
      results: [Object.assign([{ transcript: text }], { isFinal: true })],
    });
  }
}

function formDescription(): Description {
  const app = description('live');
  const model = app.models.Customer;
  model.fields = {
    name: { type: 'text' },
    notes: { type: 'text' },
    apiToken: { type: 'text' },
    typedSecret: { type: 'text', sensitive: true } as never,
    readOnly: { type: 'text', readonly: true } as never,
    privateKey: { type: 'text', hidden: true },
    metadata: { type: 'json' },
    seats: { type: 'integer' },
    inherited: { type: 'text' },
    unknown: { type: 'unknown' } as never,
  };
  model.ownFields = Object.keys(model.fields).filter(
    (name) => name !== 'inherited',
  );
  return app;
}

async function settle() {
  // Start/status cross the same promise and Svelte microtask boundaries as the
  // platform source would. No real speech, mic permission, or downloads.
  for (let i = 0; i < 10; i++) await tick();
}

async function route(
  options: {
    edit?: boolean;
    owner?: string;
    authorized?: boolean;
    version?: number;
    staff?: boolean;
  } = {},
) {
  if (component) await unmount(component);
  const app = formDescription();
  if (options.version !== undefined) app.version = options.version;
  if (options.staff) {
    app.staff = true;
    app.access = {
      Customer: { read: true, update: false, create: false },
    };
  }
  const mountOptions = {
    target,
    props: {
      data: {
        description: app,
        model: 'Customer',
        canCreate: true,
        recordDictationScope:
          options.authorized === false
            ? null
            : (options.owner ?? 'local-owner'),
        references: {},
        prefill: {},
        referenceLinks: {},
        related: [],
        relatedReferences: {},
        record: { id: 'row-1', name: 'hello there world' },
      },
    } as never,
  };
  component = options.edit
    ? mount(EditRecord, mountOptions)
    : mount(NewRecord, mountOptions);
  await settle();
}

const disclosure = () => target.querySelector('details');
const mic = () =>
  target.querySelector<HTMLButtonElement>('button[data-dictation-state]');
const input = (field: string) => {
  const element = target.querySelector<HTMLInputElement>(
    `input[id$="-${field}"]`,
  );
  if (!element) throw new Error(`Missing record input ${field}`);
  return element;
};
function button(label: string) {
  const element = [...target.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!element) throw new Error(`Missing button ${label}`);
  return element;
}
async function enableName() {
  const details = disclosure();
  expect(details).not.toBeNull();
  if (details) details.open = true;
  [
    ...(details?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ??
      []),
  ][0]?.click();
  await settle();
}

function pointer(
  target: EventTarget,
  name: string,
  x = 0,
  pointerType = 'mouse',
) {
  target.dispatchEvent(
    Object.assign(new MouseEvent(name, { bubbles: true, clientX: x }), {
      pointerId: 1,
      pointerType,
      isPrimary: true,
    }),
  );
}
async function hold(element: HTMLInputElement, pointerType?: string) {
  pointer(element, 'pointerdown', 0, pointerType);
  await vi.advanceTimersByTimeAsync(510);
  await settle();
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  available = 'available';
  instances = [];
  deferNativeEnd = false;
  fetchMock = vi.fn(async () => Response.json({ id: 'row-1' }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('SpeechRecognition', LocalRecognition);
  vi.stubGlobal('isSecureContext', true);
  target = document.createElement('div');
  document.body.append(target);
});

afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  target.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('opts in only own plain-text fields and remembers the selection for generated edit', async () => {
  await route();
  expect(mic()).toBeNull();
  const labels = [...(disclosure()?.querySelectorAll('label') ?? [])];
  expect(labels.map((label) => label.textContent?.trim())).toEqual([
    'Name',
    'Notes',
  ]);
  expect(input('seats').type).toBe('number');
  expect(input('apiToken').type).toBe('text');
  await enableName();
  expect(mic()?.getAttribute('aria-label')).toBeTruthy();
  expect(target.querySelectorAll('button[data-dictation-state]')).toHaveLength(
    1,
  );

  await route({ edit: true });
  expect(mic()).toBeNull();
  button('Edit').click();
  await settle();
  expect(mic()).not.toBeNull();

  await route({ owner: 'other-owner' });
  expect(mic()).toBeNull();
  await route({ version: 93 });
  expect(mic()).toBeNull();
  await route({ authorized: false });
  expect(disclosure()).toBeNull();
  await route({ staff: true });
  expect(disclosure()).toBeNull();
  expect(target.querySelector('form')).toBeNull();
});

it('holds and releases at the active selection, and saves only on the normal create action', async () => {
  vi.useFakeTimers();
  await route();
  await enableName();
  const name = input('name');
  name.focus();
  name.value = 'hello there world';
  name.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  name.setSelectionRange(6, 11);
  pointer(name, 'pointerdown');
  pointer(window, 'pointerup');
  pointer(name, 'pointerdown');
  pointer(window, 'pointermove', 40);
  pointer(window, 'pointerup', 40);
  await vi.advanceTimersByTimeAsync(510);
  expect(instances).toHaveLength(0);

  await hold(name, 'touch');
  const speech = instances.at(-1);
  expect(speech?.processLocally).toBe(true);
  expect(LocalRecognition.available).toHaveBeenLastCalledWith({
    langs: ['en-US'],
    processLocally: true,
  });
  speech?.hear('spoken');
  expect(name.value).toBe('hello there world');
  pointer(window, 'pointerup', 0, 'touch');
  await settle();
  expect(speech?.stop).toHaveBeenCalledOnce();
  expect(name.value).toBe('hello spoken world');
  expect(document.activeElement).toBe(name);
  expect(fetchMock).not.toHaveBeenCalled();

  button('Create').click();
  await settle();
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
    name: 'hello spoken world',
  });
});

it('keeps the edit draft on Escape, blur, pointer cancellation, denial and intervening edits', async () => {
  vi.useFakeTimers();
  await route({ edit: true });
  button('Edit').click();
  await settle();
  await enableName();
  const name = input('name');
  const original = name.value;
  const cancellations = [
    () =>
      name.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      ),
    () => input('notes').focus(),
    () => pointer(window, 'pointercancel'),
    () => instances.at(-1)?.onerror?.({ error: 'not-allowed' }),
  ];
  for (const cancel of cancellations) {
    name.focus();
    await hold(name);
    const speech = instances.at(-1);
    expect(speech).toBeDefined();
    speech?.hear('in progress');
    cancel();
    await settle();
    speech?.hear('late result');
    speech?.onend?.();
    pointer(window, 'pointerup');
    expect(name.value).toBe(original);
  }
  name.focus();
  await hold(name);
  const stale = instances.at(-1);
  name.value = 'owner edit';
  name.dispatchEvent(new Event('input', { bubbles: true }));
  stale?.hear('late');
  stale?.onend?.();
  expect(name.value).toBe('owner edit');
  expect(fetchMock).not.toHaveBeenCalled();
});

it('invalidates a pending hold on Escape, blur or a draft edit before recognition', async () => {
  vi.useFakeTimers();
  await route();
  await enableName();
  const name = input('name');
  const cancel = [
    () =>
      name.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      ),
    () => input('notes').focus(),
    () => {
      name.value = 'edit while holding';
      name.dispatchEvent(new Event('input', { bubbles: true }));
    },
    () => {
      name.value = 'programmatic edit while holding';
    },
  ];
  for (const interrupt of cancel) {
    name.focus();
    pointer(name, 'pointerdown');
    await vi.advanceTimersByTimeAsync(150);
    interrupt();
    await vi.advanceTimersByTimeAsync(400);
    await settle();
    expect(instances).toHaveLength(0);
    pointer(window, 'pointerup');
  }
  await hold(name);
  expect(instances).toHaveLength(1);
});

it('preserves the native click and context menu when a changed draft rejects a touch hold', async () => {
  vi.useFakeTimers();
  await route();
  await enableName();
  const name = input('name');
  name.focus();
  const click = vi.fn();
  name.addEventListener('click', click);
  pointer(name, 'pointerdown', 0, 'touch');
  name.value = 'programmatic';
  name.setSelectionRange(1, 5);
  const menu = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
  });
  name.dispatchEvent(menu);
  await vi.advanceTimersByTimeAsync(510);
  pointer(window, 'pointerup', 0, 'touch');
  const releaseClick = new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
  });
  name.dispatchEvent(releaseClick);
  expect(instances).toHaveLength(0);
  expect(menu.defaultPrevented).toBe(false);
  expect(releaseClick.defaultPrevented).toBe(false);
  expect(click).toHaveBeenCalledOnce();
  expect([name.selectionStart, name.selectionEnd]).toEqual([1, 5]);
});

it.each([
  'timeout',
  'error',
])('retires failed native capture after %s and ignores its late callbacks after restarting', async (failure) => {
  vi.useFakeTimers();
  await route();
  await enableName();
  const name = input('name');
  name.focus();
  deferNativeEnd = true;
  await hold(name);
  const stale = instances[0];
  stale.hear('old words');
  pointer(window, 'pointerup');
  expect(stale.stop).toHaveBeenCalledOnce();
  if (failure === 'timeout') await vi.advanceTimersByTimeAsync(1501);
  else stale.onerror?.({ error: 'not-allowed' });
  expect(stale.abort).toHaveBeenCalledOnce();

  name.value = 'new draft';
  name.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  name.setSelectionRange(0, 9);
  await hold(name);
  const current = instances[1];
  expect(current).toBeDefined();
  stale.hear('stale callback');
  stale.onend?.();
  await settle();
  expect(mic()?.dataset.dictationState).toBe('listening');
  expect(name.value).toBe('new draft');

  current.hear('fresh words');
  deferNativeEnd = false;
  pointer(window, 'pointerup');
  await settle();
  expect(name.value).toBe('fresh words');
  expect(fetchMock).not.toHaveBeenCalled();
});

it('keeps the field and its active capture across an equal layout reload and cancels on scope loss', async () => {
  vi.useFakeTimers();
  const data = {
    description: formDescription(),
    model: 'Customer',
    recordDictationScope: 'local-owner',
    references: {},
    referenceLinks: {},
    related: [],
    relatedReferences: {},
    record: { id: 'row-1', name: 'hello there world' },
  };
  const page = createClassComponent({
    component: EditRecord,
    target,
    props: { data } as never,
  });
  try {
    button('Edit').click();
    await settle();
    await enableName();
    const panel = disclosure();
    const name = input('name');
    name.focus();
    name.setSelectionRange(6, 11);
    await hold(name);
    const capture = instances[0];
    const checks = LocalRecognition.available.mock.calls.length;

    page.$set({
      data: {
        ...data,
        description: structuredClone(data.description),
        record: { ...data.record },
      },
    } as never);
    await settle();
    expect(input('name')).toBe(name);
    expect(disclosure()).toBe(panel);
    expect(panel?.open).toBe(true);
    expect(document.activeElement).toBe(name);
    expect([name.selectionStart, name.selectionEnd]).toEqual([6, 11]);
    expect(mic()?.dataset.dictationState).toBe('listening');
    expect(capture.abort).not.toHaveBeenCalled();
    expect(LocalRecognition.available).toHaveBeenCalledTimes(checks);

    page.$set({ data: { ...data, recordDictationScope: null } } as never);
    await settle();
    expect(input('name')).not.toBe(name);
    expect(mic()).toBeNull();
    expect(disclosure()).toBeNull();
    expect(capture.abort).toHaveBeenCalledOnce();
    capture.hear('late');
    capture.onend?.();
    expect(input('name').value).toBe(data.record.name);
  } finally {
    page.$destroy();
  }
});

it('drops late speech after a programmatic value update or a route change', async () => {
  vi.useFakeTimers();
  await route();
  await enableName();
  const name = input('name');
  name.focus();
  await hold(name);
  const beforeEdit = instances.at(-1);
  name.value = 'new programmatic value';
  beforeEdit?.hear('old speech');
  pointer(window, 'pointerup');
  await settle();
  expect(name.value).toBe('new programmatic value');

  await hold(name);
  const leaving = instances.at(-1);
  await route({ edit: true });
  expect(leaving?.abort).toHaveBeenCalledOnce();
  leaving?.hear('late speech');
  leaving?.onend?.();
  button('Edit').click();
  await settle();
  expect(input('name').value).toBe('hello there world');
  expect(fetchMock).not.toHaveBeenCalled();
});

it('leaves typing available on unsupported browsers and installs only on explicit click', async () => {
  available = 'unexpected';
  await route();
  expect(disclosure()).toBeNull();
  expect(input('name').disabled).toBe(false);
  expect(LocalRecognition.install).not.toHaveBeenCalled();
  expect(instances).toHaveLength(0);

  available = 'downloadable';
  await route();
  expect(mic()).toBeNull();
  expect(LocalRecognition.install).not.toHaveBeenCalled();
  button('Download on-device speech pack (en-US)').click();
  await settle();
  expect(LocalRecognition.install).toHaveBeenCalledExactlyOnceWith({
    langs: ['en-US'],
    processLocally: true,
  });
  expect(mic()).toBeNull();
  expect(instances).toHaveLength(0);
  await enableName();
  expect(mic()).not.toBeNull();

  // A stale availability response at render time cannot authorize capture.
  available = 'unavailable';
  mic()?.click();
  await settle();
  expect(instances).toHaveLength(0);
  expect(fetchMock).not.toHaveBeenCalled();
});
