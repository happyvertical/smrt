#!/usr/bin/env node
/**
 * Component root hooks: `data-smrt-component` on the root element(s) of every
 * exported Svelte component.
 *
 *   node scripts/component-roots.mjs --report   classify exported components (no writes)
 *   node scripts/component-roots.mjs --write    codemod: add the hook to root elements (idempotent)
 *   node scripts/component-roots.mjs --check    lint gate: fail if a root element lacks its hook
 *
 * Definitions:
 *   - Exported: reachable from a package.json `exports`/`main` entry through
 *     `export … from` statements (see exportedComponents()).
 *   - Root elements: elements in the component's template that are not nested
 *     inside another element. Elements inside `{#if}`, `{#each}`, `{#key}` and
 *     `{#await}` branches count; snippets and child-component slot content do not
 *     (a child's own element is its rendered root; only a transparent provider
 *     that renders just its children passes slot content through).
 *   - Hook value: the component's file basename (no package prefix).
 *   - Placement: after the element's last attribute, so a `{...rest}` spread
 *     earlier in the tag cannot override the component's own value. A consumer
 *     `data-smrt-component` passed through `rest` is therefore overridden by the
 *     component. Explicit `NO_ROOT_ELEMENT` entries are the only exceptions.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const HOOK = 'data-smrt-component';

/**
 * Exported components whose template has no root element of their own: the
 * rendered root belongs to a child component, or the template renders nothing.
 * Keyed by repo-relative path; the reason is mandatory and reviewed.
 */
