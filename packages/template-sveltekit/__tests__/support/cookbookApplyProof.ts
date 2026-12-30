/**
 * Real second-host proof: no listeners, containers, or provider calls.
 * One bundled cookbook per `cookbookApply.<name>.test.ts` file, so the four
 * ~2 minute proofs can run in different CI shards.
 */
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { chromium, type Page } from '@playwright/test';
import { installModelContext } from '../../e2e/support/modelContext.js';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import {
  APPLICATION_CONFIG_FILE,
  applyCookbook,
  stageCookbookGraduation,
} from '../../../cli/src/commands/cookbook/apply.js';
import { resolveRecipeIndex } from '../../../cli/src/commands/cookbook/recipe-index.js';
import {
  parseForResolution,
  validateCookbookText,
} from '../../../cli/src/commands/cookbook/validate.js';
import {
  buildCookbookShell,
  loadCookbookApp,
} from '../../../smrt-svelte/src/components/cookbook/server.js';
import { applyShellLayout } from '../../../smrt-svelte/src/components/workspace/admin-shell/layout.js';

const repository = resolve(fileURLToPath(new URL('../../../..', import.meta.url)));
const boot = `
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from '@modelcontextprotocol/server';
import { resolveLocalRuntimePaths } from '@happyvertical/smrt-app-runtime';
const output = process.stdout.write.bind(process.stdout);
console.log = console.info = console.warn = () => {};
const root = process.cwd();
const { Server } = await import(pathToFileURL(join(root, '.svelte-kit/output/server/index.js')).href);
const { manifest } = await import(pathToFileURL(join(root, '.svelte-kit/output/server/manifest-full.js')).href);
const server = new Server(manifest);
await server.init({ env: process.env });
// Canonical activation must provision framework storage BEFORE any HTTP page.
const paths = resolveLocalRuntimePaths({ appId: 'cookbook-activation-fixture', sourceRoot: root, dataDirectory: process.env.SMRT_DATA_DIR });
const schema = new DatabaseSync(paths.database, { readOnly: true });
try {
  for (const table of ['_smrt_language_preferences', '_smrt_language_overrides', '_smrt_language_mutation_revisions'])
    assert.ok(schema.prepare('SELECT name FROM sqlite_master WHERE type = ? AND name = ?').get('table', table), table + ' was provisioned at activation');
} finally { schema.close(); }
const origin = 'http://127.0.0.1:4999';
const decideApproval = async (id, cookie) => {
  // The owner session names the revision it was shown, as the browser does.
  const list = await (await request('/api/assistant/approvals', cookie)).json();
  const revision = list.approvals.find((approval) => approval.id === id)?.revision;
  assert.ok(revision, 'the approvals list publishes a revision');
  return request('/api/assistant/approvals/' + id + '/decide', cookie, { approve: true, expectedRevision: revision });
};
const request = async (path, cookie, body, headers = {}) => {
  const response = await server.respond(new Request(origin + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(cookie ? { cookie, origin, 'content-type': 'application/json' } : body ? { origin, 'content-type': 'application/json' } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }), { getClientAddress: () => '127.0.0.1' });
  if (response.status === 308) {
    // Kit 3 canonical redirects can be relative to the requested URL.
    const target = new URL(response.headers.get('location'), origin + path);
    assert.equal(target.origin, origin, 'canonical redirect stays same-origin');
    return request(target.pathname + target.search, cookie, body, headers);
  }
  return response;
};
assert.equal((await request('/api/_runtime/health')).status, 200);
// Generated routes authenticate before the exposure gate: an anonymous caller
// is refused before it can learn whether a model is switched on.
assert.equal((await request('/api/customers')).status, 401);
assert.equal((await request('/api/_runtime/owner-link?launch=wrong')).status, 403);
const claimed = await request('/api/_runtime/owner-link?launch=' + process.env.SMRT_DESKTOP_OWNER_LINK_SECRET);
assert.equal(claimed.status, 302);
const cookie = claimed.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
assert.ok(cookie);
// Exercise the scaffolded first-run mounts through Fresh and the selected template.
if (process.env.SMRT_TEST_COMPOSITION !== 'production') {
  let onboarding = await (await request('/api/onboarding', cookie)).json();
  const change = async (action, extra = {}) => {
    const response = await request('/api/onboarding', cookie, { action, revision: onboarding.revision, ...extra });
    assert.equal(response.status, 200, action + ': ' + await response.clone().text());
    onboarding = await response.json();
  };
  const approve = async (requiresOwnerApproval = true) => {
    await change('apply');
    if (requiresOwnerApproval) {
    assert.equal(onboarding.approval.status, 'pending');
    const decision = await decideApproval(onboarding.approvalId, cookie);
    assert.equal(decision.status, 200);
    onboarding = await (await request('/api/onboarding', cookie)).json();
    } else {
      assert.equal(onboarding.approvalId, null, 'empty first run uses one confirmation');
      assert.equal(onboarding.approval, null);
    }
    assert.equal(onboarding.step, 'done');
    assert.equal(onboarding.completed, true);
  };
  assert.equal(onboarding.step, 'welcome');
  assert.equal((await request('/', cookie)).headers.get('location'), '/onboarding');
  assert.equal((await request('/onboarding', cookie)).status, 200);
  await change('welcome');
  assert.equal(onboarding.step, 'ai');
  await change('skip');
  assert.equal(onboarding.step, 'template');
  await change('preview', { id: 'fresh' });
  assert.deepEqual(onboarding.preview.after, []);
  await approve(false);
  assert.equal((await request('/', cookie)).status, 200, 'Fresh home');
  assert.equal((await request('/api/customers', cookie)).status, 404, 'Fresh closes installed routes');
  await change('restart');
  await change('preview', { id: process.env.SMRT_TEST_COOKBOOK });
  assert.ok(onboarding.preview.after.length);
  assert.ok(onboarding.preview.after.every(label => !/Profile/.test(label)));
  await approve();
}
const customer = await request('/api/customers', cookie, { name: 'Maya Second Host', email: 'maya@example.test', phone: '555-0101' });
assert.equal(customer.status, 201, await customer.clone().text());
assert.ok(JSON.stringify(await (await request('/api/customers', cookie)).json()).includes('Maya Second Host'));
assert.equal((await request('/api/customers', cookie)).status, 200);
// The default roles keep the ordinary flows. A customer's name is written to a
// linked profile, so each role needs its grants on both.
{
  const { getDatabase } = await import('@happyvertical/sql');
  const { withSystemContext } = await import('@happyvertical/smrt-tenancy');
  const {
    MembershipCollection, MembershipStatus, RoleCollection,
    SessionCollection, SessionService, UserCollection, UserStatus,
  } = await import('@happyvertical/smrt-users');
  // The app's own SQLite engine: a second one can lose its writes.
  const db = await getDatabase({ type: 'sqlite', url: paths.database, cache: false, secureFile: { driver: 'node:sqlite', custody: 'trusted-parent', root: paths.root } });
  const sessions = { owner: cookie };
  try {
    const [cookieName, ownerToken] = cookie.split(';')[0].split('=');
    await withSystemContext(async () => {
      const { tenantId } = await (await SessionService.create({ db })).loadSessionContextByToken(ownerToken);
      for (const name of ['admin', 'member']) {
        const role = await (await RoleCollection.create({ db })).findSystemRoleBySlug(name);
        const user = await (await UserCollection.create({ db })).create({ email: name + '@second-host.test', status: UserStatus.ACTIVE });
        await (await MembershipCollection.create({ db })).create({ tenantId, userId: user.id, roleId: role.id, status: MembershipStatus.ACTIVE });
        const { token } = await (await SessionCollection.create({ db })).createSession({ tenantId, userId: user.id, authMethod: 'password' });
        sessions[name] = cookieName + '=' + token;
      }
    });
  } finally {
    await db.close();
  }
  const edit = (path, session, body) => server.respond(new Request(origin + path, {
    method: 'PUT',
    headers: { cookie: session, origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }), { getClientAddress: () => '127.0.0.1' });
  const mcp = async (session, method, params) => {
    const response = await request('/mcp', session, {
      jsonrpc: '2.0', id: 1, method,
      params: {
        ...params,
        _meta: {
          [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
          [CLIENT_INFO_META_KEY]: { name: 'role-proof', version: '1' },
          [CLIENT_CAPABILITIES_META_KEY]: {},
        },
      },
    }, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(params?.name ? { 'mcp-name': params.name } : {}) });
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()).result;
  };
  for (const [role, session] of Object.entries(sessions)) {
    // By default a member adds records and does not edit them.
    const edited = role === 'member' ? 403 : 200;
    const added = await request('/api/customers', session, { name: 'Added by ' + role, email: role + '@customers.test' });
    assert.equal(added.status, 201, role + ' adds a customer: ' + await added.clone().text());
    const { id } = await added.json();
    const renamed = await edit('/api/customers/' + id, session, { name: 'Renamed by ' + role });
    assert.equal(renamed.status, edited, role + ' renames a customer: ' + await renamed.clone().text());
    const listed = JSON.stringify(await (await request('/api/customers', session)).json());
    assert.ok(listed.includes((edited === 200 ? 'Renamed by ' : 'Added by ') + role), role + ' reads the customer');
    const invoice = await request('/api/invoices', session, { customerId: id, dueDate: '2027-01-31', notes: 'First' });
    assert.equal(invoice.status, 201, role + ' adds an invoice: ' + await invoice.clone().text());
    const noted = await edit('/api/invoices/' + (await invoice.json()).id, session, { notes: 'Second' });
    assert.equal(noted.status, edited, role + ' edits an invoice: ' + await noted.clone().text());
    // The local host serves MCP to the owner only.
    if (role !== 'owner') {
      const refused = await request('/mcp', session, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
      assert.equal(refused.status, 403, role + ' is refused MCP');
      assert.deepEqual(await refused.json(), { code: 'not_allowed' });
      continue;
    }
    const { tools } = await mcp(session, 'tools/list');
    const tool = tools.find(({ name }) => /^customers?_create$/.test(name));
    assert.ok(tool, role + ' is offered the customer tool: ' + tools.map(({ name }) => name).join(', '));
    const called = await mcp(session, 'tools/call', { name: tool.name, arguments: { name: 'Told by ' + role } });
    assert.ok(!called.isError, role + ' adds a customer by tool: ' + JSON.stringify(called));
  }
}
// Identity is live/migrated for framework operations, but has no person-facing page.
for (const collection of ['profiles', 'profiletypes'])
  assert.equal((await request('/api/' + collection, cookie)).status, 200, collection);
for (const model of ['Profile', 'ProfileType'])
  assert.equal((await request('/m/profiles/' + model, cookie)).status, 404, model);
assert.match(await (await request('/s/section-people', cookie)).text(), /<h1[^>]*>Section not found<[/]h1>/);
// Installed Commerce includes Leases in the AOT superset; this cookbook did not enable it.
assert.equal((await request('/api/leases', cookie)).status, 404);
const expected = JSON.parse(readFileSync(join(root, '.smrt/navigation-proof.json'), 'utf8'));
for (const entry of expected.entries) {
  const screen = await request(entry.path, cookie);
  if (process.env.SMRT_TEST_COMPOSITION === 'production' && entry.path.includes('/commerce/Estimate')) {
    assert.equal(screen.status, 404, 'no generated Estimate collection page');
    continue;
  }
  assert.equal(screen.status, 200, entry.path);
  const body = await screen.text();
  const rawTitle = body.match(/<title>([^<]*)<[/]title>/)?.[1];
  const title = rawTitle
    ?.replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&#x0*27;/gi, "'");
  assert.equal(title, entry.label, entry.path);
  // SSR uses the actual generated web definition and shared screen column derivation.
  if (entry.path.includes('/commerce/Customer')) {
    const headings = [...body.matchAll(/<th(?:\\s[^>]*)?>([^]*?)<[/]th>/g)].map(match => match[1].replace(/<[^>]*>/g, '').replace(/[↕↑↓]/g, '').trim());
    assert.ok(headings.includes('Name'), JSON.stringify(headings));
    assert.ok(headings.includes('Status'), JSON.stringify(headings));
    assert.ok(!headings.some(label => /Profile|hash|json|authority|provenance|journal|backend|external/i.test(label)), JSON.stringify(headings));
  }
  assert.ok(!/Profile/.test(title), title);
  if (entry.recipeOwned) assert.ok(!expected.rawNames.includes(title), title);
}

// The cookbook overlay must retain the starter's strict locale contract.
const caption = { operation: 'save', key: 'ui.cookbook.assistant', locale: 'es', template: 'Asistente del espacio' };
assert.equal((await request('/settings/languages', undefined, caption)).status, 401, 'same-origin anonymous cannot customize');
assert.equal((await request('/settings/languages', cookie, caption)).status, 204, 'verified workspace owner can customize');
const spanish = await request('/settings?lang=es', cookie);
assert.equal(spanish.status, 200);
const spanishHtml = await spanish.text();
assert.ok(spanishHtml.includes('<html lang="es" dir="ltr">'));
assert.ok(spanishHtml.includes('aria-label="Idioma"'), 'actual cookbook Provider uses the Spanish snapshot');
assert.ok(spanishHtml.includes('Asistente del espacio'), 'CookbookApp itself reads the ancestor locale context');
assert.equal((await request('/settings/languages?lang=es', cookie)).status, 200);
const missingModel = await request('/m/profiles/Profile?lang=es', cookie);
assert.equal(missingModel.status, 404);
assert.ok((await missingModel.text()).includes('Esta página no pertenece a tu aplicación.'));
const malformed = await server.respond(new Request(origin + '/settings/inference?/saveKey&lang=es', {
  method: 'POST',
  headers: { cookie, origin, 'x-sveltekit-action': 'true' },
  body: new URLSearchParams({ payload: '{malformed' }),
}), { getClientAddress: () => '127.0.0.1' });
assert.equal(malformed.status, 400, 'authorized stock action still validates malformed input');
const language = await request('/language', cookie, { locale: 'es' });
assert.equal(language.status, 200);
const localeCookie = language.headers.getSetCookie().find(value => value.startsWith('smrt-locale='));
assert.ok(localeCookie?.includes('HttpOnly') && localeCookie.includes('SameSite=Lax'));
assert.ok((await (await request('/settings', cookie + '; ' + localeCookie.split(';')[0])).text()).includes('<html lang="es" dir="ltr">'));
assert.equal((await request('/language', cookie, { locale: 'not-a-locale' })).status, 400);
assert.equal((await request('/settings/languages', cookie, { operation: 'reset', key: 'ui.cookbook.assistant', locale: 'es' })).status, 204);
for (const path of ['/settings', '/settings/inference', '/m/commerce/Customer'])
  assert.equal((await request(path, cookie)).status, 200, path);
const home = await request('/', cookie);
assert.equal(home.status, 303);
const page = await request(home.headers.get('location'), cookie);
assert.equal(page.status, 200);
const html = await page.text();
assert.ok(!/href="[/]m[/]profiles[/]Profile/.test(html), 'no identity shortcut or sidebar entry');
const modelLinks = [...html.matchAll(/href="([/]m[/][^"?#]+)"[^>]*>([^]*?)<[/]a>/g)];
for (const link of modelLinks) {
  const entry = expected.entries.find(entry => entry.path.replace(/[/]$/, '') === link[1].replace(/[/]$/, ''));
  assert.ok(entry, 'every navigation entry comes from the cookbook: ' + link[1]);
}
const sections = [...new Set([...html.matchAll(/href="(\\/s\\/[^"?#]+)"/g)].map(match => match[1]))].sort();
assert.ok(sections.length, 'cookbook sections must be rendered');
if (process.env.SMRT_TEST_COOKBOOK === 'bakery') {
  const layout = expected.layout;
  layout.items ??= {};
  layout.items['item:commerce:Customer'] = { ...layout.items['item:commerce:Customer'], label: 'My bakery customers' };
  if (process.env.SMRT_TEST_COMPOSITION === 'production') {
    layout.hidden = [...new Set([...(layout.hidden ?? []), 'section:more'])];
  }
  const body = { layout };
  const saved = await request('/api/cookbook/preferences', cookie, body);
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.deepEqual((await saved.json()).saved, ['layout']);
  assert.equal((await request('/api/cookbook/preferences', undefined, body)).status, 401);
  if (process.env.SMRT_TEST_COMPOSITION === 'production') {
    const tool = async (name, args) => {
      const response = await request('/mcp', cookie, {
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: {
          name, arguments: args,
          _meta: {
            [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
            [CLIENT_INFO_META_KEY]: { name: 'graduation-proof', version: '1' },
            [CLIENT_CAPABILITIES_META_KEY]: {},
          },
        },
      }, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': name });
      assert.equal(response.status, 200);
      return (await response.json()).result;
    };
    const describe = async id => {
      const result = await tool('recipes_describe', { id });
      assert.equal(result.isError, undefined, JSON.stringify(result));
      return JSON.parse(result.content[0].text).recipe;
    };
    const estimates = await describe('commerce.estimates');
    assert.equal(estimates.enabled, false);
    const renderedEstimate = (markup) => /href="[/]m[/]commerce[/]Estimate(?:[/?"#])/.test(markup);
    assert.ok(!renderedEstimate(html), 'base layout omits the unavailable standalone Estimate');
    const signedInPage = async () => (await request(home.headers.get('location'), cookie)).text();
    assert.ok(!renderedEstimate(await signedInPage()), 'saved owner layout hides its standalone section');
    const priorModelPage = (await request('/m/commerce/Estimate', cookie)).status;
    assert.equal((await request('/api/estimates', cookie)).status, 404);
    const refused = await tool('recipes_enable', { id: estimates.id, expectedRevision: estimates.revision });
    const postAttemptPage = await signedInPage();
    assert.equal(refused.isError, true, 'uncompiled Estimates must be refused; saved layout revealed Estimate: ' + renderedEstimate(postAttemptPage));
    assert.match(refused.content[0].text, /hostedModels/);
    assert.deepEqual(await describe(estimates.id), estimates, 'refusal preserves the composition and revision');
    assert.equal((await request('/m/commerce/Estimate', cookie)).status, priorModelPage);
    assert.equal((await request('/api/estimates', cookie)).status, 404);
    assert.ok(!renderedEstimate(postAttemptPage));
    const customers = await describe('commerce.customers');
    const configured = await tool('recipes_configure', {
      id: customers.id, expectedRevision: customers.revision,
      items: [{ id: 'item:commerce:Customer', label: 'Compiled customers' }],
    });
    assert.equal(JSON.parse(configured.content[0].text).status, 'ok', JSON.stringify(configured));
    assert.equal((await request('/api/customers', cookie)).status, 200);
    assert.equal((await request('/api/products', cookie)).status, 200);
    const moved = {
      ...layout,
      hidden: [...new Set([...(layout.hidden ?? []).filter(id => id !== 'section:more'), 'section:accounting'])],
      sectionOrder: ['section:accounting', ...(layout.sectionOrder ?? []).filter(id => id !== 'section:accounting')],
      moved: { ...layout.moved, 'item:commerce:Estimate': 'section:accounting' },
    };
    const savedMove = await request('/api/cookbook/preferences', cookie, { layout: moved });
    assert.equal(savedMove.status, 200, await savedMove.clone().text());
    assert.deepEqual((await savedMove.json()).saved, ['layout']);
    assert.ok(!renderedEstimate(await signedInPage()), 'saved move puts the standalone link into the hidden Accounting section');
    const accounting = await describe('ledgers.bookkeeping');
    assert.equal(accounting.enabled, true);
    const disable = await tool('recipes_disable', { id: accounting.id, expectedRevision: accounting.revision });
    const hold = JSON.parse(disable.content[0].text);
    assert.equal(hold.status, 'approval_required', JSON.stringify(disable));
    const decision = await decideApproval(hold.approvalId, cookie);
    assert.equal(decision.status, 200, await decision.clone().text());
    assert.equal((await decision.json()).approval.status, 'succeeded');
    const removed = await describe(accounting.id);
    assert.equal(removed.enabled, false);
    assert.equal(removed.revision, accounting.revision + 1);
    assert.equal((await request('/api/estimates', cookie)).status, 404);
    assert.ok(!renderedEstimate(await signedInPage()), 'removed Accounting must not reveal an uncompiled Estimate link');
    assert.equal((await request('/api/customers', cookie)).status, 200);
    const added = await tool('app_add_list', {
      label: 'Reception notes',
      fields: [{ label: 'Title', kind: 'text' }],
      nameField: 'Title',
      expectedRevision: removed.revision,
    });
    const listResult = JSON.parse(added.content[0].text);
    assert.equal(listResult.status, 'ok', JSON.stringify(added));
    const list = listResult.lists.find(item => item.label === 'Reception notes');
    assert.ok(list, 'runtime-authored application list');
    const [listPackage, listModel] = list.id.split(':');
    const listPath = '/m/' + listPackage.split('/').at(-1).replace(/^smrt-/, '') + '/' + listModel;
    assert.equal((await request(listPath, cookie)).status, 200, listPath);
    const links = [...(await signedInPage()).matchAll(/href="([/]m[/][^"?#]+)"/g)]
      .map(entry => entry[1].replace(/[/]$/, ''));
    assert.ok(links.includes(listPath), 'runtime-authored collection appears in the signed-in shell: ' + links.join(', '));
    const ingredients = await request('/m/products/Product/ingredients', cookie);
    const ingredientsMarkup = await ingredients.text();
    const landing = await request('/', cookie);
    assert.equal(landing.status, 303);
    const landingPath = landing.headers.get('location');
    const landingPage = await request(landingPath, cookie);
    assert.deepEqual(
      {
        ingredientsStatus: ingredients.status,
        ingredientsList: ingredientsMarkup.includes('data-smrt-component="RecipeScreens"'),
        landingStatus: landingPage.status,
        staleLanding: landingPath.includes('section-accounting') || /<h1[^>]*>Section not found<[/]h1>/.test(await landingPage.text()),
      },
      { ingredientsStatus: 200, ingredientsList: true, landingStatus: 200, staleLanding: false },
      'supported Ingredients screen and surviving saved home section: ' + landingPath,
    );
  }
  writeFileSync(join(root, '.smrt/owner-proof.json'), JSON.stringify({ cookie, section: home.headers.get('location') }));
}
output(JSON.stringify({ sections }) + '\\n');
process.exit(0);
`;

