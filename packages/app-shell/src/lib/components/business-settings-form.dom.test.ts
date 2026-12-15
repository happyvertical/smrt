import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, mount, tick, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';
import Harness from '../../i18n/__tests__/AcceptedFindingsHarness.svelte';
import { messageCatalog } from '../../i18n/catalog.js';
import BusinessSettingsForm from './BusinessSettingsForm.svelte';

it('requires separate opt-in and confirmation and preserves confirmed values', async () => {
  const target = document.createElement('div');
  document.body.append(target);
  const onsubmit = vi.fn();
  const locale = 'es';
  const store = createI18nContext({
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map(({ key, template }) => [key, template]),
    ),
  });
  const instance = mount(Harness, {
    target,
    props: {
      store,
      component: BusinessSettingsForm as unknown as Component<
        Record<string, unknown>
      >,
      viewProps: {
        values: { organizationAddress: 'Confirmed address' },
        required: ['organizationName', 'organizationAddress'],
        suggestions: [
          {
            key: 'organizationName',
            value: '山川農園',
            sheet: 'Business setup',
            cell: 'B1',
          },
          {
            key: 'organizationAddress',
            value: 'Unconfirmed address',
            sheet: 'Business setup',
            cell: 'B2',
          },
        ],
        onsubmit,
      },
    },
  });
  try {
    await tick();
    const name = target.querySelector<HTMLInputElement>(
      'input[name="organizationName"]',
    );
    const address = target.querySelector<HTMLTextAreaElement>(
      'textarea[name="organizationAddress"]',
    );
    const use = target.querySelector<HTMLButtonElement>(
      'button[type="button"]',
    );
    expect(name?.value).toBe('');
    expect(address?.value).toBe('Confirmed address');
    expect(target.textContent).toContain('山川農園 (Business setup, B1)');
    expect(target.textContent).toContain('Confirmado anteriormente');
    expect(target.textContent).not.toContain('Unconfirmed address');
    expect(use?.textContent).toContain('Usar la sugerencia');
    use?.click();
    await tick();
    expect(name?.value).toBe('山川農園');
    expect(onsubmit).not.toHaveBeenCalled();
    target
      .querySelector('form')
      ?.dispatchEvent(
        new SubmitEvent('submit', { bubbles: true, cancelable: true }),
      );
    expect(onsubmit).toHaveBeenCalledExactlyOnceWith({
      organizationName: '山川農園',
    });
  } finally {
    await unmount(instance);
    target.remove();
  }
});