const CHILD = 'wrapper: template is one child component; its rendered root carries the child hook (slot content is never a root)';
const SLOT = 'renders slot/snippet content only; no element of its own';
const NONE = 'template renders no DOM of its own';
export const NO_ROOT_ELEMENT = {
  'packages/smrt-ui/src/i18n/Trans.svelte': 'renders text/expression only; no element of its own',
  'packages/smrt-ui/src/components/forms/CountrySelect.svelte': CHILD,
  'packages/smrt-ui/src/components/forms/CurrencySelect.svelte': CHILD,
  'packages/smrt-ui/src/components/forms/ProvinceSelect.svelte': CHILD,
  'packages/smrt-ui/src/components/feedback/Drawer.svelte': CHILD,
  'packages/smrt-ui/src/components/feedback/ConfirmGate.svelte': CHILD,
  'packages/smrt-ui/src/components/permissions/PermissionCheck.svelte': SLOT,
  'packages/smrt-svelte/src/components/app/RuntimeDiagnosticsWebMcp.svelte': NONE,
  'packages/smrt-svelte/src/web/PageActionTools.svelte': CHILD,
  'packages/smrt-svelte/src/components/workspace/admin-shell/ActivityBadge.svelte': CHILD,
  'packages/smrt-svelte/src/components/workspace/admin-shell/ShellDockTool.svelte': NONE,
  'packages/smrt-svelte/src/components/cookbook/CookbookApp.svelte': CHILD,
  'packages/smrt-svelte/src/components/assistant-tools/AssistantConversationTools.svelte': CHILD,
  'packages/smrt-svelte/src/components/cookbook/CookbookRoutePage.svelte': CHILD,
  'packages/projects/src/svelte/questions/ProjectQuestionTools.svelte': CHILD,
  'packages/projects/src/svelte/work-items/WorkItemTools.svelte': NONE,
  'packages/smrt-svelte/src/components/command-palette/CommandPalette.svelte': CHILD,
  'packages/smrt-svelte/src/components/settings/PhonePages.svelte': CHILD,
  'packages/smrt-svelte/src/Provider.svelte': SLOT,
  'packages/projects/src/svelte/questions/ProjectQuestionReviewModal.svelte': CHILD,
  'packages/ingestion/src/svelte/components/IntakeInbox.svelte': CHILD,
  'packages/ingestion/src/svelte/components/IntakeReview.svelte': CHILD,
  'packages/ingestion/src/svelte/components/IntakeWorkspace.svelte': CHILD,
  'packages/commerce/src/svelte/components/CustomerSelect.svelte': CHILD,
  'packages/commerce/src/svelte/components/InvoiceEditor.svelte': CHILD,
  'packages/commerce/src/svelte/components/InvoiceRecordScreen.svelte': CHILD,
  'packages/commerce/src/svelte/components/VendorSelect.svelte': CHILD,
  'packages/chat/src/svelte/components/shared/Avatar.svelte': CHILD,
  'packages/chat/src/svelte/components/shared/ReactionPicker.svelte': CHILD,
  'packages/smrt-svelte/src/browser-ai/svelte/components/AILoadingOverlay.svelte': CHILD,
  'packages/smrt-svelte/src/browser-ai/svelte/components/CapabilityGate.svelte': SLOT,
  'packages/projects/src/svelte/ProjectBoard.svelte': CHILD,
  'packages/jobs/src/svelte/components/JobStatusBadge.svelte': CHILD,
  'packages/fields/src/svelte/components/AdvancedFields.svelte': CHILD,
  'packages/fields/src/svelte/components/FieldPolicyProvider.svelte': SLOT,
  'packages/fields/src/svelte/components/ModeSwitch.svelte': CHILD,
  'packages/fields/src/svelte/components/ObjectFormSourceProvider.svelte': SLOT,
  'packages/content/src/svelte/components/ContentGovernanceTool.svelte': CHILD,
  'packages/agents/src/svelte/components/AgentScheduleForm.svelte': CHILD,
  'packages/agents/src/svelte/components/AgentSettingsForm.svelte': CHILD,
  'packages/assets/src/svelte/AssetDetail.svelte': CHILD,
  'packages/assets/src/svelte/CreateAssetModal.svelte': CHILD,
  'packages/chat/src/svelte/components/dialogs/RoomCreateDialog.svelte': CHILD,
  'packages/chat/src/svelte/components/shared/ModelPicker.svelte': CHILD,
  'packages/commerce/src/svelte/components/CustomerForm.svelte': CHILD,
  'packages/commerce/src/svelte/components/SellerIdentityForm.svelte': CHILD,
  'packages/commerce/src/svelte/components/VendorForm.svelte': CHILD,
  'packages/fields/src/svelte/components/FieldPolicyEditor.svelte': CHILD,
  'packages/fields/src/svelte/components/FieldPolicyGearButton.svelte': CHILD,
  'packages/inventory/src/svelte/AdjustStockForm.svelte': CHILD,
  'packages/inventory/src/svelte/LocationForm.svelte': CHILD,
  'packages/messages/src/svelte/components/AccountCard.svelte': CHILD,
  'packages/messages/src/svelte/components/MessageTypeBadge.svelte': CHILD,
  'packages/smrt-svelte/src/components/app/AppShell.svelte': CHILD,
  'packages/smrt-svelte/src/components/command-palette/CommandPaletteDialog.svelte': CHILD,
  'packages/smrt-svelte/src/components/command-palette/CommandPaletteTrigger.svelte': CHILD,
  'packages/smrt-svelte/src/components/overview/WidgetOptionsForm.svelte': CHILD,
  'packages/smrt-ui/src/components/layout/PageLayout.svelte': CHILD,
  'packages/smrt-ui/src/components/ui/IconToggle.svelte': CHILD,
  'packages/smrt-workbench/src/svelte/WorkbenchHost.svelte': CHILD,
  'packages/users/src/svelte/components/InviteUserModal.svelte': CHILD,
  'packages/users/src/svelte/components/MagicLinkForm.svelte': CHILD,
  'packages/users/src/svelte/components/SignInForm.svelte': CHILD,
  'packages/users/src/svelte/components/SignUpForm.svelte': CHILD,
  'packages/webhooks/src/svelte/WebhookAdmin.svelte': CHILD,
  'packages/agents/src/svelte/components/ScheduleStatusBadge.svelte': CHILD,
};

/**
 * Names of exported components that render only their children (the `SLOT`
 * entries above): they add no element, so the slot content authored in the
 * caller is rendered directly at the caller's root and stays a root. Any other
 * child component contributes its own element and never passes root-ness on.
 */
export const TRANSPARENT_COMPONENTS = new Set(
  Object.entries(NO_ROOT_ELEMENT)
    .filter(([, reason]) => reason === SLOT)
    .map(([file]) => basename(file, '.svelte')),
);

const requireFromUi = createRequire(join(ROOT, 'packages/smrt-ui/package.json'));
const { parse } = requireFromUi('svelte/compiler');