const capture = boot.split("assert.equal((await request('/api/_runtime/health'))")[0] + `
const { cookie, section } = JSON.parse(readFileSync(join(root, '.smrt/owner-proof.json'), 'utf8'));
const actorPath = join(root, '.smrt/alternate-actors.json');
if (!existsSync(actorPath)) {
  const { getDatabase } = await import('@happyvertical/sql');
  const { withSystemContext } = await import('@happyvertical/smrt-tenancy');
  const {
    DEFAULT_ROLE_SLUGS, MembershipCollection, MembershipStatus, RoleCollection,
    SessionCollection, SessionService, TenantCollection, TenantStatus, UserCollection, UserStatus,
  } = await import('@happyvertical/smrt-users');
  const db = await getDatabase({ type: 'sqlite', url: paths.database, cache: false, secureFile: { driver: 'node:sqlite', custody: 'trusted-parent', root: paths.root } });
  try {
    const [cookieName, ownerToken] = cookie.split(';')[0].split('=');
    const actors = await withSystemContext(async () => {
      // The cookie holds the session's token, never its row id.
      const owner = await (await SessionService.create({ db })).loadSessionContextByToken(ownerToken);
      assert.ok(owner?.tenantId, 'owner session has an active tenant');
      const viewer = await (await RoleCollection.create({ db })).findSystemRoleBySlug(DEFAULT_ROLE_SLUGS.VIEWER);
      assert.ok(viewer?.id, 'fixture provides a read-only role');
      const user = await (await UserCollection.create({ db })).create({
        email: 'bakery-viewer@example.test',
        status: UserStatus.ACTIVE,
      });
      const alternate = await (await TenantCollection.create({ db })).create({
        name: 'Other Bakery',
        slug: 'alternate-bakery',
        status: TenantStatus.ACTIVE,
      });
      const memberships = await MembershipCollection.create({ db });
      const sessions = await SessionCollection.create({ db });
      const cookies = [];
      for (const tenantId of [owner.tenantId, alternate.id]) {
        await memberships.create({ tenantId, userId: user.id, roleId: viewer.id, status: MembershipStatus.ACTIVE });
        const { token } = await sessions.createSession({ tenantId, userId: user.id, authMethod: 'password' });
        cookies.push(cookieName + '=' + token);
      }
      return { sameTenant: cookies[0], alternateTenant: cookies[1] };
    });
    writeFileSync(actorPath, JSON.stringify(actors), { mode: 0o600 });
  } finally {
    await db.close();
  }
}
const actors = JSON.parse(readFileSync(actorPath, 'utf8'));
const snapshot = {
  routes: manifest.routes.map((route) => route.id).sort(),
  exposure: JSON.parse(readFileSync(join(root, '.smrt/host-options.json'), 'utf8')).expose,
  results: [],
};
for (const [path, session, expected, headers] of [
  [section, cookie, 200],
  ['/m/commerce/Customer', cookie, 200],
  ['/m/commerce/Customer', undefined, 303],
  ['/api/customers', cookie, 200],
  ['/api/customers', cookie, 200, { 'x-tenant-id': 'unverified-tenant' }],
  ['/api/customers', undefined, 401, { 'x-tenant-id': 'unverified-tenant' }],
  ['/api/leases', cookie, 404],
]) {
  const response = await request(path, session, undefined, headers);
  assert.equal(response.status, expected, path);
  const markup = await response.text();
  if (path === '/m/commerce/Customer' && expected === 200)
    assert.ok(markup.includes('My bakery customers'), 'the saved per-person label survives this revision');
  if (path === '/api/customers' && expected === 200)
    assert.ok(markup.includes('Maya Second Host'), 'the authenticated tenant still sees its record');
  snapshot.results.push([path, response.status, response.headers.get('location')]);
}
const sameTenantRead = await request('/api/customers', actors.sameTenant);
assert.equal(sameTenantRead.status, 200, 'viewer has read access in the resource tenant');
assert.ok((await sameTenantRead.text()).includes('Maya Second Host'));
const sameTenantWrite = await request('/api/customers', actors.sameTenant, { name: 'Forbidden customer' });
assert.equal(sameTenantWrite.status, 403, 'the viewer cannot create a customer');
const alternateTenantRead = await request('/api/customers', actors.alternateTenant);
assert.ok([200, 404].includes(alternateTenantRead.status), 'the same viewer holds an alternate tenant session');
assert.ok(!(await alternateTenantRead.text()).includes('Maya Second Host'), 'alternate tenant cannot read the owner tenant record');
snapshot.results.push(
  ['viewer read', sameTenantRead.status],
  ['viewer write', sameTenantWrite.status],
  ['alternate tenant read', alternateTenantRead.status],
);
const mcpRequest = {
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/list',
  params: {
    _meta: {
      [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
      [CLIENT_INFO_META_KEY]: { name: 'graduation-proof', version: '1' },
      [CLIENT_CAPABILITIES_META_KEY]: {},
    },
  },
};
const mcpHeaders = { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/list' };
const grantedMcp = await request('/mcp', cookie, mcpRequest, mcpHeaders);
assert.equal(grantedMcp.status, 200);
snapshot.tools = (await grantedMcp.json()).result.tools.map(({ name }) => name).sort();
assert.ok(snapshot.tools.some(name => /customers?_list/.test(name)));
const deniedMcp = await request('/mcp', undefined, mcpRequest, mcpHeaders);
assert.equal(deniedMcp.status, 200, 'MCP can return an empty discovery result to anonymous callers');
assert.deepEqual((await deniedMcp.json()).result.tools, []);
snapshot.results.push(['/mcp', deniedMcp.status]);
output(JSON.stringify(snapshot));
process.exit(0);
`;

