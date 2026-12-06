#!/usr/bin/env node
/** Keep the complete package ownership classification closed as source changes. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { collectPackageMessages, sourceFiles, workspaceRoot } from './message-catalogs.mjs';

const classification = JSON.parse(readFileSync(path.join(workspaceRoot, 'scripts/interface-localization-scope.json'), 'utf8'));
const packages = readdirSync(path.join(workspaceRoot, 'packages')).filter((name) => existsSync(path.join(workspaceRoot, 'packages', name, 'package.json'))).sort();
if (JSON.stringify(packages) !== JSON.stringify(Object.keys(classification).sort())) throw new Error('Every workspace package needs an explicit interface localization classification');
for (const name of packages) {
  const record = classification[name];
  if (!record.reason || !['interface', 'host', 'framework'].includes(record.kind)) throw new Error(`${name}: invalid localization scope classification`);
  const root = path.join(workspaceRoot, 'packages', name);
  const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const privateProtocolFixture = name === 'mcp-conformance-fixture' && manifest.private === true;
  const hasInterface = !privateProtocolFixture && (collectPackageMessages(root).size > 0 || sourceFiles(path.join(root, 'src')).some((file) => file.endsWith('.svelte')));
  if (hasInterface && record.kind === 'framework') throw new Error(`${name}: new interface source needs an owning catalog and interface classification`);
  if (record.kind === 'interface' && !manifest.exports?.['./i18n/catalog']) throw new Error(`${name}: interface package lacks explicit pure catalog export`);
}
const baseline = JSON.parse(readFileSync(path.join(workspaceRoot, 'scripts/hardcoded-strings-baseline.json'), 'utf8'));
if (Object.keys(baseline).length) throw new Error('Interface adoption is incomplete: legacy markup allowances remain');
console.log(`Closed interface localization classification: ${packages.length} packages; no legacy markup allowances`);