function listPackages(root) {
  const dir = join(root, 'packages');
  return readdirSync(dir)
    .map((name) => join(dir, name))
    .filter((p) => existsSync(join(p, 'package.json')) && existsSync(join(p, 'src')));
}

function exportTargets(pkgDir) {
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  const targets = new Set();
  const visit = (value) => {
    if (typeof value === 'string') targets.add(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  visit(pkg.exports);
  for (const field of ['main', 'module', 'svelte']) if (pkg[field]) targets.add(pkg[field]);
  const sources = new Set();
  for (const t of targets) {
    if (!t.startsWith('./dist/')) continue;
    if (t.endsWith('.svelte')) {
      sources.add(join(pkgDir, 'src', t.slice('./dist/'.length)));
      continue;
    }
    const rel = t.slice('./dist/'.length).replace(/\.(d\.ts|js)$/, '');
    for (const ext of ['.ts', '.js']) {
      const candidate = join(pkgDir, 'src', rel + ext);
      if (existsSync(candidate)) sources.add(candidate);
    }
    const idx = join(pkgDir, 'src', rel, 'index.ts');
    if (existsSync(idx)) sources.add(idx);
  }
  return [...sources];
}


function resolveSpecifier(fromFile, spec) {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), spec);
  if (base.endsWith('.svelte') && !existsSync(base + '.ts')) return { kind: 'svelte', path: base };
  const stripped = base.replace(/\.(js|ts)$/, '');
  for (const cand of [stripped + '.ts', stripped + '.js', join(stripped, 'index.ts')]) {
    if (existsSync(cand) && statSync(cand).isFile()) return { kind: 'ts', path: cand };
  }
  return null;
}

/** Map of absolute .svelte path -> component name (basename). */
export function exportedComponents(root = ROOT) {
  const found = new Map();
  const seen = new Set();
  const queue = listPackages(root).flatMap(exportTargets);
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (file.endsWith('.svelte')) {
      found.set(file, basename(file, '.svelte'));
      continue;
    }
    // Parse actual statements: commented examples and strings are not exports.
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const reexported = new Set();
    for (const statement of source.statements) {
      if (!ts.isExportDeclaration(statement)) continue;
      if (statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
        const hit = resolveSpecifier(file, statement.moduleSpecifier.text);
        if (hit?.kind === 'svelte') found.set(hit.path, basename(hit.path, '.svelte'));
        else if (hit) queue.push(hit.path);
      } else if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const entry of statement.exportClause.elements) {
          reexported.add((entry.propertyName ?? entry.name).text);
        }
      }
    }
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      if (!reexported.has(statement.importClause?.name?.text)) continue;
      const hit = resolveSpecifier(file, statement.moduleSpecifier.text);
      if (hit?.kind === 'svelte') found.set(hit.path, basename(hit.path, '.svelte'));
    }
  }
  return found;
}

/**
 * Control-flow blocks pass root-ness through. A root-level child component's
 * slot/children content does not, except for a transparent component
 * (TRANSPARENT_COMPONENTS: renders only its children and no element): any other
 * child's rendered root is its own element, which carries the child's hook, so
 * the slot elements are not this component's roots. Snippet bodies are not
 * rendered at the root and do not either.
 */
const BLOCK_FRAGMENTS = {
  IfBlock: ['consequent', 'alternate'],
  EachBlock: ['body', 'fallback'],
  KeyBlock: ['fragment'],
  AwaitBlock: ['pending', 'then', 'catch'],
};

/** Elements rendered at the component's root (not nested in another element). */
export function rootElements(fragment, transparent = TRANSPARENT_COMPONENTS) {
  const out = [];
  // Local snippets: a root-level {@render name()} renders the snippet's body at the root.
  const snippets = new Map();
  for (const node of fragment.nodes ?? []) {
    if (node.type === 'SnippetBlock') snippets.set(node.expression.name, node.body);
  }
  const rendering = new Set();
  const walk = (nodes) => {
    for (const node of nodes ?? []) {
      if (node.type === 'RegularElement' || node.type === 'SvelteElement') {
        if (!out.includes(node)) out.push(node);
        continue;
      }
      if (node.type === 'RenderTag') {
        const name = node.expression?.callee?.name;
        if (snippets.has(name) && !rendering.has(name)) {
          rendering.add(name);
          walk(snippets.get(name).nodes);
          rendering.delete(name);
        }
        continue;
      }
      if (node.type === 'Component' && transparent.has(node.name)) {
        walk(node.fragment?.nodes);
        continue;
      }
      for (const key of BLOCK_FRAGMENTS[node.type] ?? []) {
        const child = node[key];
        if (child && Array.isArray(child.nodes)) walk(child.nodes);
      }
    }
  };
  walk(fragment.nodes);
  return out;
}

