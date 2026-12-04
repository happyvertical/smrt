import { type ComponentProps, flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import type { SocialAccountSettingsItem } from '../../svelte/types.js';
import { messageCatalog } from '../catalog.js';
import Harness from './Round17Harness.svelte';

const account = Object.freeze({
  id: 'id-raw',
  name: 'Host account',
  platform: 'youtube',
  platformUsername: 'Host_Handle',
  platformUrl: 'https://example.test/host',
  status: 'connected',
  isActive: true,
  publishMode: 'public',
  publicPublishingAllowed: false,
} satisfies SocialAccountSettingsItem);

function snapshot(overrides: Record<string, string> = {}) {
  return {
    locale: 'es',
    messages: {
      ...Object.fromEntries(
        messageCatalog.messages
          .filter((message) => message.locale === 'es')
          .map(({ key, template }) => [key, template]),
      ),
      ...overrides,
    },
  };
}

let app: ReturnType<typeof mount> | undefined;
function render(props: ComponentProps<typeof Harness>) {
  app = mount(Harness, { target: document.body, props });
  flushSync();
}
afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  document.body.replaceChildren();
});

it('renders a usable Spanish settings view and literal account data for a malformed locale', async () => {
  const onTest = vi.fn();
  render({
    snapshot: { ...snapshot(), locale: 'es_ES' },
    settings: { accounts: [account], onTest },
  });
  expect(document.querySelector('h2')?.textContent).toBe('Cuentas sociales');
  expect(document.querySelector('header p')?.textContent?.trim()).toBe(
    '1 cuenta configurada',
  );
  expect(document.querySelector('h3')?.textContent).toBe(account.name);
  expect(document.body.textContent).toContain('@Host_Handle');
  expect(document.querySelector('a')?.getAttribute('href')).toBe(
    account.platformUrl,
  );
  const test = [...document.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Probar',
  );
  expect(test).toBeDefined();
  test?.click();
  await tick();
  expect(onTest).toHaveBeenCalledExactlyOnceWith(account);
  expect(onTest.mock.calls[0]?.[0]).toBe(account);
});

it('lets policy overrides move mode and literal permissions before their labels', async () => {
  const permissions = ['SCOPE:Write', 'social.ui.value_public'];
  const onChangePublishPolicy = vi.fn();
  const blocked = Object.freeze({
    ...account,
    missingPermissions: permissions,
  });
  const allowed = Object.freeze({
    ...account,
    id: 'allowed',
    name: 'Allowed by host',
    publicPublishingAllowed: true,
  });
  render({
    snapshot: snapshot({
      'social.account_settings.mode_summary': '{mode}: modo activo',
      'social.account_settings.blocked_mode_summary':
        '{mode}: bloqueado por el host',
      'social.account_settings.missing_permissions':
        '{permissions}: permisos necesarios',
    }),
    settings: { accounts: [blocked, allowed], onChangePublishPolicy },
  });
  const rows = [...document.querySelectorAll('article')];
  const messages = (row: Element | undefined) =>
    [...(row?.querySelectorAll('p') ?? [])].map((message) =>
      message.textContent?.trim(),
    );
  expect(messages(rows[0])).toContain('Público: bloqueado por el host');
  expect(messages(rows[0])).toContain(
    'SCOPE:Write, social.ui.value_public: permisos necesarios',
  );
  expect(messages(rows[1])).toContain('Público: modo activo');
  expect(onChangePublishPolicy).not.toHaveBeenCalled();
  expect(blocked.missingPermissions).toBe(permissions);
  expect(blocked.publicPublishingAllowed).toBe(false);

  rows[0]?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click();
  await tick();
  const confirmation = document.querySelector('[role="alertdialog"]');
  expect(confirmation?.getAttribute('aria-label')).toBe(
    'Confirmar publicaciones públicas',
  );
  expect(onChangePublishPolicy).not.toHaveBeenCalled();
  const confirm = [...(confirmation?.querySelectorAll('button') ?? [])].find(
    (button) =>
      button.textContent?.trim() === 'Permitir publicaciones públicas',
  );
  expect(confirm).toBeDefined();
  confirm?.click();
  await tick();
  expect(onChangePublishPolicy).toHaveBeenCalledExactlyOnceWith(
    blocked,
    { publicPublishingAllowed: true },
    { confirmPublic: true },
  );
  expect(onChangePublishPolicy.mock.calls[0]?.[0]).toBe(blocked);
  expect(blocked.publicPublishingAllowed).toBe(false);
});
