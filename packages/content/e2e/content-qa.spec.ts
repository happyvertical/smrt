import { expect, test } from './fixtures.js';
import type { Page } from '@playwright/test';

function uniqueSlug(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function trackPageErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
  });
  return errors;
}

test('content API denies an anonymous browser context', async ({ request }) => {
  const response = await request.get('/api/v1/contents');

  expect(response.status()).toBe(401);
});

test('authenticated user without grants cannot read or persist content', async ({
  browser,
  baseURL,
  page,
  unprivilegedSessionToken,
}) => {
  const context = await browser.newContext({ baseURL });
  try {
    await context.addCookies([
      {
        name: 'sid',
        value: unprivilegedSessionToken,
        url: baseURL!,
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
    const refused = await context.request.get('/api/v1/contents');
    expect(refused.status()).toBe(403);
    const before = await page.request.get('/api/v1/contents');
    expect(before.status()).toBe(200);
    const original = await before.json();
    const title = uniqueSlug('denied-write');
    const denied = await context.request.post('/api/v1/contents', {
      data: { type: 'article', title, slug: title, status: 'draft' },
    });
    expect(denied.status()).toBe(403);
    const after = await page.request.get('/api/v1/contents');
    expect(after.status()).toBe(200);
    expect(await after.json()).toEqual(original);
  } finally {
    await context.close();
  }
});

test('root playground route renders the shared content previews', async ({
  page,
}) => {
  const pageErrors = trackPageErrors(page);

  await page.goto('/');

  await expect(
    page.getByRole('heading', { name: 'Content Playground' }),
  ).toBeVisible();
  await expect(page.getByText('Reference package previews for')).toBeVisible();
  await expect(
    page.locator(
      'button[data-playground-entry="@happyvertical/smrt-content:article-card"]',
    ),
  ).toBeVisible();
  await expect(
    page.locator(
      'button[data-playground-entry="@happyvertical/smrt-content:content-editor"]',
    ),
  ).toBeVisible();
  await expect(
    page.locator(
      'button[data-playground-entry="@happyvertical/smrt-content:governance-manager"]',
    ),
  ).toBeVisible();
  await expect(page.locator('[data-hydrated="true"]')).toBeVisible();

  await page
    .locator(
      'button[data-playground-entry="@happyvertical/smrt-content:content-editor"]',
    )
    .click();
  await expect(page.getByRole('heading', { name: 'Content Editor' })).toBeVisible();

  await page
    .locator(
      'button[data-playground-entry="@happyvertical/smrt-content:governance-manager"]',
    )
    .click();
  await expect(
    page.getByRole('heading', { name: 'Governance Manager' }),
  ).toBeVisible();
  await expect(page.getByText('Uses an in-memory governance client')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Content Governance' })).toBeVisible();
  await expect(page.getByText('Facts review')).toBeVisible();

  expect(pageErrors).toEqual([]);
});

test('workspace route supports governed editing and published article viewing', async ({
  page,
}) => {
  const pageErrors = trackPageErrors(page);
  const articleTitle = `Governed browser article ${uniqueSlug('workspace')}`;

  await page.goto('/workspace');

  await expect(
    page.getByRole('heading', { name: 'Content workspace', exact: true }),
  ).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Content navigation' });
  await expect(nav.getByRole('link', { name: 'Workspace' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Governance' })).toBeVisible();
  await expect(
    nav.getByRole('link', { name: 'Contributions' }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Create governed article' }).click();

  await page.locator('input.document-title-input').fill(articleTitle);
  await page
    .locator('[contenteditable="true"]')
    .fill('This governed article was created by the Playwright browser suite.');
  await page
    .getByLabel('Description', { exact: true })
    .fill('Browser-created governed content for QA coverage.');
  await page.getByLabel('Status').selectOption('published');

  const created = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url().endsWith('/api/v1/contents'),
  );
  await page.getByRole('button', { name: 'Update Content' }).click();
  expect((await created).status()).toBe(201);

  await page.getByPlaceholder('Search contents...').fill(articleTitle);
  await expect(page.getByText(articleTitle)).toBeVisible();
  await page.getByRole('link', { name: 'View Article' }).click();

  await expect(
    page.getByRole('heading', { name: articleTitle }),
  ).toBeVisible();
  await expect(page.getByText('How this article was made')).toBeVisible();
  await expect(page.getByText('Back to content workspace')).toBeVisible();

  await page.getByRole('link', { name: 'Back to content workspace' }).click();
  await expect(
    page.getByRole('heading', { name: 'Content workspace', exact: true }),
  ).toBeVisible();
  await nav.getByRole('link', { name: 'Governance' }).click();
  await expect(
    page.getByRole('heading', { name: 'Governance rules' }),
  ).toBeVisible();

  expect(pageErrors).toEqual([]);
});

test('governance admin persists policy, profile, and assignment overrides', async ({
  page,
}) => {
  const pageErrors = trackPageErrors(page);
  const slug = uniqueSlug('governance');
  const policyKey = `${slug}-policy`;
  const policyLabel = `Policy ${slug}`;
  const profileKey = `${slug}-profile`;
  const profileLabel = `Profile ${slug}`;
  const assignmentLabel = `Assignment ${slug}`;
  const assignmentType = `${slug}-content`;

  await page.goto('/governance');

  await expect(
    page.getByRole('heading', { name: 'Governance rules' }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Add policy' }).click();
  await page.getByLabel('Key').fill(policyKey);
  await page.getByLabel('Label').fill(policyLabel);
  await page.getByLabel('Kind').selectOption('custom');
  await page
    .getByLabel('Instructions')
    .fill('Require a newsroom-style browser QA review.');
  await page.getByRole('button', { name: 'Save policy' }).click();

  await expect(page.getByText(policyLabel)).toBeVisible();
  await expect(page.getByText(`${policyKey} · custom`)).toBeVisible();

  await page.getByRole('button', { name: 'Add profile' }).click();
  await page.getByLabel('Key').fill(profileKey);
  await page.getByLabel('Label').first().fill(profileLabel);
  await page
    .getByLabel('Description')
    .fill('Browser QA profile with a custom blocking review.');
  await page.getByLabel('Policy').selectOption(policyKey);
  await page.getByLabel('Label').nth(1).fill('Browser QA gate');
  await page.getByLabel('Blocking').check();
  await page.getByRole('button', { name: 'Save profile' }).click();

  await expect(page.getByText(profileLabel)).toBeVisible();
  await expect(
    page.getByText(`${profileKey} · 1 requirement(s)`),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Add assignment' }).click();
  await page.getByLabel('Label').fill(assignmentLabel);
  await page.getByLabel('Content type').fill(assignmentType);
  await page.getByLabel('Publication profile').selectOption(profileKey);
  await page.getByLabel('Correction profile').selectOption(profileKey);
  await page.getByLabel('Enforce publish readiness').check();
  await page.getByRole('button', { name: 'Save assignment' }).click();

  await expect(page.getByText(assignmentLabel)).toBeVisible();
  await expect(page.getByText(assignmentType)).toBeVisible();

  await page.reload();

  await expect(page.getByText(policyLabel)).toBeVisible();
  await expect(page.getByText(profileLabel)).toBeVisible();
  await expect(page.getByText(assignmentLabel)).toBeVisible();

  expect(pageErrors).toEqual([]);
});

test('contribution QA route supports submission, moderation, promotion, and workspace visibility', async ({
  page,
}) => {
  const pageErrors = trackPageErrors(page);
  const slug = uniqueSlug('contribution');
  const typeKey = `${slug}-letter`;
  const typeLabel = `Letter ${slug}`;
  const contributorEmail = `${slug}@example.com`;
  const contributorName = `Contributor ${slug}`;
  const revisionTitle = `Needs changes ${slug}`;
  const promotedTitle = `Promoted contribution ${slug}`;

  await page.goto('/contributions');

  await expect(
    page.getByRole('heading', { name: 'Contribution operations' }),
  ).toBeVisible();

  const typesSection = page.locator('section', {
    has: page.getByRole('heading', { name: 'Contribution types' }),
  });
  await typesSection.getByRole('button', { name: 'Add type' }).click();
  await typesSection.getByLabel('Key').fill(typeKey);
  await typesSection.getByLabel('Label').fill(typeLabel);
  await typesSection.getByLabel('Allow files').check();
  await typesSection.getByLabel('Allow empty text').check();
  await typesSection.getByLabel('Promotion content type').fill('article');
  await typesSection.getByLabel('Promotion status').selectOption('draft');
  await typesSection.getByRole('button', { name: 'Save type' }).click();

  await expect(page.getByText(`Saved contribution type "${typeLabel}".`)).toBeVisible();
  await expect(typesSection.getByText(typeLabel)).toBeVisible();

  const contributorsSection = page.locator('section', {
    has: page.getByRole('heading', { name: 'Contributor trust' }),
  });
  await contributorsSection.getByRole('button', { name: 'Add contributor' }).click();
  await contributorsSection.getByLabel('Email').fill(contributorEmail);
  await contributorsSection.getByLabel('Name').fill(contributorName);
  await contributorsSection.getByLabel('Trust level').selectOption('trusted');
  await contributorsSection.getByRole('button', { name: 'Save contributor' }).click();

  await expect(
    page.getByText(`Saved contributor "${contributorName}".`),
  ).toBeVisible();
  await expect(contributorsSection.getByText(contributorName)).toBeVisible();
  await expect(
    contributorsSection
      .locator('article', { hasText: contributorName })
      .getByText(/^Trusted$/),
  ).toBeVisible();

  const submissionSection = page.locator('section', {
    has: page.getByRole('heading', { name: 'Contributor submission' }),
  });
  await submissionSection.getByLabel('Contribution type').selectOption(typeKey);
  await submissionSection.getByLabel('Email').fill(contributorEmail);
  await submissionSection.getByLabel('Name').fill(contributorName);
  await submissionSection.getByLabel('Title').fill(revisionTitle);
  await submissionSection
    .getByLabel('Description')
    .fill('Initial browser contribution that should go through changes.');
  await submissionSection
    .getByLabel('Body')
    .fill('Please review this contribution and request revisions.');
  await submissionSection.getByLabel('Attach files').setInputFiles({
    name: 'evidence.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('browser-held attachment'),
  });
  await submissionSection
    .getByRole('button', { name: 'Submit to holding queue' })
    .click();

  await expect(page.getByText(`Submitted "${revisionTitle}"`)).toBeVisible();

  const portalSection = page.locator('section', {
    has: page.getByRole('heading', { name: 'Contributor portal' }),
  });
  await portalSection
    .getByPlaceholder('contributor@example.com')
    .fill(contributorEmail);
  await portalSection.getByRole('button', { name: 'Load' }).click();
  await expect(
    portalSection.getByRole('button', { name: new RegExp(revisionTitle) }),
  ).toBeVisible();

  const inboxSection = page.locator('section', {
    has: page.getByRole('heading', { name: 'Editorial inbox' }),
  });
  await inboxSection.getByRole('button', { name: new RegExp(revisionTitle) }).click();
  await inboxSection
    .getByLabel('Editorial note')
    .fill('Please clarify the opening paragraph.');
  await inboxSection.getByRole('button', { name: 'Request changes' }).click();

  await expect(
    page.getByText(`Requested changes for "${revisionTitle}".`),
  ).toBeVisible();
  await expect(portalSection.getByText('Please clarify the opening paragraph.')).toBeVisible();

  await submissionSection.getByLabel('Contribution type').selectOption(typeKey);
  await submissionSection.getByLabel('Email').fill(contributorEmail);
  await submissionSection.getByLabel('Name').fill(contributorName);
  await submissionSection.getByLabel('Title').fill(promotedTitle);
  await submissionSection
    .getByLabel('Description')
    .fill('A browser contribution that should auto-promote after approval.');
  await submissionSection
    .getByLabel('Body')
    .fill('This contribution should end up as draft content.');
  await submissionSection.getByLabel('Attach files').setInputFiles([]);
  await submissionSection
    .getByRole('button', { name: 'Submit to holding queue' })
    .click();

  await expect(page.getByText(`Submitted "${promotedTitle}"`)).toBeVisible();

  await inboxSection.getByRole('button', { name: new RegExp(promotedTitle) }).click();
  await inboxSection
    .getByLabel('Editorial note')
    .fill('Approved by browser E2E.');
  await inboxSection.getByRole('button', { name: 'Approve' }).click();

  await expect(
    page.getByText(`Approved "${promotedTitle}" into draft.`),
  ).toBeVisible();

  await portalSection
    .getByPlaceholder('contributor@example.com')
    .fill(contributorEmail);
  await portalSection.getByRole('button', { name: 'Load' }).click();
  await expect(
    portalSection.getByRole('button', { name: new RegExp(promotedTitle) }),
  ).toBeVisible();
  await expect(
    portalSection
      .locator('article', { hasText: promotedTitle })
      .getByText(/^Promoted$/),
  ).toBeVisible();

  await page.goto('/workspace');
  await page.getByPlaceholder('Search contents...').fill(promotedTitle);
  await expect(page.getByText(promotedTitle)).toBeVisible();

  expect(pageErrors).toEqual([]);
});
