/** Static interface inventory. Never imports component/runtime modules. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export const workspaceRoot = path.resolve(import.meta.dirname, '..');
const ignoredDirectories = new Set(['node_modules', 'dist', '__tests__', 'fixtures', 'test', 'test-support', '__typecheck__']);
export function sourceFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return ignoredDirectories.has(entry.name) ? [] : sourceFiles(file);
    return /\.(?:ts|js|mjs|svelte)$/.test(file) && !/\.(?:test|spec|generated|d)\.(?:ts|js|mjs)$/.test(file) ? [file] : [];
  }).sort();
}
export function packageSourceRoot(packageRoot, manifest) {
  const target = manifest.exports?.['./i18n/catalog'];
  const built = typeof target === 'string' ? target : target?.import ?? target?.default;
  // svelte-package's src/lib input publishes its contents directly into dist.
  if (existsSync(path.join(packageRoot, 'src/lib/i18n/catalog.ts'))) return path.join(packageRoot, 'src/lib');
  if (!built && /svelte-package\s+-i\s+src\/lib(?:\s|$)/.test(manifest.scripts?.build ?? '')) return path.join(packageRoot, 'src/lib');
  return path.join(packageRoot, 'src');
}
const supplementalMaps = new Map([
  ['fieldEnglishMessages', 'includeFieldMaps'],
  ['modelEnglishMessages', 'includeModelMaps'],
  ['enumEnglishMessages', 'includeEnumMaps'],
  ['inheritedFieldEnglishMessages', 'includeInheritedFieldMaps'],
  ['plannerFieldEnglishMessages', 'includePlannerFieldMaps'],
  ['screenFieldEnglishMessages', 'includeScreenFieldMaps'],
  ['modelPluralEnglishMessages', 'includeModelPluralMaps'],
  ['modelContextEnglishMessages', 'includeModelContextMaps'],
  ['packageEnglishMessages', 'includePackageMaps'],
]);
export function staticMessages(file, sourceText = readFileSync(file, 'utf8'), options = {}) {
  const sources = file.endsWith('.svelte')
    ? [...sourceText.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1])
    : [sourceText];
  const messages = new Map();
  for (const text of sources) {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const names = new Set();
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement)) continue;
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const binding of bindings.elements) {
        if ((binding.propertyName ?? binding.name).text === 'defineMessages') names.add(binding.name.text);
      }
    }
    function visit(node) {
      // Pure package defaults need no Svelte/runtime dependency. This explicit
      // exported data convention is also used by model-field inventories.
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
          (node.name.text === 'interfaceEnglishMessages' || (options.includeSupplementalMaps !== false && supplementalMaps.has(node.name.text) && options[supplementalMaps.get(node.name.text)] !== false))) {
        let object = node.initializer;
        while (object && (ts.isAsExpression(object) || ts.isSatisfiesExpression(object) || ts.isParenthesizedExpression(object) || ts.isTypeAssertionExpression(object))) object = object.expression;
        if (object && ts.isArrayLiteralExpression(object)) {
          for (const element of object.elements) {
            if (!ts.isObjectLiteralExpression(element)) throw new Error(`${file}: pure catalog entries must be static objects`);
            const values = new Map(element.properties.filter(ts.isPropertyAssignment).map((property) => [property.name.getText(source).replace(/^['"]|['"]$/g, ''), property.initializer]));
            const key = values.get('key'); const template = values.get('template'); const locale = values.get('locale');
            if (!key || !ts.isStringLiteralLike(key) || !template || !ts.isStringLiteralLike(template) || !locale || !ts.isStringLiteralLike(locale) || locale.text !== 'en') throw new Error(`${file}: pure English catalog entries require literal key, template and en locale`);
            if (messages.has(key.text) && messages.get(key.text) !== template.text) throw new Error(`${file}: conflicting default ${key.text}`);
            messages.set(key.text, template.text);
          }
        } else {
        if (!object || !ts.isObjectLiteralExpression(object)) throw new Error(`${file}: ${node.name.text} requires a static object or message array`);
        for (const property of object.properties) {
          if (!ts.isPropertyAssignment(property) || !ts.isStringLiteral(property.name) || !ts.isStringLiteralLike(property.initializer)) throw new Error(`${file}: pure catalog keys and templates must be string literals`);
          const key = property.name.text;
          const template = property.initializer.text;
          if (messages.has(key) && messages.get(key) !== template) throw new Error(`${file}: conflicting default ${key}`);
          messages.set(key, template);
        }
        }
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && names.has(node.expression.text)) {
        const object = node.arguments[0];
        if (!object || !ts.isObjectLiteralExpression(object)) throw new Error(`${file}: defineMessages requires a static object`);
        for (const property of object.properties) {
          if (!ts.isPropertyAssignment(property) || !ts.isStringLiteral(property.name) || !ts.isStringLiteralLike(property.initializer)) throw new Error(`${file}: catalog keys and templates must be string literals`);
          const key = property.name.text;
          const template = property.initializer.text;
          if (messages.has(key) && messages.get(key) !== template) throw new Error(`${file}: conflicting default ${key}`);
          messages.set(key, template);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return messages;
}
export function collectPackageMessages(packageRoot, options = {}) {
  const includeAuthored = options.includeAuthored !== false;
  const messages = new Map();
  for (const file of sourceFiles(path.join(packageRoot, 'src'))) for (const [key, template] of staticMessages(file, readFileSync(file, 'utf8'), options)) {
    if (messages.has(key) && messages.get(key) !== template) throw new Error(`${file}: conflicting default ${key}`);
    messages.set(key, template);
  }
  const manifestFile = path.join(packageRoot, 'package.json');
  if (includeAuthored && existsSync(manifestFile)) {
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    for (const [key, template] of authoredEnglishMessages(packageRoot, manifest)) {
      if (messages.has(key) && messages.get(key) !== template) throw new Error(`${packageRoot}: conflicting authored English ${key}`);
      messages.set(key, template);
    }
  }
  return messages;
}
export function discoverCatalogPackages(root = workspaceRoot) {
  return readdirSync(path.join(root, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => {
      const packageRoot = path.join(root, 'packages', name);
      const manifestPath = path.join(packageRoot, 'package.json');
      if (!existsSync(manifestPath)) return false;
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      // This executable fixture is private and explicitly never published
      // (its AGENTS.md); its synthetic MCP objects have no shipped UI host.
      if (name === 'mcp-conformance-fixture' && manifest.private === true) return false;
      return Boolean(manifest.exports?.['./i18n/catalog']) || collectPackageMessages(packageRoot).size > 0;
    }).sort();
}
export function messagePlaceholders(template) {
  return [...new Set([...template.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1].trim()))].sort();
}

/** Literal English entries in hand-authored pure catalogs (no runtime execution). */
export function authoredEnglishMessages(packageRoot, manifest) {
  const exported = manifest.exports?.['./i18n/catalog'];
  const nativeEntry = typeof exported === 'string' && !exported.startsWith('./dist/') ? exported : null;
  const entry = nativeEntry ? path.resolve(packageRoot, nativeEntry) : path.join(packageSourceRoot(packageRoot, manifest), 'i18n/catalog.ts');
  if (!existsSync(entry)) return new Map();
  const source = ts.createSourceFile(entry, readFileSync(entry, 'utf8'), ts.ScriptTarget.Latest, true);
  const messages = new Map();
  function visit(node) {
    if (nativeEntry && ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'en' && node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
      for (const property of node.initializer.properties) {
        if (!ts.isPropertyAssignment(property) || !ts.isStringLiteral(property.name) || !ts.isStringLiteralLike(property.initializer)) throw new Error(`${entry}: native English catalog requires literal keys and templates`);
        messages.set(property.name.text, property.initializer.text);
      }
    }
    if (ts.isObjectLiteralExpression(node)) {
      const values = new Map(node.properties.filter(ts.isPropertyAssignment).map((property) => [property.name.getText(source).replace(/^['"]|['"]$/g, ''), property.initializer]));
      const locale = values.get('locale');
      const key = values.get('key');
      const template = values.get('template');
      if (locale && ts.isStringLiteralLike(locale) && locale.text === 'en' && key && ts.isStringLiteralLike(key) && template && ts.isStringLiteralLike(template)) {
        if (messages.has(key.text) && messages.get(key.text) !== template.text) throw new Error(`${entry}: conflicting authored English ${key.text}`);
        messages.set(key.text, template.text);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return messages;
}

/** Read literal authored locale data for source checks before package builds. */
export function authoredLocaleMessages(packageRoot, manifest, locale) {
  if (locale === 'en') return authoredEnglishMessages(packageRoot, manifest);
  const messages = new Map();
  const exported = manifest.exports?.['./i18n/catalog'];
  const nativeEntry = typeof exported === 'string' && !exported.startsWith('./dist/') ? path.resolve(packageRoot, exported) : null;
  const files = sourceFiles(path.join(packageRoot, 'src'));
  if (nativeEntry && !files.includes(nativeEntry)) files.push(nativeEntry);
  for (const file of files) {
    const localeMap = /(?:\.es|spanish)\.ts$/.test(file);
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    function add(key, template) {
      if (messages.has(key) && messages.get(key) !== template) throw new Error(`${file}: conflicting authored ${locale} ${key}`);
      messages.set(key, template);
    }
    function visit(node) {
      if (ts.isObjectLiteralExpression(node)) {
        const properties = node.properties.filter(ts.isPropertyAssignment);
        const values = new Map(properties.map((property) => [property.name.getText(source).replace(/^['"]|['"]$/g, ''), property.initializer]));
        const entryLocale = values.get('locale');
        const key = values.get('key');
        const template = values.get('template');
        if (entryLocale && ts.isStringLiteralLike(entryLocale) && entryLocale.text === locale && key && ts.isStringLiteralLike(key) && template && ts.isStringLiteralLike(template)) add(key.text, template.text);
        const declaredSpanish = ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name) && (/spanish/i.test(node.parent.name.text) || (file === nativeEntry && node.parent.name.text === 'es'));
        if ((localeMap || declaredSpanish) && locale === 'es') for (const property of properties) {
          if (ts.isStringLiteral(property.name) && property.name.text.includes('.') && ts.isStringLiteralLike(property.initializer)) add(property.name.text, property.initializer.text);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return messages;
}
