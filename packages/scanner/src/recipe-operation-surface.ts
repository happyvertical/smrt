/**
 * The check behind `static operationSurface` (#6516).
 *
 * A recipe names the export that builds its operations, and every host mounts
 * that export the same way: it calls it with one argument, the host
 * (`RecipeSurfaceFactory` in smrt-core's `operation-surface`). A factory that
 * wants anything else (a second package's function, a settings loader) cannot
 * be mounted without glue written for it, so the build refuses it here.
 *
 * Structural, like the rest of the recipe matcher: nothing is evaluated. The
 * export is found by its name among the package's own source files and must
 * be one of:
 *
 * - `export const X: RecipeSurfaceFactory = …` (TypeScript then holds the
 *   value to the one-argument shape, whatever builds it);
 * - `export const X = (host) => …` or `export function X(host) { … }` with at
 *   most one parameter and no rest parameter.
 *
 * An export of another package is that package's build's to check.
 */

import { readFileSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { parseSync } from 'oxc-parser';
import type { ScanError } from './types.js';

type AstNode = { type: string } & Record<string, unknown>;

const FACTORY_TYPE = 'RecipeSurfaceFactory';

/** The name of the package that owns `directory`, or null when none does. */
export function packageNameAt(directory: string): string | null {
  let current = resolvePath(directory);
  for (;;) {
    try {
      const manifest = JSON.parse(
        readFileSync(join(current, 'package.json'), 'utf8'),
      ) as { name?: unknown };
      if (typeof manifest.name === 'string' && manifest.name)
        return manifest.name;
      // A marker with no name (`{ "type": "module" }`): look further up.
    } catch {
      // No package.json here, or one nobody can read: look further up.
    }
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function unwrap(node: AstNode | undefined): AstNode | undefined {
  let current = node;
  while (
    current &&
    (current.type === 'TSAsExpression' ||
      current.type === 'TSSatisfiesExpression' ||
      current.type === 'TSNonNullExpression' ||
      current.type === 'ParenthesizedExpression')
  )
    current = current.expression as AstNode | undefined;
  return current;
}

/** Why these parameters are not the one host argument, or null. */
function parameterProblem(params: unknown): string | null {
  const list = Array.isArray(params) ? (params as AstNode[]) : [];
  // A TypeScript `this` parameter is not an argument.
  const real = list.filter(
    (param) =>
      !(
        param.type === 'Identifier' &&
        (param as { name?: string }).name === 'this'
      ),
  );
  if (real.some((param) => param.type === 'RestElement'))
    return 'takes a rest parameter';
  return real.length > 1 ? `takes ${real.length} parameters` : null;
}

function annotatedAsFactory(id: AstNode): boolean {
  const annotation = (id.typeAnnotation as AstNode | undefined)
    ?.typeAnnotation as AstNode | undefined;
  if (annotation?.type !== 'TSTypeReference') return false;
  const name = annotation.typeName as AstNode | undefined;
  return (
    (name?.type === 'Identifier' && name.name === FACTORY_TYPE) ||
    (name?.type === 'TSQualifiedName' &&
      (name.right as AstNode | undefined)?.name === FACTORY_TYPE)
  );
}

type Found = { problem: string | null; line: number };

/** The exported declaration of `name` in one file, judged; undefined when absent. */
function judgeIn(
  filePath: string,
  sourceText: string,
  name: string,
): Found | undefined {
  let body: AstNode[];
  try {
    const result = parseSync(filePath, sourceText, {
      lang: filePath.endsWith('x') ? 'tsx' : 'ts',
      preserveParens: false,
    });
    body = (result.program as unknown as { body?: AstNode[] }).body ?? [];
  } catch {
    return undefined;
  }
  const lineOf = (node: AstNode) =>
    sourceText.slice(0, Number(node.start ?? 0)).split('\n').length;
  for (const statement of body) {
    if (statement.type !== 'ExportNamedDeclaration') continue;
    const declaration = statement.declaration as AstNode | undefined;
    if (!declaration) continue;
    if (
      declaration.type === 'FunctionDeclaration' &&
      (declaration.id as AstNode | undefined)?.name === name
    )
      return {
        problem: parameterProblem(declaration.params),
        line: lineOf(declaration),
      };
    if (declaration.type !== 'VariableDeclaration') continue;
    for (const declarator of declaration.declarations as AstNode[]) {
      const id = declarator.id as AstNode | undefined;
      if (id?.type !== 'Identifier' || id.name !== name) continue;
      const line = lineOf(declarator);
      const init = unwrap(declarator.init as AstNode | undefined);
      if (
        init?.type === 'ArrowFunctionExpression' ||
        init?.type === 'FunctionExpression'
      )
        return { problem: parameterProblem(init.params), line };
      return {
        problem: annotatedAsFactory(id)
          ? null
          : `is not written as a function, so declare its type: \`export const ${name}: ${FACTORY_TYPE} = …\``,
        line,
      };
    }
  }
  return undefined;
}

/**
 * Refuse a recipe whose `operationSurface` names an export of its own package
 * that is not the one factory shape. `files` are the package's source files.
 */
export function checkOperationSurfaceFactories(input: {
  recipes: ReadonlyArray<{
    className: string;
    operationSurface?: string;
    filePath: string;
    line?: number;
  }>;
  packageName: string | null;
  files: readonly string[];
}): ScanError[] {
  const errors: ScanError[] = [];
  const { packageName } = input;
  if (!packageName) return errors;
  const sources = new Map<string, string | null>();
  const read = (filePath: string) => {
    if (!sources.has(filePath)) {
      try {
        sources.set(filePath, readFileSync(filePath, 'utf8'));
      } catch {
        sources.set(filePath, null);
      }
    }
    return sources.get(filePath) ?? null;
  };
  for (const recipe of input.recipes) {
    const ref = recipe.operationSurface;
    if (!ref) continue;
    const at = ref.lastIndexOf('#');
    const specifier = ref.slice(0, at);
    const name = ref.slice(at + 1);
    if (specifier !== packageName && !specifier.startsWith(`${packageName}/`))
      continue;
    const fail = (message: string, filePath: string, line?: number) =>
      errors.push({
        message: `Recipe ${recipe.className}: static.operationSurface \`${ref}\`: ${message}`,
        filePath,
        line,
        severity: 'error',
      });
    let found: (Found & { filePath: string }) | undefined;
    for (const filePath of input.files) {
      if (!/\.(ts|tsx)$/.test(filePath) || filePath.endsWith('.d.ts')) continue;
      const sourceText = read(filePath);
      if (!sourceText?.includes(name)) continue;
      const judged = judgeIn(filePath, sourceText, name);
      if (judged) {
        found = { ...judged, filePath };
        break;
      }
    }
    if (!found)
      fail(
        `no source file of ${packageName} declares \`export const ${name}\` or \`export function ${name}\`. Declare the factory under that name, as \`export const ${name}: ${FACTORY_TYPE} = (host) => …\``,
        recipe.filePath,
        recipe.line,
      );
    else if (found.problem)
      fail(
        `${name} ${found.problem}. A recipe's operations factory takes the host and nothing else (${FACTORY_TYPE}); ask the host for anything more`,
        found.filePath,
        found.line,
      );
  }
  return errors;
}
