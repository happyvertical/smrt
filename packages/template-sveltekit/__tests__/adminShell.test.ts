import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { messageCatalog } from '../src/i18n/catalog.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const routesDir = join(__dirname, '..', 'template', 'src', 'routes');
const read = (path: string) => readFileSync(join(routesDir, path), 'utf8');

/**
 * The shell, owner setup form, and settings page are shipped by
 * `@happyvertical/smrt-svelte/app` (#3374) and tested there; their rendering
 * is proven end to end by the M5 browser gate. These cases pin the app-owned
 * inputs the template passes.
 */
describe('application shell', () => {
  const layout = read('+layout.svelte');

  it('uses the shipped AppShell with app-owned navigation only', () => {
    expect(layout).toContain(
      "import { AppShell } from '@happyvertical/smrt-svelte/app'",
    );
    expect(layout).toContain('const nav: ShellNavItem[]');
    expect(layout).toContain('{nav}');
    expect(layout).toContain('currentHref={page.url.pathname}');
    expect(layout).not.toContain('tenantNavFromManifest');
    // Provider, ThemeProvider, theme CSS, and AdminShell come from AppShell.
    expect(layout).not.toMatch(/<(Provider|ThemeProvider|AdminShell)\b/);
  });

  it('drops dead AppShell props and gives nav items icons', () => {
    expect(layout).not.toContain('subtitle=');
    expect(layout).not.toContain('tenantLabel');
    expect(layout).not.toContain('appPanelDocs');
    expect(layout).toContain("icon: 'settings'");
  });

  it('registers diagnostics only for a signed-in session and generated tools read-only', () => {
    expect(layout).toContain(
      'runtimeDiagnostics={data.session.authenticated}',
    );
    expect(layout).toContain("effects: ['read'] as const");
    expect(layout).toContain("'modelContext' in document");
  });

  it('wires the account menu, sign-out, phone tab bar and chrome-free setup', () => {
    expect(layout).toContain('header={false}');
    expect(layout).toContain('accountMenu={{ compact: true, theme: true }}');
    expect(layout).toContain('user={data.session.user}');
    expect(layout).toContain('onSignOut={signOut}');
    expect(layout).toContain("import { signOut } from '#lib/sign-out.js'");
    expect(layout).toContain('phoneTabBar');
    expect(layout).toContain("chrome={!page.route.id?.startsWith('/setup')}");
    expect(layout).not.toContain('TODO(');
    expect(read('settings/[section=settingsSection]/+page.svelte')).toContain(
      'onSignOut={signOut}',
    );
    expect(read('../lib/sign-out.ts')).toContain('@happyvertical/smrt-template-sveltekit/host/sveltekit-client');
    const client = readFileSync(join(__dirname, '..', 'host', 'sveltekit-client.ts'), 'utf8');
    expect(client).toContain("method: 'POST'");
    expect(read('sign-out/+server.ts')).toContain(
      'export const POST = createSignOutHandler(runtime)',
    );
    expect(client).toContain('if (!response.ok)');
  });

  it('mounts the shipped owner setup form over the runtime action', () => {
    const setup = read('setup/+page.svelte');
    expect(setup).toContain('<OwnerSetupForm {data} {form} {enhance}');
    expect(setup).toMatch(
      /title=\{shellT\(ShellM\[['"]template_sveltekit\.brand\.application_title['"]\]\)\}/,
    );
    for (const [locale, template] of [['en', 's-m-r-t app'], ['es', 'Aplicación s-m-r-t']]) {
      expect(messageCatalog.messages).toContainEqual(expect.objectContaining({
        key: 'template_sveltekit.brand.application_title', locale, template,
      }));
    }
    expect(read('setup/+page.server.ts')).toContain(
      'createOwnerSetupPage(runtime',
    );
  });

  it('mounts the shipped settings page inside the shell', () => {
    expect(read('settings/+page.svelte')).toContain(
      '<ShellSettingsPage basePath="/settings"',
    );
    const section = read('settings/[section=settingsSection]/+page.svelte');
    expect(section).toContain('<ShellSettingsPage');
    expect(section).toContain('section={page.params.section');
    expect(read('../params.ts')).toContain(
      'isShellSettingsSection',
    );
  });
});

describe('document head', () => {
  const html = read('../app.html');

  it('declares safe-area, color scheme, theme colors and an SVG icon', () => {
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('name="color-scheme" content="light dark"');
    expect(html).toContain('(prefers-color-scheme: light)');
    expect(html).toContain('(prefers-color-scheme: dark)');
    expect(html).toContain('rel="icon" type="image/svg+xml"');
    expect(read('../../static/favicon.svg')).toContain('currentColor');
  });
});
