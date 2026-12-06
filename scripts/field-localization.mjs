/** Exact stock field-policy source scope and live public metadata proof. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { workspaceRoot } from './message-catalogs.mjs';

const systemNames = new Set(['id', 'slug', 'context', 'createdAt', 'created_at', 'updatedAt', 'updated_at', 'deletedAt', 'deleted_at', 'tenantId', 'tenant_id']);
const formTypes = new Set(['text', 'integer', 'decimal', 'boolean', 'datetime', 'json', 'foreignKey', 'crossPackageRef']);
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const hint = (field, name) => field[name] !== undefined ? field[name] : field._meta?.[name];

export async function collectVisibleFields(root = workspaceRoot) {
  const { OxcScanner, ManifestAdapter } = await import(pathToFileURL(path.join(root, 'packages/scanner/dist/index.js')).href);
  const result = { packages: {}, fields: [], excluded: [] };
  for (const directory of readdirSync(path.join(root, 'packages')).sort()) {
    const packageRoot = path.join(root, 'packages', directory);
    const packageFile = path.join(packageRoot, 'package.json'); if (!existsSync(packageFile)) continue;
    const manifest = read(packageFile);
    const scanner = new OxcScanner({ cwd: packageRoot, include: ['src/**/*.ts'], exclude: ['**/*.test.ts', '**/*.spec.ts', '**/__tests__/**', '**/test-support/**', '**/fixtures/**', '**/*.d.ts', '**/catalog.generated.ts'] });
    const { results, resolved } = await scanner.scanAndResolve();
    if (results.errors.length) throw new Error(`${manifest.name}: source metadata scan failed: ${results.errors.map((error) => error.message).join('; ')}`);
    const scanned = new ManifestAdapter().toManifest(resolved, { packageName: manifest.name, typeAliases: results.typeAliases, recipes: results.recipes });
    let fields = 0;
    for (const [objectRef, object] of Object.entries(scanned.objects)) {
      const config = object.decoratorConfig ?? {};
      const table = config.tableName ?? object.tableName ?? object.collection ?? '';
      if (config.visibility === 'internal' || String(table).startsWith('_smrt_')) {
        result.excluded.push({ package: directory, objectRef, reason: config.visibility === 'internal' ? 'internal-object' : 'system-table' }); continue;
      }
      for (const [name, definition] of Object.entries(object.fields ?? {})) {
        const meta = definition._meta ?? {};
        const reason = systemNames.has(name) ? 'system-name' : meta.__smrtSystemField === true ? 'system-field' : definition.sensitive || meta.sensitive ? 'sensitive' : definition.transient || meta.transient ? 'transient' : definition.readPermission || meta.readPermission ? 'read-permission' : !formTypes.has(definition.type) ? 'non-addressable-form-type' : null;
        if (reason) { result.excluded.push({ package: directory, objectRef, field: name, reason }); continue; }
        const declared = object.filePath;
        if (!declared) throw new Error(`${objectRef}: missing source provenance`);
        const file = path.isAbsolute(declared) ? path.relative(root, declared).split(path.sep).join('/') : declared.startsWith('packages/') ? declared : path.posix.join('packages', directory, declared);
        if (file.startsWith('../')) throw new Error(`${objectRef}: source provenance escapes the workspace`);
        if (!existsSync(path.join(root, file))) throw new Error(`${objectRef}: source path is not in the workspace: ${file}`);
        result.fields.push({ package: directory, packageName: manifest.name, objectRef, field: name, type: definition.type, sourcePath: file, sourceSha256: hash(path.join(root, file)), description: hint(definition, 'description') ?? null, labelKey: hint(definition, 'labelKey') ?? null, labelKeyPresent: hint(definition, 'labelKey') !== undefined, descriptionKey: hint(definition, 'descriptionKey') ?? null, descriptionKeyPresent: hint(definition, 'descriptionKey') !== undefined });
        fields++;
      }
    }
    result.packages[directory] = { packageName: manifest.name, fields };
  }
  result.fields.sort((a, b) => `${a.objectRef}.${a.field}` < `${b.objectRef}.${b.field}` ? -1 : `${a.objectRef}.${a.field}` > `${b.objectRef}.${b.field}` ? 1 : 0);
  result.excluded.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'));
  return result;
}