function proveGraduationRollback(root: string, env: NodeJS.ProcessEnv) {
  const cookbook = join(root, 'smrt.cookbook.json');
  const previous = join(root, '.smrt/original-cookbook.json');
  const candidate = join(root, APPLICATION_CONFIG_FILE);
  const script = join(root, '.smrt/capture-graduation.mjs');
  writeFileSync(script, capture);
  const snapshot = () => JSON.parse(execFileSync(process.execPath, [script], {
    cwd: root,
    env,
    timeout: 120_000,
    encoding: 'utf8',
  }));
  const build = () => execFileSync('pnpm', ['run', 'build'], {
    cwd: root,
    env: { ...process.env, SMRT_ROOT: repository },
    timeout: 120_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const before = snapshot();
  expect(stageCookbookGraduation(root)).toBe(candidate);
  expect(() => stageCookbookGraduation(root)).toThrow('already exists');
  const intended = readFileSync(candidate, 'utf8');
  renameSync(cookbook, previous);
  writeFileSync(candidate, JSON.stringify({
    ...JSON.parse(intended),
    hostedModels: ['@test/missing:Missing'],
  }));
  expect(build).toThrow(/lists uninstalled models/);

  // Restore the previous app source while retaining the same tenant preference database.
  rmSync(candidate);
  renameSync(previous, cookbook);
  build();
  expect(snapshot()).toEqual(before);

  expect(stageCookbookGraduation(root)).toBe(candidate);
  expect(readFileSync(candidate, 'utf8')).toBe(intended);
  renameSync(cookbook, previous);
  build();
  expect(snapshot()).toEqual(before);
  expect(existsSync(cookbook)).toBe(false);

  // The remaining fixture is the pre-existing runtime-composition reapply test.
  rmSync(candidate);
  renameSync(previous, cookbook);
}

/** Actual shipped adapter-node plus Chromium; only the browser WebMCP host is deterministic. */
/** `vite dev` keeps serving after a server file is edited: the app starts again in the same process. */
export async function proveDevReload(root: string, temp: string) {
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address() as { port: number };
  await new Promise(resolve => reservation.close(resolve));
  const serverFile = join(root, 'src/lib/server/smrt.ts');
  const original = readFileSync(serverFile, 'utf8');
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'dev', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'development', SMRT_RUNTIME_PROFILE: 'local', SMRT_DATA_DIR: join(temp, 'dev-data'), SMRT_DESKTOP_OWNER_LINK_SECRET: 'fixture-launch-secret-never-published' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const health = async () => {
    if (child.exitCode !== null) throw new Error(`The dev server exited ${child.exitCode}`);
    try { return (await fetch(`http://127.0.0.1:${port}/api/_runtime/health`)).status; } catch { return 0; }
  };
  try {
    await expect.poll(health, { timeout: 60_000 }).toBe(200);
    for (const edit of ['first edit', 'second edit']) {
      writeFileSync(serverFile, `${original}\nprocess.stdout.write('${edit} running\\n');\n`);
      await expect.poll(async () => { await health(); return output; }, { timeout: 30_000 }).toContain(`${edit} running`);
      expect(await health(), output.slice(-2000)).toBe(200);
    }
  } catch (error) {
    process.stderr.write(output.slice(-6000));
    throw error;
  } finally {
    writeFileSync(serverFile, original);
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await once(child, 'exit');
    }
  }
}

async function proveBakeryHydration(root: string, temp: string) {
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const address = reservation.address();
  if (!address || typeof address === 'string') throw new Error('No bakery test port');
  const port = address.port;
  await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['build/index.js'], {
    cwd: root,
    env: { ...process.env, SMRT_RUNTIME_PROFILE: 'local', SMRT_DATA_DIR: join(temp, 'private-data'),
      SMRT_DESKTOP_OWNER_LINK_SECRET: 'fixture-launch-secret-never-published', HOST: '127.0.0.1', PORT: String(port), ORIGIN: origin },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', chunk => process.stderr.write(chunk));
  child.stderr?.on('data', chunk => process.stderr.write(chunk));
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    // Readiness is the app's real handler, not a sleep or a fake authenticated endpoint.
    await expect.poll(async () => {
      if (child.exitCode !== null) throw new Error(`Bakery adapter exited ${child.exitCode}`);
      try { return (await fetch(origin + '/api/_runtime/health')).status; } catch { return 0; }
    }, { timeout: 30_000 }).toBe(200);
    browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
        ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
        : {}),
    });
    const context = await browser.newContext({ baseURL: origin });
    await context.addInitScript(installModelContext);
    // Keep the browser's native SpeechRecognition and spy on it. Headless
    // Chromium advertises it with no on-device service behind it, so any
    // available() call kills the renderer; a page must not touch it on load.
    await context.addInitScript(() => {
      const win = window as unknown as Record<string, any>;
      const calls: string[] = [];
      win.__speechCalls = calls;
      const Native = win.SpeechRecognition ?? win.webkitSpeechRecognition;
      if (!Native) return;
      const available = Native.available;
      Native.available = function (...args: unknown[]) {
        calls.push('available');
        return available.apply(this, args);
      };
      const Spy = new Proxy(Native, {
        construct(target, args, newTarget) {
          calls.push('construct');
          return Reflect.construct(target, args, newTarget);
        },
      });
      win.SpeechRecognition = Spy;
      if (win.webkitSpeechRecognition) win.webkitSpeechRecognition = Spy;
    });
    // Voices differ per machine (a Linux runner has none), so one is supplied
    // and what is read aloud is recorded. The assistant's wiring is the app's own.
    await context.addInitScript(() => {
      const win = window as unknown as Record<string, any>;
      win.__spoken = [];
      win.SpeechSynthesisUtterance = class { constructor(readonly text: string) {} };
      const prototype = Object.getPrototypeOf(win.speechSynthesis);
      prototype.getVoices = () => [{ lang: 'en-US', localService: true, default: true, name: 'Fixture' }];
      prototype.speak = (utterance: { text: string; onend?: () => void }) => {
        win.__spoken.push(utterance.text);
        setTimeout(() => utterance.onend?.());
      };
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('crash', () => errors.push('renderer crashed'));
    page.on('console', message => { if (message.type() === 'error' || message.text().includes('hydration_mismatch')) errors.push(message.text()); });
    // The owner link lands on the app; let it finish hydrating (SvelteKit's
    // start-up replaceState is a same-document navigation that would cancel
    // the next cross-document goto) before leaving it, as the e2e fixtures do.
    await page.goto('/api/_runtime/owner-link?launch=fixture-launch-secret-never-published', { waitUntil: 'networkidle' });
    expect(await page.evaluate(() => typeof (window as any).SpeechRecognition?.available)).toBe('function');
    expect(await page.evaluate(() => (window as any).__speechCalls)).toEqual([]);
    const response = await page.goto('/settings?lang=es');
    expect(response?.status()).toBe(200);
    expect(await response!.text()).toContain('<html lang="es" dir="ltr">');
    await page.waitForFunction(() => window.__m5ModelContext?.live().some(tool => tool.name === 'languages_locale_set'));
    expect(await page.getByRole('combobox', { name: 'Idioma', exact: true }).inputValue()).toBe('es');
    await page.getByRole('combobox', { name: 'Idioma', exact: true }).selectOption('en');
    await page.locator('form[action="/language"] button[type="submit"]').click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.reload();
    expect(await page.getByRole('combobox', { name: 'Language', exact: true }).inputValue()).toBe('en');
    expect((await context.cookies()).find(cookie => cookie.name === 'smrt-locale')).toMatchObject({ value: 'en', path: '/', httpOnly: true, sameSite: 'Lax' });
    const documentHandle = await page.evaluateHandle(() => document);
    await page.waitForFunction(() => window.__m5ModelContext?.live().some(tool => tool.name === 'languages_locale_set'));
    await page.evaluate(() => window.__m5ModelContext!.execute('languages_locale_set', { locale: 'es' }));
    await page.waitForFunction(() => document.documentElement.lang === 'es');
    expect(await page.evaluate(original => original === document, documentHandle)).toBe(true);
    expect(await page.getByRole('combobox', { name: 'Idioma', exact: true }).inputValue()).toBe('es');
    expect(await page.evaluate(() => (window as any).__speechCalls)).toEqual([]);
    await proveSpokenReply(page);
    // "Choose another AI" leads here; the choices load after the page scrolled.
    await page.evaluate(() => {
      const link = document.createElement('a');
      link.href = '/settings#connect-ai';
      document.querySelector('main')!.append(link);
      link.click();
    });
    await page.locator('#connect-ai [data-screen]').first().waitFor();
    expect(await page.evaluate(() => {
      const top = (element: Element) => element.getBoundingClientRect().top;
      const section = document.getElementById('connect-ai')!;
      // Against what scrolls: cards above it on the page do not count.
      let scroller = section.parentElement!;
      while (getComputedStyle(scroller).overflowY !== 'auto') scroller = scroller.parentElement!;
      return Math.round(top(section) - top(scroller));
    })).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
    await context.close();
  } finally {
    await browser?.close();
    if (child.exitCode === null) {
      const stopped = once(child, 'exit');
      child.kill('SIGTERM');
      await stopped;
    }
  }
}

