/**
 * Run after workspace build:
 * hv-heavy -- pnpm --filter @happyvertical/smrt-template-sveltekit exec playwright test e2e/languages.spec.ts
 * The existing referenceApp fixture copies this checkout's template, links local
 * workspace packages, builds/migrates a fresh SQLite app and stops it at teardown.
 * No Docker, external API, translation model or hosted service is involved.
 */
import { expect, test } from './fixtures.js';

test('serves Spanish first HTML, hydrates it, switches and persists on reload', async ({ referenceApp, request, ownerPage }) => {
  const [spanish, english] = await Promise.all([
    request.get(referenceApp.baseURL + '/', { headers: { 'accept-language': 'es-MX, en;q=0.5' } }),
    request.get(referenceApp.baseURL + '/', { headers: { 'accept-language': 'en' } }),
  ]);
  expect(spanish.ok()).toBe(true);
  const spanishHtml = await spanish.text();
  expect(spanishHtml).toContain('<html lang="es" dir="ltr">');
  expect(spanishHtml).toContain('Configuración');
  expect(spanishHtml).toContain('Todavía no hay nada aquí');
  expect(spanishHtml).toContain('aria-label="Idioma"');
  expect(await english.text()).toContain('<html lang="en" dir="ltr">');

  const hydrationErrors: string[] = [];
  const networkFailures: string[] = [];
  const fontResponses = new Map<string, number>();
  ownerPage.on('response', (response) => { const name = new URL(response.url()).pathname.split('/').at(-1); if (name === 'inter-latin.woff2' || name === 'space-grotesk-latin.woff2') fontResponses.set(name, response.status()); });
  ownerPage.on('response', (response) => { if (response.status() >= 400) networkFailures.push(`${response.status()} ${new URL(response.url()).pathname}`); });
  ownerPage.on('console', (message) => { if (message.type() === 'error' || message.text().includes('hydration_mismatch')) hydrationErrors.push(message.text()); });
  await ownerPage.goto('/?lang=es-MX');
  await expect(ownerPage.locator('html')).toHaveAttribute('lang', 'es');
  await expect(ownerPage.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(ownerPage.getByRole('combobox', { name: 'Idioma', exact: true })).toHaveValue('es');
  await expect(ownerPage.getByRole('heading', { name: 'Inicio', exact: true })).toBeVisible();
  await ownerPage.getByRole('combobox', { name: 'Idioma', exact: true }).selectOption('en');
  await ownerPage.getByRole('button', { name: 'Cambiar idioma', exact: true }).click();
  await expect(ownerPage.locator('html')).toHaveAttribute('lang', 'en');
  await expect(ownerPage.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await ownerPage.reload();
  await expect(ownerPage.getByRole('combobox', { name: 'Language', exact: true })).toHaveValue('en');
  const cookie = (await ownerPage.context().cookies()).find((item) => item.name === 'smrt-locale');
  expect(cookie).toMatchObject({ value: 'en', path: '/', httpOnly: true, sameSite: 'Lax' });
  expect(hydrationErrors, networkFailures.join('; ')).toEqual([]);
  expect(fontResponses.get('inter-latin.woff2')).toBe(200);
  expect(fontResponses.get('space-grotesk-latin.woff2')).toBe(200);
});

test('opens the reusable inventory before lazy routes and applies then resets app/workspace wording', async ({ ownerPage, referenceApp }) => {
  await ownerPage.goto('/settings/languages?locale=es&scope=app');
  await expect(ownerPage.getByRole('heading', { name: 'ui.shell_settings.appearance', exact: true })).toBeVisible();
  async function change(scope: string, operation: string, template?: string) {
    const response = await ownerPage.request.post(`/settings/languages${scope}`, {
      headers: { origin: referenceApp.baseURL },
      data: { operation, key: 'app.home.empty', locale: 'es', template },
    });
    expect(response.status()).toBe(204);
  }
  try {
    await change('?scope=app', 'save', 'Texto de toda la aplicación');
    await ownerPage.goto('/?lang=es');
    await expect(ownerPage.getByText('Texto de toda la aplicación', { exact: true })).toBeVisible();
    await change('', 'save', 'Texto de este espacio de trabajo');
    await ownerPage.reload();
    await expect(ownerPage.getByText('Texto de este espacio de trabajo', { exact: true })).toBeVisible();
    await change('', 'reset');
    await ownerPage.reload();
    await expect(ownerPage.getByText('Texto de toda la aplicación', { exact: true })).toBeVisible();
    await change('?scope=app', 'reset');
    await ownerPage.reload();
    await expect(ownerPage.getByText('Todavía no hay nada aquí', { exact: true })).toBeVisible();
  } finally {
    await change('', 'reset');
    await change('?scope=app', 'reset');
  }
});
