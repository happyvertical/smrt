import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { InferenceSettingsPageData } from '@happyvertical/smrt-inference/server';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { createInferenceSettingsPage } from '../template/src/lib/server/inference-settings-page.js';
import { messageCatalog } from '../src/i18n/catalog.js';

// The runtime is built from app config at import; the action refuses before
// it would ever be touched.
vi.mock('../template/src/lib/server/smrt', () => ({
  runtime: {
    database: () => Promise.reject(new Error('no database in this test')),
    classOptions: () => ({}),
    secretMasterKey: () => Promise.resolve(null),
  },
}));

const here = dirname(fileURLToPath(import.meta.url));
const route = join(
  here,
  '..',
  'template',
  'src',
  'routes',
  'settings',
  'inference',
);

function locals(permissions: string[]) {
  return {
    user: { id: 'user-1' },
    tenantId: 'tenant-1',
    permissions,
    i18n: { locale: 'en', messages: {} },
  };
}

describe('Inference settings saveKey action', () => {
  it('preserves the load data shape for generated SvelteKit page types', () => {
    // The assistant settings ride along beside the controller's data; the
    // controller's own shape is unchanged.
    expectTypeOf<Omit<Awaited<ReturnType<ReturnType<typeof createInferenceSettingsPage>['load']>>, 'assistant'>>()
      .toEqualTypeOf<InferenceSettingsPageData>();
  });
  it('refuses a member without the customize permission before reading the key', async () => {
    const { actions } = await import(
      '../template/src/routes/settings/inference/+page.server.js'
    );
    const request = new Request('http://localhost/?/saveKey', {
      method: 'POST',
      // Unread: a refusal must not parse the key out of the body.
      body: 'not a form',
    });
    const result = (await actions.saveKey({
      request,
      locals: locals([]),
    } as never)) as { status: number; data: { error: string } };
    expect(result.status).toBe(403);
    expect(result.data.error).not.toMatch(/key/i);
    expect(request.bodyUsed).toBe(false);
  });

  it('is wired to the panel and reports the stored state, never a key', () => {
    const mount = readFileSync(join(route, '+page.server.ts'), 'utf8');
    expect(mount).toContain('createInferenceSettingsPage(inferenceSettingsController())');
    const server = readFileSync(join(here, '..', 'template/src/lib/server/inference-settings-page.ts'), 'utf8');
    expect(server).toContain('saveKey: async');
    // The load and the write both go through smrt-inference's controller,
    // which reads `keySet` from the resolver's redacted state.
    expect(server).toMatch(/\.load\(\s*session/);
    expect(server).toContain('controller.saveKey(session');
    expect(server).not.toContain('keySet: false');
    expect(readFileSync(join(route, '+page.svelte'), 'utf8')).toContain('InferenceSettingsPage {data}');
    const page = readFileSync(join(here, '..', 'template/src/lib/components/InferenceSettingsPage.svelte'), 'utf8');
    expect(page).toMatch(/<title>\{shellT\(ShellM\[['"]template_sveltekit\.inference_settings_page\.assistant_settings['"]\]\)\}<\/title>/);
    expect(page).toContain('<ShellSettingsPage basePath="/settings"');
    expect(page).toMatch(/title=\{shellT\(ShellM\[['"]template_sveltekit\.inference_settings_page\.assistant['"]\]\)\}/);
    for (const [key, english, spanish] of [
      ['template_sveltekit.inference_settings_page.assistant_settings', 'Assistant · Settings', 'Asistente · Configuración'],
      ['template_sveltekit.inference_settings_page.assistant', 'Assistant', 'Asistente'],
    ]) {
      for (const [locale, template] of [['en', english], ['es', spanish]]) {
        expect(messageCatalog.messages).toContainEqual(expect.objectContaining({key, locale, template}));
      }
    }
    expect(page).toContain("save('saveKey', service.withKey(");
    expect(page).toContain('data.canEdit');
  });
});
