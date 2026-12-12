import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import FilePicker from './FilePicker.svelte';

let picker: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (picker) await unmount(picker);
  picker = undefined;
  document.body.replaceChildren();
});

function chooseFile(input: HTMLInputElement, ...files: File[]) {
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

it('emits chosen or dropped files and clears the input for reselection', async () => {
  const onFiles = vi.fn();
  picker = mount(FilePicker, {
    target: document.body,
    props: {
      dropzone: true,
      resetOnSelect: true,
      description: 'Choose or drop a file',
      dragDescription: 'Drop it here',
      onchangefiles: onFiles,
    },
  });
  const input = document.querySelector('input')!;
  const dropzone = input.closest('label')!;
  const reset = vi.spyOn(input, 'value', 'set');
  const file = new File(['x'], 'test.txt');
  chooseFile(input, file);
  chooseFile(input, file);
  expect(reset).toHaveBeenCalledTimes(2);
  expect(reset).toHaveBeenLastCalledWith('');

  dropzone.dispatchEvent(new Event('dragover', { cancelable: true }));
  await tick();
  expect(dropzone.textContent).toContain('Drop it here');
  const drop = new Event('drop', { cancelable: true });
  Object.defineProperty(drop, 'dataTransfer', { value: { files: [file] } });
  dropzone.dispatchEvent(drop);
  await tick();
  expect(drop.defaultPrevented).toBe(true);
  expect(onFiles.mock.calls).toEqual([[[file]], [[file]], [[file]]]);
  expect(dropzone.textContent).toContain('Choose or drop a file');
});

it('retains the selected file count by default', async () => {
  const onFiles = vi.fn();
  picker = mount(FilePicker, {
    target: document.body,
    props: { multiple: true, onchangefiles: onFiles },
  });
  const input = document.querySelector('input')!;
  const reset = vi.spyOn(input, 'value', 'set');
  const files = [new File(['x'], 'one.txt'), new File(['y'], 'two.txt')];
  chooseFile(input, ...files);
  await tick();
  expect(reset).not.toHaveBeenCalled();
  expect(onFiles).toHaveBeenCalledExactlyOnceWith(files);
  expect(document.body.textContent).toContain('2 files selected');
});