/** A reply is read aloud once, although every turn reloads the page's data before it. */
async function proveSpokenReply(page: Page) {
  // An AI must be chosen for the conversation to open. No provider is called:
  // the one reply below is supplied.
  expect(await page.evaluate(async () => {
    const body = new FormData();
    body.set('payload', JSON.stringify({ provider: 'openai', key: 'fixture-key-never-used' }));
    const response = await fetch('/settings/inference?/connectKey', { method: 'POST', headers: { 'x-sveltekit-action': 'true' }, body });
    return (await response.json()).type;
  })).toBe('success');
  let answer: () => void = () => {};
  const asked = new Promise<void>(resolve => { answer = resolve; });
  await page.route('**/api/assistant/threads/*/messages', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    await asked;
    const message = (id: string, role: string, content: string) => ({ id, threadId: 'fixture', role, content, createdAt: new Date().toISOString() });
    await route.fulfill({ json: { inProgress: false, userMessage: message('sent', 'user', 'How many?'), assistantMessage: message('reply', 'assistant', 'You have **3** left.') } });
  });
  await page.evaluate(() => window.__m5ModelContext!.execute('languages_locale_set', { locale: 'en' }));
  await page.waitForFunction(() => document.documentElement.lang === 'en');
  await page.goto('/?assistant=1', { waitUntil: 'networkidle' });
  // Offered without a click, and off.
  const speak = page.getByRole('switch', { name: 'Speak replies' });
  expect(await speak.isChecked()).toBe(false);
  await speak.press('Space');
  // The conversation starts by itself: there is only a message to write.
  const box = page.getByRole('textbox', { name: 'Message' });
  await expect.poll(() => box.isEnabled(), { timeout: 15_000 }).toBe(true);
  await box.fill('How many?');
  await box.press('Enter');
  const reloaded = page.waitForResponse(response => response.url().includes('__data.json'));
  answer();
  await reloaded;
  const spoken = () => page.evaluate(() => (window as any).__spoken);
  await expect.poll(spoken, { timeout: 15_000 }).toEqual(['You have 3 left.']);
  await page.waitForLoadState('networkidle');
  expect(await spoken()).toEqual(['You have 3 left.']);
}