function moduleEntry(exported) {
  if (typeof exported === 'string') return exported;
  if (!exported || typeof exported !== 'object') return undefined;
  return moduleEntry(exported.node) ?? moduleEntry(exported.import) ?? moduleEntry(exported.default);
}

export async function checkLiveFields(inventory, root = workspaceRoot) {
  const { ObjectRegistry } = await import(pathToFileURL(path.join(root, 'packages/core/dist/index.js')).href);
  const { resolveFieldPolicyLayers, fieldPolicyLabel, fieldPolicyHelp, getCodeSeedGroup } = await import(pathToFileURL(path.join(root, 'packages/fields/dist/policy.js')).href);
  const loaded = new Map(); const fields = []; const excluded = []; const metadataDifferences = [];
  const sourceIdentities = new Set(inventory.fields.map((row) => `${row.objectRef}.${row.field}`));
  for (const row of inventory.fields) {
    const packageRoot = path.join(root, 'packages', row.package);
    const manifest = read(path.join(packageRoot, 'package.json'));
    if (row.package === 'mcp-conformance-fixture' && manifest.private === true) {
      excluded.push({ ...row, reason: 'Private CI-only MCP executable fixture, explicitly never published per owning AGENTS.md; no shipped UI host.' }); continue;
    }
    if (!loaded.has(row.package)) {
      // Some triple-purpose packages deliberately expose a browser root. Use
      // their documented public server models subpath when one is declared.
      const metadataSubpath = manifest.exports?.['./models'] ? './models' : '.';
      const entry = moduleEntry(manifest.exports?.[metadataSubpath]) ?? manifest.main;
      if (!entry) throw new Error(`${row.packageName}: no public model metadata entry`);
      await import(pathToFileURL(path.resolve(packageRoot, entry)).href);
      const catalogEntry = moduleEntry(manifest.exports?.['./i18n/catalogs']);
      if (!catalogEntry) throw new Error(`${row.packageName}: visible framework fields lack a required-production pure catalog inventory`);
      const { packageCatalogs } = await import(pathToFileURL(path.resolve(packageRoot, catalogEntry)).href);
      const messages = packageCatalogs.flatMap((catalog) => catalog.messages);
      const english = new Map(messages.filter((message) => message.locale === 'en').map((message) => [message.key, message.template]));
      const spanish = new Map(messages.filter((message) => message.locale === 'es').map((message) => [message.key, message.template]));
      const translate = Object.assign((key) => spanish.get(key) ?? key, { hasMessage: (key) => spanish.has(key) });
      loaded.set(row.package, { metadataSubpath, english, spanish, translate });
    }
    const { metadataSubpath, english, spanish, translate } = loaded.get(row.package);
    const definitions = await ObjectRegistry.getAllFields(row.objectRef);
    if (!definitions.has(row.field)) throw new Error(`${row.objectRef}.${row.field}: source field absent from built public registry`);
    const actualDefinition = definitions.get(row.field);
    if (getCodeSeedGroup(actualDefinition) !== null) throw new Error(`${row.objectRef}.${row.field}: new reachable stock ui.group caption requires owning localization/provenance review`);
    if ((actualDefinition.description ?? null) !== row.description) metadataDifferences.push({ objectRef: row.objectRef, field: row.field, sourcePath: row.sourcePath, sourceDescription: row.description, liveDescription: actualDefinition.description ?? null, liveDescriptionKey: actualDefinition.descriptionKey ?? null });
    for (const key of ['labelKey', 'descriptionKey']) if (row[`${key}Present`] && actualDefinition[key] !== row[key]) throw new Error(`${row.objectRef}.${row.field}: built registry ${key} differs from current source metadata`);
    const policy = resolveFieldPolicyLayers(row.objectRef, definitions, []).fields[row.field];
    if (!policy?.labelKey || !spanish.has(policy.labelKey) || fieldPolicyLabel(policy, translate) !== spanish.get(policy.labelKey)) throw new Error(`${row.objectRef}.${row.field}: known exact Spanish label is not reachable`);
    if ((row.description || actualDefinition.description) && (!policy.helpKey || !spanish.has(policy.helpKey) || fieldPolicyHelp(policy, translate) !== spanish.get(policy.helpKey) || (actualDefinition.description && english.get(policy.helpKey) !== actualDefinition.description))) throw new Error(`${row.objectRef}.${row.field}: sourced exact Spanish help is not reachable`);
    const custom = resolveFieldPolicyLayers(row.objectRef, definitions, [{ layer: 'tenant', rows: new Map([[row.field, { fieldName: row.field, label: 'Host label', help: 'Host help' }]]) }]).fields[row.field];
    if (custom.labelKey !== undefined || custom.helpKey !== undefined || fieldPolicyLabel(custom, translate) !== 'Host label' || fieldPolicyHelp(custom, translate) !== 'Host help') throw new Error(`${row.objectRef}.${row.field}: tenant text lost its provenance`);
    const sameLabel = english.get(policy.labelKey);
    const sameHelp = english.get(policy.helpKey) ?? row.description ?? 'Host help';
    const same = resolveFieldPolicyLayers(row.objectRef, definitions, [{ layer: 'tenant', rows: new Map([[row.field, { fieldName: row.field, label: sameLabel, help: sameHelp }]]) }]).fields[row.field];
    if (same.labelKey !== undefined || same.helpKey !== undefined || fieldPolicyLabel(same, translate) !== sameLabel || fieldPolicyHelp(same, translate) !== sameHelp) throw new Error(`${row.objectRef}.${row.field}: equal-looking tenant text was incorrectly inferred as code-owned`);
    fields.push({ package: row.package, objectRef: row.objectRef, field: row.field, metadataSubpath, labelKey: policy.labelKey, helpKey: policy.helpKey ?? null });
  }
  const liveOnlyFields = []; const seenLiveFields = new Set(); const owningManifests = new Map();
  for (const registered of ObjectRegistry.getPublicClasses().values()) {
    const objectRef = registered.qualifiedName;
    if (!objectRef || ObjectRegistry.getTableName(objectRef)?.startsWith('_smrt_')) continue;
    const directory = [...loaded.keys()].find((name) => inventory.packages[name].packageName === objectRef.split(':')[0]);
    if (!directory) continue;
    const definitions = await ObjectRegistry.getAllFields(objectRef);
    for (const [name, definition] of definitions) {
      const identity = `${objectRef}.${name}`;
      if (seenLiveFields.has(identity)) continue;
      seenLiveFields.add(identity);
      const meta = definition._meta ?? {};
      if (systemNames.has(name) || meta.__smrtSystemField === true || definition.sensitive || meta.sensitive || definition.transient || meta.transient || definition.readPermission || meta.readPermission || !formTypes.has(definition.type)) continue;
      if (getCodeSeedGroup(definition) !== null) throw new Error(`${identity}: live stock ui.group caption requires owning localization/provenance review`);
      if (sourceIdentities.has(identity)) continue;
      const { english, spanish, translate } = loaded.get(directory);
      const policy = resolveFieldPolicyLayers(objectRef, definitions, []).fields[name];
      if (!policy?.labelKey || !spanish.has(policy.labelKey) || fieldPolicyLabel(policy, translate) !== spanish.get(policy.labelKey)) throw new Error(`${identity}: live-only inherited label lacks known exact Spanish`);
      if (definition.description && (!policy.helpKey || !spanish.has(policy.helpKey) || fieldPolicyHelp(policy, translate) !== spanish.get(policy.helpKey) || english.get(policy.helpKey) !== definition.description)) throw new Error(`${identity}: live-only inherited help lacks known exact source/Spanish`);
      const customLabel = english.get(policy.labelKey); const customHelp = definition.description ?? 'Host help';
      const custom = resolveFieldPolicyLayers(objectRef, definitions, [{ layer: 'tenant', rows: new Map([[name, { fieldName: name, label: customLabel, help: customHelp }]]) }]).fields[name];
      if (custom.labelKey !== undefined || custom.helpKey !== undefined || fieldPolicyLabel(custom, translate) !== customLabel || fieldPolicyHelp(custom, translate) !== customHelp) throw new Error(`${identity}: equal-looking tenant override lost provenance`);
      if (!owningManifests.has(directory)) {
        const packageRoot = path.join(root, 'packages', directory); const pkg = read(path.join(packageRoot, 'package.json'));
        const entry = moduleEntry(pkg.exports?.['./manifest.json']);
        if (!entry) throw new Error(`${objectRef}: no owning published metadata provenance`);
        owningManifests.set(directory, read(path.resolve(packageRoot, entry)));
      }
      const object = Object.entries(owningManifests.get(directory).objects ?? {}).find(([key, value]) => (value.qualifiedName ?? key) === objectRef)?.[1];
      if (!object?.filePath) throw new Error(`${objectRef}: inherited field lacks actual owning source path`);
      const sourcePath = object.filePath.startsWith('packages/') ? object.filePath : path.posix.join('packages', directory, object.filePath);
      liveOnlyFields.push({ package: directory, objectRef, field: name, type: definition.type, sourcePath, sourceSha256: hash(path.join(root, sourcePath)), labelKey: policy.labelKey ?? null, description: definition.description ?? null, helpKey: policy.helpKey ?? null });
    }
  }
  liveOnlyFields.sort((a, b) => `${a.objectRef}.${a.field}` < `${b.objectRef}.${b.field}` ? -1 : `${a.objectRef}.${a.field}` > `${b.objectRef}.${b.field}` ? 1 : 0);

  return { fields, liveOnlyFields, excluded, metadataDifferences };
}

