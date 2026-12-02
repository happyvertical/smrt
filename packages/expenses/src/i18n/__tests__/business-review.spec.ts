import { flushSync, mount, tick, unmount } from 'svelte';
import { expect, it } from 'vitest';
import { messageCatalog } from '../catalog.js';
import Harness from './BusinessReviewHarness.svelte';

const key =
  'expenses.expense_workflow_preview.example_server_rejection_a_receipt_is_required_by_this_applicatio';
const switchLocale = async () => {
  document.querySelector<HTMLButtonElement>('[data-switch]')?.click();
  await tick();
};
it('re-renders owned expense rejection through en/es/en without losing draft or request values', async () => {
  const app = mount(Harness, { target: document.body });
  try {
    flushSync();
    const input = document.querySelector<HTMLTextAreaElement>(
      'textarea[name="description"]',
    );
    expect(input).toBeTruthy();
    if (input) input.value = 'Caller draft / raw_KEY';
    document
      .querySelector('form')
      ?.dispatchEvent(
        new SubmitEvent('submit', { bubbles: true, cancelable: true }),
      );
    await tick();
    for (const locale of ['en', 'es', 'en']) {
      expect(document.querySelector('[role="alert"]')?.textContent).toBe(
        messageCatalog.messages.find(
          (m) => m.locale === locale && m.key === key,
        )?.template,
      );
      expect(
        document.querySelector<HTMLTextAreaElement>(
          'textarea[name="description"]',
        )?.value,
      ).toBe('Caller draft / raw_KEY');
      expect(
        document.querySelector<HTMLInputElement>('input[name="requestId"]')
          ?.value,
      ).toBe('demo-expense-request');
      await switchLocale();
    }
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});
it.each([
  'Caller custom rejection / raw_KEY',
  key,
])('keeps host-returned form text literal: %s', async (hostMessage) => {
  const app = mount(Harness, { target: document.body, props: { hostMessage } });
  try {
    flushSync();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      hostMessage,
    );
    await switchLocale();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      hostMessage,
    );
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});