export function proveCookbookApply(name: string) {
  return proveAppliedHost(name, false);
}

export function proveProductionStarter(name: string) {
  return proveAppliedHost(name, true);
}

async function proveAppliedHost(name: string, production: boolean) {
  const temp = realpathSync(
    mkdtempSync(join(tmpdir(), 'smrt-cookbook-host-')),
  );
  try {
    const text = readFileSync(
      join(
        repository,
        'packages/core/src/cookbook/__fixtures__',
        `${name}.cookbook.json`,
      ),
      'utf8',
    );
    const index = await resolveRecipeIndex(parseForResolution(text), {
      dir: repository,
      registry: false,
    });
    const report = validateCookbookText(text, index);
    expect(report.errors).toEqual([]);
    if (!report.cookbook) throw new Error('Fixture validation failed');
    const declared = report.cookbook;
    const estimate = '@happyvertical/smrt-commerce:Estimate';
    const composition = production
      ? {
          ...declared,
          features: [...declared.features, estimate],
          exposure: { ...declared.exposure, [estimate]: ['api' as const] },
        }
      : declared;
    const root = join(temp, `second-${name}`);
    // Real pnpm resolves external tooling; every SMRT package uses the checkout.
    // Apply performs install and build itself, including subclass generation.
    const cliVersion = JSON.parse(
      readFileSync(join(repository, 'packages/cli/package.json'), 'utf8'),
    ).version;
    const oldRoot = process.env.SMRT_ROOT;
    process.env.SMRT_ROOT = repository;
    try {
      const result = applyCookbook({
        cookbook: composition,
        packages: report.packages,
        hostedModels: report.hostedModels,
        runtimeComposition: !production,
        dir: root,
        cliVersion,
        installOutput: 'stderr',
      });
      expect(result.installed).toBe(true);
    } finally {
      if (oldRoot === undefined) delete process.env.SMRT_ROOT;
      else process.env.SMRT_ROOT = oldRoot;
    }
    // Build alone does not check inherited route-to-layout data contracts.
    // Without SMRT_ROOT pnpm sees other overrides and first swaps this checkout
    // for the published packages, so the check would run on released types.
    execFileSync('pnpm', ['typecheck'], {
      cwd: root,
      env: { ...process.env, SMRT_ROOT: repository },
      stdio: 'inherit',
    });
    for (const name of report.packages)
      expect(
        existsSync(join(root, 'node_modules', name, 'package.json')),
      ).toBe(true);
    const applied = JSON.parse(
      readFileSync(join(root, 'package.json'), 'utf8'),
    );
    for (const name of Object.keys({
      ...applied.dependencies,
      ...applied.devDependencies,
    })) {
      if (name.startsWith('@happyvertical/smrt-'))
        expect(realpathSync(join(root, 'node_modules', name))).toMatch(
          `${realpathSync(repository)}/packages/`,
        );
    }
    const prepared = JSON.parse(
      readFileSync(join(root, '.smrt/host-options.json'), 'utf8'),
    );
    expect(prepared.expose).toContain('@happyvertical/smrt-profiles:Profile');
    if (production) {
      expect(prepared.expose).toEqual(report.hostedModels);
      expect(prepared.expose).not.toContain('@happyvertical/smrt-commerce:Lease');
      expect(prepared.expose).not.toContain(estimate);
      expect(existsSync(join(root, 'smrt.cookbook.json'))).toBe(false);
      expect(readFileSync(join(root, 'src/lib/ApplicationShell.svelte'), 'utf8')).toContain('<AppShell');
    } else {
      expect(prepared.expose).toContain('@happyvertical/smrt-commerce:Lease');
    }
    expect(prepared.generationSnapshot.path).toMatch(
      /^\.smrt\/host-snapshots\/[a-f0-9]{64}\.json$/,
    );
    expect(
      readFileSync(join(root, 'src/lib/objects/profiles/Profile.ts'), 'utf8'),
    ).toContain('class Profile extends ProfileBase');
    const fixture = '.smrt/test-recipe-source.json';
    if (production) writeFileSync(join(root, fixture), JSON.stringify(composition));
    const app = await loadCookbookApp({ root, ...(production ? { file: fixture } : {}) });
    if (production) rmSync(join(root, fixture));
    const shell = buildCookbookShell(app);
    const entries = [...shell.entries.values()];
    const labels = new Set([
      ...app.catalog.recipes.flatMap((recipe) =>
        recipe.nav.map((entry) => entry.label),
      ),
      ...entries.filter((entry) => !entry.recipeId).map((entry) => entry.label),
      ...Object.values(app.cookbook.layout?.items ?? {}).map(
        (item) => item.label,
      ),
    ]);
    const rawNames = app.catalog.models.map((model) => model.name);
    const sectionLabels = new Set([
      ...app.catalog.recipes.map(
        (recipe) =>
          recipe.section?.label ?? recipe.group?.label ?? recipe.label,
      ),
      ...shell.sections
        .filter((section) => section.recipeIds.length === 0)
        .map((section) => section.label),
      ...Object.values(app.cookbook.layout?.sections ?? {}).map(
        (section) => section.label,
      ),
      ...(app.cookbook.layout?.customSections ?? []).map(
        (section) => section.label,
      ),
    ]);
    const visibleNav = applyShellLayout(
      [],
      shell.navGroups,
      undefined,
      shell.layout,
    );
    for (const section of visibleNav.groups) {
      expect(sectionLabels.has(section.heading), section.heading).toBe(true);
      expect(section.heading).not.toMatch(/Profile/);
      expect(rawNames).not.toContain(section.heading);
      for (const item of section.items)
        expect(labels.has(item.label), item.label).toBe(true);
    }

    for (const entry of entries) {
      expect(labels.has(entry.label), entry.label).toBe(true);
      expect(entry.label).not.toMatch(/Profile/);
      if (entry.recipeId) expect(rawNames).not.toContain(entry.label);
    }
    expect(
      shell.sections.some((section) => section.id === 'section:people'),
    ).toBe(false);
    writeFileSync(
      join(root, '.smrt/navigation-proof.json'),
      JSON.stringify({
        entries: entries.map((entry) => ({
          path: entry.path,
          label: entry.label,
          recipeOwned: !!entry.recipeId,
        })),
        rawNames,
        layout: app.cookbook.layout,
      }),
    );
    const bootFile = join(root, '.smrt/boot-proof.mjs');
    writeFileSync(bootFile, boot);
    const env = {
      ...process.env,
      SMRT_RUNTIME_PROFILE: 'local',
      SMRT_TEST_COOKBOOK: name,
      SMRT_TEST_COMPOSITION: production ? 'production' : 'runtime',
      SMRT_DATA_DIR: join(temp, 'private-data'),
      SMRT_DESKTOP_OWNER_LINK_SECRET: 'fixture-launch-secret-never-published',
      HOST: '127.0.0.1',
      ORIGIN: 'http://127.0.0.1:4999',
    };
    const output = execFileSync(process.execPath, [bootFile], {
      cwd: root,
      timeout: 120_000,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const result = JSON.parse(output.trim().split('\n').at(-1) ?? '');
    expect(result.sections.length).toBeGreaterThan(0);
    process.stdout.write(`${name} sections: ${result.sections.join(', ')}\n`);
    if (name === 'bakery' && !production) {
      proveGraduationRollback(root, env);
      process.stdout.write('Bakery graduation and rollback preserved routes, preferences and REST/MCP access\n');
      await proveBakeryHydration(root, temp);
      await proveDevReload(root, temp);
      const modelFile = join(root, 'src/lib/objects/profiles/Profile.ts');
      const edited = readFileSync(modelFile, 'utf8')
        .replace('import { smrt }', 'import { field, smrt }')
        .replace(
          'extends ProfileBase {}',
          "extends ProfileBase { @field() nickname = ''; }",
        );
      writeFileSync(modelFile, edited);
      const configFile = join(root, 'smrt.cookbook.json');
      const customized = JSON.parse(readFileSync(configFile, 'utf8'));
      const pkg = JSON.parse(
        readFileSync(join(root, 'package.json'), 'utf8'),
      );
      customized.models = {
        version: 1,
        packageName: pkg.name,
        lists: Object.fromEntries([
          [
            'Notes',
            {
              label: 'Notes',
              icon: 'file-text',
              displayField: 'title',
              fields: { title: { type: 'text' } },
            },
          ],
        ]),
        fields: {},
      };
      customized.policies[0] = {
        ...customized.policies[0],
        label: 'My wording',
      };
      writeFileSync(configFile, `${JSON.stringify(customized, null, 2)}\n`);
      const preview = applyCookbook({
        cookbook: report.cookbook,
        packages: report.packages,
        dir: root,
        cliVersion,
        install: false,
        dryRun: true,
      });
      expect(preview.plan.cookbookDiff.after.models).toEqual(
        customized.models,
      );
      process.env.SMRT_ROOT = repository;
      try {
        applyCookbook({
          cookbook: report.cookbook,
          packages: report.packages,
          dir: root,
          cliVersion,
          installOutput: 'stderr',
        });
      } finally {
        if (oldRoot === undefined) delete process.env.SMRT_ROOT;
        else process.env.SMRT_ROOT = oldRoot;
      }
      expect(readFileSync(modelFile, 'utf8')).toBe(edited);
      expect(JSON.parse(readFileSync(configFile, 'utf8'))).toEqual(
        preview.plan.cookbookDiff.after,
      );
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