/** Metadata-only eligibility proof through the shipped settings builder's collection DI seam.
 * The audit fixture supplies capabilities/no stored overrides. Registry enumeration,
 * field filtering, selected definitions and pagination are the actual public builder.
 * No database is configured or initialized and no record/auth persistence is tested.
 */
export async function checkSettingsCatalogEligibility(live, root = workspaceRoot) {
  const { ObjectRegistry } = await import(pathToFileURL(path.join(root, 'packages/core/dist/index.js')).href);
  const { FieldPolicyCollection, buildFieldPolicySettingsCatalog } = await import(pathToFileURL(path.join(root, 'packages/fields/dist/index.js')).href);
  const { resolveFieldPolicyLayers } = await import(pathToFileURL(path.join(root, 'packages/fields/dist/policy.js')).href);
  class CapabilityOnlyCollection extends FieldPolicyCollection {
    allowed = true;
    calls = [];
    async policyAudit(options = {}) {
      this.calls.push(options);
      const policies = {};
      for (const objectRef of options.objectRefs ?? []) policies[objectRef] = resolveFieldPolicyLayers(objectRef, await ObjectRegistry.getAllFields(objectRef), []);
      return { orgRows: [], appRows: [], inheritedOrgKeys: {}, userOverrideCounts: {}, driftRows: [], policies, caller: { tenantId: 'metadata-fixture', userId: 'metadata-fixture', canManageOrg: this.allowed, canPersonalize: false } };
    }
  }
  // The public constructor only establishes options/metadata. Deliberately never initialize services.
  const collection = new CapabilityOnlyCollection();
  const first = await buildFieldPolicySettingsCatalog({ collection, pageSize: 100 });
  const rows = [];
  for (let page = 1; page <= Math.ceil(first.page.total / first.page.pageSize); page++) {
    const data = page === 1 ? first : await buildFieldPolicySettingsCatalog({ collection, pageSize: 100, page });
    if (data.page.total !== first.page.total) throw new Error('Settings metadata scope changed during exhaustive pagination');
    rows.push(...data.page.items.map(item => ({ objectRef: item.objectRef, field: item.fieldName, labelKey: item.labelKey ?? null, descriptionKey: item.descriptionKey ?? null })));
  }
  const identity = row => `${row.objectRef}.${row.field}`;
  const actual = new Map(rows.map(row => [identity(row), row]));
  if (actual.size !== rows.length) throw new Error('Duplicate settings catalog field across actual pages');
  const expected = new Map([...live.fields, ...live.liveOnlyFields].map(row => [identity(row), row]));
  const missing = [...expected.keys()].filter(id => !actual.has(id));
  const extra = [...actual.keys()].filter(id => !expected.has(id));
  collection.allowed = false; collection.calls = [];
  const denied = await buildFieldPolicySettingsCatalog({ collection, pageSize: 100 });
  if (denied.page.total !== 0 || denied.page.items.length || denied.objects.length || collection.calls.length !== 1 || collection.calls[0].summaryOnly !== true) throw new Error('Capability-denied settings metadata fixture exposed inventory');
  return { method: 'Actual public buildFieldPolicySettingsCatalog with capability-only authorized/no-override collection fixture; actual registry/filter/pagination unmocked; no DB/records/auth proof or exhaustive DOM claim', eligible: actual.size, pages: Math.ceil(first.page.total / first.page.pageSize), objects: first.objects, rows: [...actual.values()].sort((a,b)=>identity(a)<identity(b)?-1:identity(a)>identity(b)?1:0), declaredButNotEligible: missing, eligibleBeyondReviewedRegistry: extra, denied: true };
}