/** Root elements of a component's source text (exported for tests). */
export function rootsOf(source) {
  return rootElements(parse(source, { modern: true }).fragment);
}

/** Hook value on an element, or undefined when absent. Dynamic values yield null. */
export function hookOf(element) {
  const attr = element.attributes.find((a) => a.type === 'Attribute' && a.name === HOOK);
  if (!attr) return undefined;
  if (attr.value === true) return '';
  if (Array.isArray(attr.value) && attr.value.every((v) => v.type === 'Text')) {
    return attr.value.map((v) => v.data).join('');
  }
  return null;
}

/** Insertion offset for a new attribute: after the last attribute, else after the tag name. */
function insertionOffset(element) {
  if (element.attributes.length > 0) return element.attributes.at(-1).end;
  const name = element.type === 'SvelteElement' ? 'svelte:element' : element.name;
  return element.start + 1 + name.length;
}

function parseComponent(file) {
  return parse(readFileSync(file, 'utf8'), { modern: true });
}

/** Lint: { file, name, problems[] } for every exported component. */
export function checkAll(root = ROOT) {
  const results = [];
  for (const [file, name] of exportedComponents(root)) {
    const rel = relative(root, file);
    if (!existsSync(file)) {
      results.push({ rel, name, problems: ['exported component source is missing; build its generator before checking roots'], generated: true });
      continue;
    }
    const roots = rootElements(parseComponent(file).fragment);
    const problems = [];
    if (roots.length === 0 && !(rel in NO_ROOT_ELEMENT)) {
      problems.push(`no root element and not in NO_ROOT_ELEMENT`);
    }
    for (const el of roots) {
      const value = hookOf(el);
      if (value !== name) {
        problems.push(`line ${el.start}: <${el.name ?? 'svelte:element'}> ${HOOK}=${value === undefined ? 'missing' : JSON.stringify(value)} (want "${name}")`);
      }
    }
    results.push({ rel, name, roots: roots.length, problems });
  }
  return results;
}

function report() {
  return checkAll().map((r) => `${r.generated ? 'generated-missing' : r.roots === 0 ? 'no-root' : `roots=${r.roots}`}\t${r.rel}\t${r.problems.join('; ')}`);
}

function writeHooks() {
  const results = [];
  for (const [file, name] of exportedComponents()) {
    if (!existsSync(file)) continue;
    const roots = rootElements(parseComponent(file).fragment);
    const edits = [];
    for (const el of roots) {
      const value = hookOf(el);
      if (value === name) continue; // idempotent
      if (value !== undefined) {
        results.push({ file: relative(ROOT, file), conflict: `existing ${HOOK}=${JSON.stringify(value)}` });
        continue;
      }
      edits.push({ at: insertionOffset(el), text: ` ${HOOK}="${name}"` });
    }
    if (edits.length === 0) continue;
    let text = readFileSync(file, 'utf8');
    for (const e of edits.sort((a, b) => b.at - a.at)) {
      text = text.slice(0, e.at) + e.text + text.slice(e.at);
    }
    writeFileSync(file, text);
    results.push({ file: relative(ROOT, file), edited: edits.length });
  }
  return results;
}

function main(mode) {
  if (mode === '--report') {
    console.log(report().join('\n'));
  } else if (mode === '--write') {
    console.log(JSON.stringify(writeHooks(), null, 2));
  } else if (mode === '--check') {
    const failing = checkAll().filter((r) => r.problems.length > 0);
    for (const r of failing) for (const p of r.problems) console.error(`${r.rel}: ${p}`);
    if (failing.length) {
      console.error(`\n${failing.length} exported component(s) fail the ${HOOK} root gate.`);
      process.exit(1);
    }
    console.log(`All exported components carry ${HOOK} on their root element(s).`);
  } else {
    console.error('usage: component-roots.mjs --report | --write | --check');
    process.exit(2);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2]);
}
