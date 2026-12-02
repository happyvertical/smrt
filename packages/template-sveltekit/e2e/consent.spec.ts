/**
 * The consent boundary.
 *
 * Write, external, and destructive operations exist in the generated surface,
 * but a browser page does not get to run them just because a model asked. The
 * template's Provider declares a read-only exposure policy, so those tools are
 * never registered in the first place — and this harness has no confirmation
 * path at all, so nothing here could approve one on the user's behalf.
 * The root-owned locale preference tool separately opts into the write bucket;
 * its normalized hints remain non-read/destructive and grant no domain action.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from './fixtures.js';
import {
  LOCALE_PREFERENCE_ANNOTATIONS,
  LOCALE_PREFERENCE_SCHEMA,
  LOCALE_PREFERENCE_TOOL_NAME,
} from './support/localeToolContract.js';
import {
  type ExpectedInventory,
  resolveExpectedInventory,
} from './support/parityInventory.js';

test.describe.configure({ mode: 'serial' });

test('keeps non-read effects behind their declared consent boundary', async ({
  referenceApp,
  ownerPage,
}) => {
  const captureRoot = mkdtempSync(join(referenceApp.temporaryRoot, 'consent-'));
  let expected: ExpectedInventory;
  try {
    expected = await resolveExpectedInventory(captureRoot);
  } finally {
    rmSync(captureRoot, { recursive: true, force: true });
  }
  // The reference workload declares write and destructive actions; a run
  // where it declared none would prove nothing about the boundary.
  expect(expected.consentGatedDomainToolNames.length).toBeGreaterThan(0);

  await ownerPage.goto('/?lang=en', { waitUntil: 'networkidle' });
  const registered = await ownerPage.evaluate(() =>
    window.__m5ModelContext!.registrations().map((entry) => entry.name),
  );

  for (const name of expected.consentGatedDomainToolNames) {
    expect(registered).not.toContain(name);
  }

  const live = await ownerPage.evaluate(() => window.__m5ModelContext!.live());
  const expectedNames = [
    ...expected.exposedDomainToolNames,
    expected.operationalDiagnosticToolName,
    LOCALE_PREFERENCE_TOOL_NAME,
  ].sort();
  const names = live.map((entry) => entry.name).sort();
  expect(names).toEqual(expectedNames);
  expect(new Set(names).size).toBe(names.length);
  const localeTools = live.filter(
    (entry) => entry.name === LOCALE_PREFERENCE_TOOL_NAME,
  );
  expect(localeTools).toHaveLength(1);
  expect(localeTools[0]!.inputSchema).toEqual(LOCALE_PREFERENCE_SCHEMA);
  expect(localeTools[0]!.annotations).toEqual(LOCALE_PREFERENCE_ANNOTATIONS);

  // Only the explicitly page-owned locale write is outside the Provider's
  // generated-read inventory. Every other live registration stays read-only.
  for (const entry of live.filter(
    (tool) => tool.name !== LOCALE_PREFERENCE_TOOL_NAME,
  )) {
    expect(entry.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
    });
  }

  await expect(
    ownerPage.getByRole('heading', { name: 'Home', exact: true }),
  ).toBeVisible();
  await expect(
    ownerPage.getByRole('combobox', { name: 'Language', exact: true }),
  ).toHaveValue('en');
  const domainState = async () => {
    const notes = await ownerPage.request.get('/api/notes');
    expect(notes.status()).toBe(200);
    const preferences = await Promise.all(
      ['tenant', 'app'].map(async (scope) => {
        const response = await ownerPage.request.get(
          `/api/settings/languages?scope=${scope}&locale=en`,
        );
        expect(response.status()).toBe(200);
        return (await response.json()).preferences;
      }),
    );
    return { notes: await notes.json(), preferences };
  };
  const before = await domainState();
  const [request, result] = await Promise.all([
    ownerPage.waitForRequest((candidate) =>
      candidate.method() === 'POST' &&
      new URL(candidate.url()).pathname === '/language',
    ),
    ownerPage.evaluate(
      (name) => window.__m5ModelContext!.execute(name, { locale: 'es' }),
      LOCALE_PREFERENCE_TOOL_NAME,
    ),
  ]);
  expect(request.postDataJSON()).toEqual({ locale: 'es' });
  expect(JSON.parse(result)).toEqual({ locale: 'es' });
  await expect(ownerPage.locator('html')).toHaveAttribute('lang', 'es');
  await expect(
    ownerPage.getByRole('heading', { name: 'Inicio', exact: true }),
  ).toBeVisible();
  await expect(
    ownerPage.getByRole('combobox', { name: 'Idioma', exact: true }),
  ).toHaveValue('es');
  expect(new URL(ownerPage.url()).searchParams.has('lang')).toBe(false);
  expect(
    (await ownerPage.context().cookies()).find((cookie) => cookie.name === 'smrt-locale'),
  ).toMatchObject({ value: 'es', httpOnly: true, sameSite: 'Lax' });

  await ownerPage.getByRole('link', { name: /Configuración/ }).first().click();
  await expect(ownerPage).toHaveURL(/\/settings$/);
  await expect(ownerPage.locator('html')).toHaveAttribute('lang', 'es');
  const afterNavigation = await ownerPage.evaluate(() => ({
    live: window.__m5ModelContext!.live(),
    history: window.__m5ModelContext!.registrations().map((entry) => entry.name),
    confirmations: window.__m5ModelContext!.confirmations,
  }));
  const afterNames = afterNavigation.live.map((entry) => entry.name).sort();
  expect(afterNames).toEqual(expectedNames);
  expect(new Set(afterNames).size).toBe(afterNames.length);
  expect(
    afterNames.filter((name) => name === LOCALE_PREFERENCE_TOOL_NAME),
  ).toHaveLength(1);
  for (const entry of afterNavigation.live.filter(
    (tool) => tool.name !== LOCALE_PREFERENCE_TOOL_NAME,
  )) {
    expect(entry.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
    });
  }
  for (const name of expected.consentGatedDomainToolNames) {
    expect(afterNavigation.history).not.toContain(name);
  }
  expect(afterNavigation.confirmations).toBe(0);
  expect(await domainState()).toEqual(before);
});

test("the harness never self-confirms on the user's behalf", async ({
  ownerPage,
  referenceApp,
}) => {
  const captureRoot = mkdtempSync(
    join(referenceApp.temporaryRoot, 'no-confirm-'),
  );
  let expected: ExpectedInventory;
  try {
    expected = await resolveExpectedInventory(captureRoot);
  } finally {
    rmSync(captureRoot, { recursive: true, force: true });
  }
  // Taken from the canonical #2578 surface, never written as a literal: a
  // hardcoded name that the generator does not produce would make the
  // assertion below self-satisfying.
  const gated = [...expected.consentGatedDomainToolNames];
  expect(gated.length).toBeGreaterThan(0);

  await ownerPage.goto('/', { waitUntil: 'networkidle' });

  // Assert absence before trying every canonical generated mutation, so an
  // unexpected registration cannot mutate even this test application's data.
  const liveNames = await ownerPage.evaluate(() =>
    window.__m5ModelContext!.live().map((entry) => entry.name),
  );
  for (const name of gated) expect(liveNames).not.toContain(name);
  const attempts = await ownerPage.evaluate(async (names) => {
    const results: { name: string; message: string }[] = [];
    for (const name of names) {
      try {
        await window.__m5ModelContext!.execute(name);
        results.push({ name, message: 'executed' });
      } catch (error) {
        results.push({ name, message: (error as Error).message });
      }
    }
    return results;
  }, gated);
  expect(attempts.map((attempt) => attempt.name)).toEqual(gated);
  for (const attempt of attempts) {
    expect(attempt.message, attempt.name).toContain('No live WebMCP tool');
  }

  // The boundary counts confirmations and has never issued one. If a future
  // change taught the harness to approve anything, this would move.
  expect(
    await ownerPage.evaluate(() => window.__m5ModelContext!.confirmations),
  ).toBe(0);

  // The boundary itself offers no approval affordance. A host that could be
  // asked to confirm would be a host that could be asked by the page.
  const affordances = await ownerPage.evaluate(() =>
    Object.keys(
      (document as unknown as { modelContext: object }).modelContext,
    ),
  );
  expect(affordances).toEqual(['registerTool']);
});
