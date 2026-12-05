#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { collectVisibleFields, checkLiveFields, checkSettingsCatalogEligibility } from './field-localization.mjs';
import { workspaceRoot } from './message-catalogs.mjs';

const revision = { head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: workspaceRoot, encoding: 'utf8' }).trim(), status: execFileSync('git', ['status', '--porcelain=v1'], { cwd: workspaceRoot, encoding: 'utf8' }).trim().split('\n').filter(Boolean) };
const artifacts = new Map();
const hooks = registerHooks({ load(url, context, nextLoad) {
  const result = nextLoad(url, context);
  if (url.startsWith('file:')) {
    const file = fileURLToPath(url);
    if (file.startsWith(path.join(workspaceRoot, 'packages') + path.sep) && file.includes(`${path.sep}dist${path.sep}`)) artifacts.set(path.relative(workspaceRoot, file), createHash('sha256').update(typeof result.source === 'string' || Buffer.isBuffer(result.source) ? result.source : readFileSync(file)).digest('hex'));
  }
  return result;
} });
const inventory = await collectVisibleFields();
const file = path.join(workspaceRoot, 'scripts/interface-field-localization.json');
if (process.argv.includes('--write-scope')) writeFileSync(file, `${JSON.stringify(inventory, null, 2)}\n`);
else {
  const expected = JSON.parse(readFileSync(file, 'utf8'));
  if (JSON.stringify(inventory) !== JSON.stringify(expected)) throw new Error('Field localization source scope changed; review declared/inherited/security/system provenance and regenerate its exact ledger');
}
const live = await checkLiveFields(inventory);
const settingsEligibility = await checkSettingsCatalogEligibility(live);
const inherited = JSON.parse(readFileSync(path.join(workspaceRoot, 'scripts/interface-live-field-localization.json'), 'utf8'));
if (JSON.stringify(live.liveOnlyFields) !== JSON.stringify(inherited.fields)) throw new Error('Live-only imported/inherited stock field scope changed; review its exact source provenance and owning maps');
console.log(`Field proof revision: ${revision.head}; dirty paths: ${revision.status.length}; actual loaded published artifact hashes: ${artifacts.size}; AOT/runtime inherited-help differences: ${live.metadataDifferences.length}`);
console.log(`Stock field localization: ${inventory.fields.length} source identities; ${live.fields.length + live.liveOnlyFields.length} individual public-field-definition/policy/exact-Spanish cases (${live.liveOnlyFields.length} resolved inherited beyond isolated source scan); ${live.excluded.length} documented private fixture occurrences`);

const expectedVisibility = JSON.parse(readFileSync(path.join(workspaceRoot, 'scripts/interface-field-surface-visibility.json'), 'utf8'));
const ordinarySettings = settingsEligibility.rows.filter(row => !settingsEligibility.eligibleBeyondReviewedRegistry.includes(`${row.objectRef}.${row.field}`)).map(row => `${row.objectRef}.${row.field}`).sort();
const expectedResidualIds = expectedVisibility.declaredNotSettingsButPlannerEligible.map(row => `${row.objectRef}.${row.field}`).sort();
if (JSON.stringify(ordinarySettings) !== JSON.stringify(expectedVisibility.settingsOrdinaryIds) || JSON.stringify([...settingsEligibility.declaredButNotEligible].sort()) !== JSON.stringify(expectedResidualIds)) throw new Error('Actual Settings ordinary/residual visibility scope changed');
const actualSynthetic = settingsEligibility.rows.filter(row => settingsEligibility.eligibleBeyondReviewedRegistry.includes(`${row.objectRef}.${row.field}`));
if (JSON.stringify(actualSynthetic) !== JSON.stringify(expectedVisibility.settingsSyntheticContexts)) throw new Error('Actual Settings synthetic presentation contexts changed');
const { catalog: plannerCatalog, hasScreen } = await import(path.join(workspaceRoot, 'packages/planner/dist/catalog/index.js'));
for (const row of expectedVisibility.declaredNotSettingsButPlannerEligible) {
  const model = plannerCatalog.packages.flatMap(pkg => pkg.models).find(model => model.id === row.objectRef);
  if (!model || !hasScreen(model) || !model.fields.some(field => field.name === row.field && !field.system)) throw new Error(`${row.objectRef}.${row.field}: Settings residual lost actual published Planner visibility`);
}
console.log(`Actual stock Settings metadata eligibility: ${settingsEligibility.eligible} fields over ${settingsEligibility.pages} pages; ${settingsEligibility.declaredButNotEligible.length} reviewed defaults independently reached in Planner; ${settingsEligibility.eligibleBeyondReviewedRegistry.length} separate reviewed synthetic contexts; no exhaustive DOM claim`);
console.log(`Visibility qualification: ${ordinarySettings.length} ordinary Settings fields; ${actualSynthetic.length} separate synthetic contexts; ${expectedResidualIds.length} qualified-registry-ambiguous defaults independently reached through published Planner metadata`);

hooks.deregister();
const evidenceIndex = process.argv.indexOf('--evidence');
if (evidenceIndex !== -1) {
  const currentHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: workspaceRoot, encoding: 'utf8' }).trim();
  if (currentHead !== revision.head) throw new Error('Revision changed during field localization proof');
  writeFileSync(process.argv[evidenceIndex + 1], `${JSON.stringify({ command: ['node', ...process.argv.slice(1)], revision, sourceScopeSha256: createHash('sha256').update(JSON.stringify(inventory)).digest('hex'), sourceFields: inventory.fields, loadedPublishedArtifacts: Object.fromEntries([...artifacts].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)), result: { source: inventory.fields.length, passed: live.fields.length + live.liveOnlyFields.length, directSourcePassed: live.fields.length, liveOnlyFields: live.liveOnlyFields, excluded: live.excluded, metadataDifferences: live.metadataDifferences, settingsEligibility } }, null, 2)}\n`);
}
