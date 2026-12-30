// Source-level invariants that no behaviour test can show are not violated
// by a future edit.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { ASSISTANT_DENIED_TOOLS } from './assistant/turn.ts';
import { backupMcpTools } from './backup.ts';

const root = join(import.meta.dirname, '..', '..');
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      // `src/engine` is the standalone engine; a route may be named `engine`.
      if (name === 'node_modules' || (name === 'engine' && dir === root))
        continue;
      walk(p, out);
    } else if (/\.(ts|svelte)$/.test(name) && !/\.test\.ts$/.test(name))
      out.push(p);
  }
  return out;
}
const files = walk(root).map(
  (p) => [relative(root, p), readFileSync(p, 'utf8')] as const,
);

const parsePolicy = (text: string) =>
  ts.createSourceFile('route.ts', text, ts.ScriptTarget.Latest, true);
const unparen = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) ? unparen(node.expression) : node;
function bindings(source: ts.SourceFile, name: string) {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isBindingElement(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node)) &&
      node.name &&
      ts.isIdentifier(node.name) &&
      node.name.text === name
    )
      found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}
function trustedImport(
  source: ts.SourceFile,
  name: string,
  module = '#lib/server/http.js',
) {
  return (
    bindings(source, name).length === 0 &&
    source.statements.some(
      (node) =>
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === module &&
        !node.importClause?.isTypeOnly &&
        node.importClause?.namedBindings &&
        ts.isNamedImports(node.importClause.namedBindings) &&
        node.importClause.namedBindings.elements.some(
          (entry) =>
            !entry.isTypeOnly &&
            entry.name.text === name &&
            (entry.propertyName?.text ?? entry.name.text) === name,
        ),
    )
  );
}
function topVariable(source: ts.SourceFile, name: string) {
  return source.statements
    .filter(ts.isVariableStatement)
    .flatMap((node) => [...node.declarationList.declarations])
    .find((node) => ts.isIdentifier(node.name) && node.name.text === name);
}
function callNamed(node: ts.Expression, name: string, argument: string) {
  const expression = unparen(node);
  return (
    ts.isCallExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === name &&
    expression.arguments.length === 1 &&
    ts.isIdentifier(expression.arguments[0]) &&
    expression.arguments[0].text === argument
  );
}

/** Only the actual locale wrapper's awaited local delegation is followed. */
function layoutPolicyBody(raw: string): string | null {
  const source = parsePolicy(raw);
  for (const name of ['load', 'loadShell', 'sessionLoad']) {
    const binding = topVariable(source, name);
    if (!binding || !(binding.parent.flags & ts.NodeFlags.Const)) return null;
  }
  if (
    !trustedImport(source, 'callerOf') ||
    !trustedImport(source, 'PolicyError', '#lib/server/owner.js') ||
    !trustedImport(
      source,
      'createSessionLayoutLoad',
      '@happyvertical/smrt-app-runtime/sveltekit',
    )
  )
    return null;
  const factory = topVariable(source, 'sessionLoad')?.initializer;
  if (
    !factory ||
    !ts.isCallExpression(factory) ||
    !ts.isIdentifier(factory.expression) ||
    factory.expression.text !== 'createSessionLayoutLoad' ||
    factory.arguments.length ||
    bindings(source, 'sessionLoad').length !== 1
  )
    return null;
  const outer = topVariable(source, 'load')?.initializer;
  const helper = topVariable(source, 'loadShell')?.initializer;
  if (
    !outer ||
    !helper ||
    !ts.isArrowFunction(outer) ||
    !ts.isArrowFunction(helper) ||
    !ts.isBlock(outer.body) ||
    !ts.isBlock(helper.body) ||
    bindings(source, 'loadShell').length !== 1 ||
    outer.parameters.length !== 1 ||
    helper.parameters.length !== 1 ||
    !ts.isIdentifier(outer.parameters[0].name) ||
    !ts.isIdentifier(helper.parameters[0].name) ||
    outer.parameters[0].name.text !== 'event' ||
    helper.parameters[0].name.text !== 'event'
  )
    return null;
  const tail = outer.body.statements.at(-1);
  if (
    !tail ||
    !ts.isReturnStatement(tail) ||
    !tail.expression ||
    !ts.isObjectLiteralExpression(tail.expression) ||
    outer.body.statements
      .slice(0, -1)
      .some(
        (node) =>
          !ts.isVariableStatement(node) && !ts.isExpressionStatement(node),
      )
  )
    return null;
  const spreads = tail.expression.properties.filter(ts.isSpreadAssignment);
  if (
    spreads.length !== 1 ||
    tail.expression.properties.some(
      (node) =>
        !ts.isSpreadAssignment(node) &&
        !(
          ts.isShorthandPropertyAssignment(node) &&
          [
            'i18n',
            'direction',
            'productName',
            'hideFooterByDefault',
            'accentCss',
            'accent',
            'appearance',
            'phonePages',
          ].includes(node.name.text)
        ),
    )
  )
    return null;
  const delegated = unparen(spreads[0].expression);
  if (
    !ts.isAwaitExpression(delegated) ||
    !callNamed(delegated.expression, 'loadShell', 'event')
  )
    return null;

  const statements = helper.body.statements;
  const tries = statements.filter(ts.isTryStatement);
  if (tries.length !== 1) return null;
  const gate = tries[0];
  const before = statements.slice(0, statements.indexOf(gate));
  // The only early return is the reviewed public anonymous-session result.
  const anonymous = before.filter(ts.isIfStatement);
  if (
    anonymous.length !== 1 ||
    before.some(
      (node) =>
        !ts.isVariableStatement(node) &&
        !ts.isExpressionStatement(node) &&
        !ts.isIfStatement(node),
    )
  )
    return null;
  const anon = anonymous[0];
  if (
    anon.expression.getText(source).replace(/\s/g, '') !==
      '!session.authenticated' ||
    anon.elseStatement ||
    !ts.isReturnStatement(anon.thenStatement) ||
    !anon.thenStatement.expression ||
    !ts.isObjectLiteralExpression(anon.thenStatement.expression)
  )
    return null;
  const publicKeys = [
    'session',
    'description',
    'changes',
    'embedded',
    'onboardingComplete',
    'limitNotices',
  ];
  const publicResult = anon.thenStatement.expression.properties;
  if (
    publicResult.length !== publicKeys.length ||
    publicResult.some(
      (node) =>
        !('name' in node) ||
        !node.name ||
        !publicKeys.includes(node.name.getText(source)),
    )
  )
    return null;
  for (const key of ['session', 'embedded']) {
    if (
      !publicResult.some(
        (node) =>
          ts.isShorthandPropertyAssignment(node) && node.name.text === key,
      )
    )
      return null;
  }
  for (const key of ['description', 'changes']) {
    if (
      !publicResult.some(
        (node) =>
          ts.isPropertyAssignment(node) &&
          node.name.getText(source) === key &&
          node.initializer.kind === ts.SyntaxKind.NullKeyword,
      )
    )
      return null;
  }
  if (
    !publicResult.some(
      (node) =>
        ts.isPropertyAssignment(node) &&
        node.name.getText(source) === 'onboardingComplete' &&
        node.initializer.kind === ts.SyntaxKind.FalseKeyword,
    ) ||
    !publicResult.some(
      (node) =>
        ts.isPropertyAssignment(node) &&
        node.name.getText(source) === 'limitNotices' &&
        ts.isArrayLiteralExpression(node.initializer) &&
        node.initializer.elements.length === 0,
    )
  )
    return null;
  const session = before
    .filter(ts.isVariableStatement)
    .flatMap((node) => [...node.declarationList.declarations])
    .find(
      (node) =>
        ts.isObjectBindingPattern(node.name) &&
        node.name.elements.length === 1 &&
        ts.isIdentifier(node.name.elements[0].name) &&
        node.name.elements[0].name.text === 'session' &&
        node.initializer &&
        callNamed(node.initializer, 'sessionLoad', 'event'),
    );
  if (
    !session ||
    bindings(source, 'session').length !== 1 ||
    gate.tryBlock.statements.length !== 1
  )
    return null;
  const statement = gate.tryBlock.statements[0];
  if (
    !ts.isExpressionStatement(statement) ||
    !ts.isBinaryExpression(statement.expression) ||
    statement.expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
    !ts.isIdentifier(statement.expression.left) ||
    statement.expression.left.text !== 'caller' ||
    !ts.isAwaitExpression(statement.expression.right) ||
    !callNamed(statement.expression.right.expression, 'callerOf', 'event')
  )
    return null;
  const caught = gate.catchClause?.variableDeclaration?.name;
  const handler = gate.catchClause?.block.statements;
  if (
    !caught ||
    !ts.isIdentifier(caught) ||
    !handler ||
    handler.length !== 1 ||
    !ts.isIfStatement(handler[0])
  )
    return null;
  const rethrow = handler[0];
  if (
    rethrow.expression.getText(source).replace(/\s/g, '') !==
      `!(${caught.text}instanceofPolicyError)` ||
    rethrow.elseStatement ||
    !ts.isThrowStatement(rethrow.thenStatement) ||
    !ts.isIdentifier(rethrow.thenStatement.expression) ||
    rethrow.thenStatement.expression.text !== caught.text
  )
    return null;
  return helper.body.getText(source);
}

/** A new native adapter may only forward the same error/event to the trusted thrower. */
function unsafePolicyCatch(module: string, handler: string): boolean {
  const imports = parsePolicy(module);
  const source = parsePolicy(handler);
  let unsafe = false;
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ['catch', 'then'].includes(node.expression.name.text) &&
      ts.isCallExpression(node.expression.expression)
    ) {
      const guard = node.expression.expression;
      if (
        ts.isIdentifier(guard.expression) &&
        ['callerOf', 'ownerOf'].includes(guard.expression.text)
      ) {
        const callback = node.arguments[0];
        let safe =
          node.expression.name.text === 'catch' &&
          node.arguments.length === 1 &&
          trustedImport(imports, guard.expression.text) &&
          trustedImport(imports, 'loadError');
        if (safe && callback && ts.isIdentifier(callback))
          safe = callback.text === 'loadError';
        else if (
          safe &&
          callback &&
          ts.isArrowFunction(callback) &&
          callback.parameters.length === 1 &&
          ts.isIdentifier(callback.parameters[0].name) &&
          ts.isCallExpression(callback.body) &&
          ts.isIdentifier(callback.body.expression) &&
          callback.body.expression.text === 'loadError' &&
          callback.body.arguments.length === 2
        ) {
          const [cause, event] = callback.body.arguments;
          safe =
            ts.isIdentifier(cause) &&
            cause.text === callback.parameters[0].name.text &&
            ts.isIdentifier(event) &&
            !!guard.arguments[0] &&
            ts.isIdentifier(guard.arguments[0]) &&
            event.text === guard.arguments[0].text;
        } else safe = false;
        if (!safe) unsafe = true;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return unsafe;
}

const delegatedLayout = `
import { callerOf } from '#lib/server/http.js';
import { PolicyError } from '#lib/server/owner.js';
import { createSessionLayoutLoad } from '@happyvertical/smrt-app-runtime/sveltekit';
const sessionLoad = createSessionLayoutLoad();
const loadShell = async (event) => {
  const { session } = sessionLoad(event);
  const embedded = false;
  if (!session.authenticated) return { session, description: null, changes: null, embedded, onboardingComplete: false, limitNotices: [] };
  let caller = null;
  try { caller = await callerOf(event); }
  catch (cause) { if (!(cause instanceof PolicyError)) throw cause; }
  return { session, description: caller, changes: null };
};
export const load = async (event) => {
  const i18n = {}; const direction = 'ltr';
  return { ...(await loadShell(event)), i18n, direction };
};`;
const nativeImports = `import { callerOf, ownerOf, loadError } from '#lib/server/http.js';`;

describe('bounded route policy recognition', () => {
  it('follows only the awaited reviewed layout delegation', () => {
    expect(layoutPolicyBody(delegatedLayout)).toContain(
      'await callerOf(event)',
    );
  });
  it.each([
    [
      'unreachable invocation',
      delegatedLayout.replace(
        'return { ...(await loadShell(event)), i18n, direction };',
        'if (false) return { ...(await loadShell(event)), i18n, direction }; return {};',
      ),
    ],
    [
      'unreachable caller text',
      delegatedLayout.replace(
        'try { caller = await callerOf(event); }',
        'return {}; try { caller = await callerOf(event); }',
      ),
    ],
    [
      'conditional caller text',
      delegatedLayout.replace(
        'try { caller = await callerOf(event); }',
        'try { if (false) caller = await callerOf(event); }',
      ),
    ],
    [
      'mutable same-named delegate',
      `${delegatedLayout.replace('const loadShell =', 'let loadShell =')}\nloadShell = async () => ({ description: secret });`,
    ],
    [
      'another helper',
      delegatedLayout.replace(
        'await loadShell(event)',
        'await unrelated(event)',
      ),
    ],
    [
      'untrusted same-named guard',
      delegatedLayout.replace(
        "from '#lib/server/http.js'",
        "from './untrusted.js'",
      ),
    ],
    [
      'shadowed guard',
      delegatedLayout.replace(
        'const loadShell = async (event) => {',
        'const loadShell = async (event) => { const callerOf = async () => ({});',
      ),
    ],
    [
      'shadowed delegate',
      delegatedLayout.replace(
        'const i18n = {};',
        'const loadShell = async () => ({}); const i18n = {};',
      ),
    ],
    [
      'overridden private result',
      delegatedLayout.replace(
        'i18n, direction };',
        'i18n, direction, description: secret };',
      ),
    ],
    [
      'swallowed unexpected error',
      delegatedLayout.replace(
        'if (!(cause instanceof PolicyError)) throw cause;',
        '',
      ),
    ],
  ])('rejects %s', (_name, raw) => {
    expect(layoutPolicyBody(raw)).toBeNull();
  });
  it.each([
    'ownerOf',
    'callerOf',
  ])('accepts only the trusted %s native adapter or direct thrower', (guard) => {
    for (const tail of [
      'catch(loadError)',
      'catch((cause) => loadError(cause, event))',
    ]) {
      expect(
        unsafePolicyCatch(nativeImports, `await ${guard}(event).${tail};`),
      ).toBe(false);
    }
  });
  it.each([
    'catch(() => undefined)',
    'catch((cause) => { return loadError(cause, event); })',
    'catch((cause) => ({ status: 200, error: cause }))',
    'catch((cause) => { throw { status: 403 }; })',
    'catch((cause) => loadError(other, event))',
    'catch((cause) => loadError(cause, otherEvent))',
    'catch((cause) => sameNamedHelper(cause, event))',
    'then(loadError)',
  ])('rejects swallowing/status-changing/generic adapter %s', (tail) => {
    expect(
      unsafePolicyCatch(nativeImports, `await callerOf(event).${tail};`),
    ).toBe(true);
  });
  it.each([
    nativeImports.replace("'#lib/server/http.js'", "'./untrusted.js'"),
    `${nativeImports}\nfunction loadError() { return { status: 200 }; }`,
    `${nativeImports}\nexport const load = async (event) => { const loadError = () => ({ status: 200 }); return callerOf(event).catch((cause) => loadError(cause, event)); };`,
  ])('rejects a fake or shadowed same-named thrower', (module) => {
    expect(
      unsafePolicyCatch(
        module,
        'await callerOf(event).catch((cause) => loadError(cause, event));',
      ),
    ).toBe(true);
  });
});

describe('approval gate invariants', () => {
  it('only approvals.ts passes `approved: true` to the engine', () => {
    const offenders = files
      .filter(
        ([f, text]) =>
          !f.endsWith('lib/server/approvals.ts') &&
          /approved\s*:\s*true/.test(text),
      )
      .map(([f]) => f);
    expect(offenders).toEqual([]);
  });

  it('only approvals.ts and Approval.decide call decideApproval', () => {
    // server code only: the browser's `decideApproval` in lib/ui/api is just
    // the fetch wrapper for POST /api/shell/approvals/<id>
    const users = files
      .filter(
        ([f, t]) =>
          f.endsWith('.ts') &&
          !f.startsWith('lib/ui/') &&
          /decideApproval\s*\(/.test(t),
      )
      .map(([f]) => f)
      .sort();
    expect(users).toEqual([
      'lib/objects/Approval.ts',
      'lib/server/approvals.ts',
    ]);
  });

  it('a restore starts only from the owner’s own route or an approved request (#6445)', () => {
    const users = files
      .filter(([, t]) => /\.prepareRestore\s*\(/.test(t))
      .map(([f]) => f)
      .sort();
    expect(users).toEqual([
      'lib/server/approvals.ts',
      'routes/api/shell/backup/restore/+server.ts',
    ]);
    // No tool can answer the approval, and the assistant has no backup tool.
    for (const { name } of backupMcpTools)
      expect(ASSISTANT_DENIED_TOOLS.has(name), name).toBe(true);
    expect(ASSISTANT_DENIED_TOOLS.has('approval_decide')).toBe(true);
  });

  it('decideApproval has exactly two callers: Approval.decide and the owner-apply path', () => {
    const approvals =
      files.find(([f]) => f === 'lib/server/approvals.ts')?.[1] ?? '';
    // the definition plus the one call inside applyOwnBatch
    expect(approvals.match(/decideApproval\s*\(/g)?.length).toBe(2);
    expect(approvals).toMatch(
      /export async function applyOwnBatch[\s\S]*await assertOwner\(\)[\s\S]*typeof expect !== 'string'[\s\S]*requestApply\(expect, owner\.id, opts\)[\s\S]*decideApproval\(pending\.approvalId, true, owner\)/,
    );
  });

  it('only the owner session route POST /api/shell/changes/apply uses applyOwnBatch', () => {
    // never a tool, the assistant, /mcp or the generated REST: none can apply
    const users = files
      .filter(
        ([f, t]) =>
          f !== 'lib/server/approvals.ts' &&
          /applyOwnBatch\s*\(|\{[^}]*\bapplyOwnBatch\b[^}]*\}\s*from/.test(t),
      )
      .map(([f]) => f);
    // test-support.ts is the test harness (it imports vitest); no runtime path imports it
    expect(users.filter((f) => f !== 'lib/server/test-support.ts')).toEqual([
      'routes/api/shell/changes/apply/+server.ts',
    ]);
    const route = files.find(
      ([f]) => f === 'routes/api/shell/changes/apply/+server.ts',
    )?.[1];
    expect(route).toMatch(/await ownerOf\(event\)/);
    expect(route).toMatch(
      /runAs\(owner, \(\) =>\s*applyOwnBatch\(body\.expect/,
    );
  });

  it('the checks pipeline can only read and store check results: it cannot apply, approve or edit a card', () => {
    const strip = (t: string) => t.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
    const sched = strip(
      files.find(([f]) => f === 'lib/server/check-scheduler.ts')?.[1] ?? '',
    );
    // pure plumbing: imports nothing, so it can reach nothing
    expect(sched).not.toMatch(/^\s*import\s/m);
    expect(sched).not.toMatch(/approved|apply|publish|decideApproval/i);
    const changes = strip(
      files.find(([f]) => f === 'lib/server/changes.ts')?.[1] ?? '',
    );
    const job = changes.slice(
      changes.indexOf('async function runChecksJob'),
      changes.indexOf('let scheduler'),
    );
    expect(job.length).toBeGreaterThan(200);
    expect(job).not.toMatch(
      /approved|requestApply|applyApproved|publishApproved|requestApproval|decideApproval|publishDraft|\.execute\(|\.status\s*=[^=]|\.revision\s*=[^=]|\.commands\s*=[^=]/,
    );
    // the review hook is registered only through setAfterChecks, by the review
    // module alone; nothing in a tool, /mcp, the assistant or App can reach it
    const users = files
      .filter(([, t]) => /\b(setAfterChecks|configureChecks)\b/.test(strip(t)))
      .map(([f]) => f);
    expect(users.sort()).toEqual([
      'lib/server/change-review.ts',
      'lib/server/changes.ts',
    ]);
  });

  it('"Remove those too" is an owner-session route over one service function', () => {
    const users = files
      .filter(([, t]) => /\bremoveDependentCards\b/.test(t))
      .map(([f]) => f);
    expect(users.sort()).toEqual([
      'lib/server/changes.ts',
      'routes/api/shell/changes/cards/[id]/remove-dependents/+server.ts',
    ]);
    const route =
      files.find(
        ([f]) =>
          f ===
          'routes/api/shell/changes/cards/[id]/remove-dependents/+server.ts',
      )?.[1] ?? '';
    expect(route).toMatch(/await ownerOf\(event\)/);
    expect(route).toMatch(/runAs\(owner, \(\) =>\s*removeDependentCards\(/);
    expect(route).not.toMatch(/approved/);
  });

  it('apply and undo are reachable only from their owner routes', () => {
    // changes.ts holds requestApply / applyApproved / undoOwnBatch; the
    // change engine (src/engine, outside this walk) holds undoBatch, which
    // acts on live. None may appear in a tool, /mcp, the assistant or App.
    const allowed: Record<string, string[]> = {
      'requestApply|applyApproved': [
        'lib/server/approvals.ts',
        'lib/server/changes.ts',
      ],
      undoOwnBatch: [
        'lib/server/changes.ts',
        'routes/api/shell/changes/undo/+server.ts',
      ],
      'undoBatch|createSqliteChangeEngine|SqliteChangeEngine': [
        'lib/server/changes.ts',
      ],
    };
    for (const [names, ok] of Object.entries(allowed)) {
      const re = new RegExp(`\\b(${names})\\b`);
      const users = files
        .filter(([, t]) => re.test(t.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '')))
        .map(([f]) => f);
      expect(users.sort(), names).toEqual([...ok].sort());
    }
    const undo = files.find(
      ([f]) => f === 'routes/api/shell/changes/undo/+server.ts',
    )?.[1];
    expect(undo).toMatch(/await ownerOf\(event\)/);
    const changes =
      files.find(([f]) => f === 'lib/server/changes.ts')?.[1] ?? '';
    expect(changes).not.toMatch(/approved\s*:\s*true/);
    for (const f of [
      'lib/server/catalog.ts',
      'lib/server/engine-tools.ts',
      'lib/objects/App.ts',
      'lib/server/policy.ts',
      'lib/server/mcp-server.ts',
    ]) {
      const t = files.find(([n]) => n === f)?.[1] ?? '';
      expect(t, f).not.toMatch(/applyOwnBatch|undoOwnBatch|applyApproved/);
    }
    for (const [f, t] of files.filter(([f]) =>
      f.startsWith('lib/server/assistant/'),
    ))
      expect(t, f).not.toMatch(
        /applyOwnBatch|undoOwnBatch|applyApproved|requestApply/,
      );
  });

  it('the assistant parts (revise, comment, answer, review, Apply now rule) cannot reach apply, approve, undo or execute', () => {
    const strip = (t: string) => t.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
    const forbidden =
      /applyOwnBatch|undoOwnBatch|applyApproved|requestApply|requestApproval|decideApproval|publishApproved|publishDraft|undoBatch|approved\s*:\s*true|\.execute\(/;
    const src = (f: string) => strip(files.find(([n]) => n === f)?.[1] ?? '');
    // whole files
    for (const f of [
      'lib/server/change-review.ts',
      'lib/server/apply-now.ts',
      'lib/components/ChangeCardExtras.svelte',
      'routes/api/shell/changes/cards/[id]/comment/+server.ts',
      'routes/api/shell/changes/questions/[id]/answer/+server.ts',
    ]) {
      expect(src(f).length, f).toBeGreaterThan(100);
      expect(src(f), f).not.toMatch(forbidden);
    }
    // the revise / comment / answer / review part of changes.ts
    const rawChanges =
      files.find(([n]) => n === 'lib/server/changes.ts')?.[1] ?? '';
    const part = strip(
      rawChanges.slice(
        rawChanges.indexOf('// ---------- the assistant'),
        rawChanges.indexOf('// ---------- preview'),
      ),
    );
    expect(part.length).toBeGreaterThan(2000);
    expect(part).not.toMatch(forbidden);
    // change_revise's dispatch in the catalog
    const catalog = src('lib/server/catalog.ts');
    const revise = catalog.slice(
      catalog.indexOf('if (tool.name === CHANGE_REVISE_TOOL.name)'),
      catalog.indexOf('if (isEngineTool(tool.name))'),
    );
    expect(revise.length).toBeGreaterThan(200);
    expect(revise).not.toMatch(forbidden);
    // and who may call each of them
    const callers: Record<string, string[]> = {
      reviseChangeCard: ['lib/server/catalog.ts', 'lib/server/changes.ts'],
      'beginCardComment|endCardComment': [
        'lib/server/assistant/routes.ts',
        'lib/server/changes.ts',
      ],
      answerReviewQuestion: [
        'lib/server/changes.ts',
        'routes/api/shell/changes/questions/[id]/answer/+server.ts',
      ],
      setReviewQuestions: [
        'lib/server/change-review.ts',
        'lib/server/changes.ts',
      ],
      'installChangeReview|reviewBatch': [
        'hooks.server.ts',
        'lib/server/change-review.ts',
      ],
    };
    for (const [names, ok] of Object.entries(callers)) {
      const re = new RegExp(`\\b(${names})\\b`);
      const users = files
        .filter(([f, t]) => !f.startsWith('lib/ui/') && re.test(strip(t)))
        .map(([f]) => f);
      expect(users.sort(), names).toEqual([...ok].sort());
    }
    // the comment route verifies the owner and only hands over to the assistant's comment turn
    const route = src('routes/api/shell/changes/cards/[id]/comment/+server.ts');
    expect(route).toMatch(/await ownerOf\(event\)/);
    expect(route).toMatch(/assistantRoutes\.comment\(/);
    // the answer route reads only a choice INDEX (never a command) and the owner session
    const answer = src(
      'routes/api/shell/changes/questions/[id]/answer/+server.ts',
    );
    expect(answer).toMatch(/await ownerOf\(event\)/);
    expect(answer).toMatch(/body\.choice/);
    expect(answer).not.toMatch(/body\.command|body\.commands/);
    // the assistant's tools: change_revise is the only one it gains, and nothing
    // in the tool catalog, MCP server or assistant names apply/undo/publish
    for (const f of [
      'lib/server/catalog.ts',
      'lib/server/engine-tools.ts',
      'lib/server/mcp-server.ts',
      'lib/server/policy.ts',
      'lib/server/assistant/turn.ts',
      'lib/server/assistant/scope.ts',
      'lib/server/assistant/routes.ts',
    ])
      expect(src(f), f).not.toMatch(
        /name:\s*['"](change_apply|apply_changes|change_undo|undo_changes|publish_changes)/,
      );
    // production registers the review (not only a test's injected one)
    expect(src('hooks.server.ts')).toMatch(/installChangeReview\(\)/);
    const review = src('lib/server/change-review.ts');
    expect(review).toMatch(/setAfterChecks\(/);
    expect(review).toMatch(/isCurrent\(\)/);
    expect(review).toMatch(/tools: \[\]/);
  });

  it('a workbook import can only record its own commands: it cannot apply, approve, undo or reach live', () => {
    const strip = (t: string) => t.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
    const src = (f: string) => strip(files.find(([n]) => n === f)?.[1] ?? '');
    const forbidden =
      /applyOwnBatch|undoOwnBatch|applyApproved|requestApply|requestApproval|decideApproval|publishApproved|publishDraft|undoBatch|approved\s*:\s*true|\.execute\(/;
    for (const f of [
      'lib/server/import-workflow.ts',
      'lib/server/import-assistant.ts',
      'lib/server/cloud-import.ts',
    ])
      expect(src(f), f).not.toMatch(forbidden);
    for (const f of [
      'lib/server/import-workflow.ts',
      'lib/server/import-assistant.ts',
    ])
      expect(src(f), f).not.toMatch(/getHost\(/);
    // the recording function and its workbook callers
    const users = files
      .filter(([, t]) => /\brecordImportCommand\b/.test(strip(t)))
      .map(([f]) => f)
      .sort();
    expect(users).toEqual([
      'lib/server/changes.ts',
      'lib/server/cloud-import.ts',
      'lib/server/import-workflow.ts',
    ]);
    // it refuses unless the import holds the copy, and it only records
    const changes = src('lib/server/changes.ts');
    const part = changes.slice(
      changes.indexOf('export function recordImportCommand'),
      changes.indexOf('export const settled'),
    );
    expect(part.length).toBeGreaterThan(500);
    expect(part).toMatch(/slot\?\.hold/);
    expect(part).toMatch(/requireOwner\(owner\)/);
    expect(part).not.toMatch(
      /applyOwnBatch|applyApproved|requestApply|publishApproved|publishDraft|undoBatch|approved\s*:\s*true|\.execute\(/,
    );
    // no route or tool reaches it
    for (const [f, t] of files.filter(
      ([f]) => f.startsWith('routes/') || f.startsWith('lib/server/assistant/'),
    ))
      expect(strip(t), f).not.toMatch(/recordImportCommand/);
  });

  it('only changes.ts and approvals.ts-owned paths execute commands on a host', () => {
    // a direct `.execute(` is a structural write: allow-listed on purpose
    const users = files
      .filter(
        ([f, t]) =>
          f.startsWith('lib/') && f.endsWith('.ts') && /\.execute\(/.test(t),
      )
      .map(([f]) => f)
      .sort();
    expect(users).toEqual([
      'lib/server/approvals.ts',
      'lib/server/builder.ts',
      'lib/server/changes.ts',
    ]);
  });

  it('request handlers never read an `approved` input', () => {
    const routes = files.filter(
      ([f]) => f.startsWith('routes/') && f.endsWith('+server.ts'),
    );
    expect(routes.length).toBeGreaterThan(5);
    for (const [f, t] of routes)
      expect(t, f).not.toMatch(/\.approved\b|get\(['"]approved/);
  });

  it('every route handler is builder (ownerOf), record (callerOf) or a named public/delegating one (#5197)', () => {
    // Per HANDLER, not per file: a file may mix classes (a record GET and an
    // owner-only DELETE). `callerOf` admits staff, so it may appear ONLY in
    // the pinned record handlers; every other handler calls `ownerOf`, or is
    // named below with the reason it needs neither.
    const RECORD = [
      'routes/+layout.server.ts#load',
      'routes/api/app/[...path]/+server.ts#GET',
      'routes/api/app/[...path]/+server.ts#HEAD',
      'routes/api/app/[...path]/+server.ts#POST',
      'routes/api/app/[...path]/+server.ts#PUT',
      'routes/api/app/[...path]/+server.ts#PATCH',
      'routes/api/events/+server.ts#GET',
      'routes/api/shell/help/context/+server.ts#GET',
      'routes/api/shell/records/[model]/+server.ts#GET',
      'routes/api/shell/records/[model]/+server.ts#POST',
      'routes/api/shell/records/[model]/[id]/+server.ts#GET',
      'routes/api/shell/records/[model]/[id]/+server.ts#PUT',
      'routes/api/shell/reports/[name]/+server.ts#GET',
      'routes/api/shell/reports/[name]/csv/+server.ts#GET',
      'routes/m/[model]/+page.server.ts#load',
      'routes/m/[model]/[id]/+page.server.ts#load',
      'routes/m/[model]/[id]/print/+page.server.ts#load',
      'routes/m/[model]/new/+page.server.ts#load',
      'routes/reports/+page.server.ts#load',
      'routes/reports/[name]/+page.server.ts#load',
    ].sort();
    // Exact subset of RECORD that may opt in to fail-closed guest admission
    // (`callerOf(event, { allowGuest: true })`): never PUT, PATCH, DELETE,
    // reports, /api/events, /mcp, or UI loads (#5197 G1).
    const GUEST_RECORD = [
      'routes/api/app/[...path]/+server.ts#GET',
      'routes/api/app/[...path]/+server.ts#HEAD',
      'routes/api/app/[...path]/+server.ts#POST',
      'routes/api/shell/records/[model]/+server.ts#GET',
      'routes/api/shell/records/[model]/+server.ts#POST',
      'routes/api/shell/records/[model]/[id]/+server.ts#GET',
    ].sort();
    // CORS preflight handlers for session-less guest record routes (#5197 G3).
    const GUEST_PREFLIGHT = [
      'routes/api/app/[...path]/+server.ts#OPTIONS',
      'routes/api/shell/records/[model]/+server.ts#OPTIONS',
      'routes/api/shell/records/[model]/[id]/+server.ts#OPTIONS',
    ].sort();
    // Neither: public, or one delegating to code that checks (and is itself
    // pinned elsewhere in this file or by its own test).
    const PUBLIC_OR_DELEGATING = [
      ...GUEST_PREFLIGHT,
      // liveness, sign-in and sign-out
      'routes/api/_runtime/health/+server.ts#GET',
      'routes/api/_runtime/owner-link/+server.ts#GET',
      'routes/auth/[provider]/callback/+server.ts#GET',
      'routes/auth/[provider]/login/+server.ts#GET',
      'routes/sign-out/+server.ts#POST',
      // a paired phone only, checked by the phone listener (pinned below)
      'routes/api/mobile/session/+server.ts#GET',
      'routes/api/mobile/session/+server.ts#DELETE',
      // the owner bootstrap and the pages that only read the profile
      'routes/setup/+page.server.ts#actions',
      'routes/setup/+page.server.ts#load',
      'routes/welcome/+page.server.ts#load',
      'routes/settings/+page.server.ts#load',
      'routes/settings/assistant/+page.server.ts#load',
      // the home page only reads counts through the record routes (each is callerOf)
      'routes/+page.server.ts#load',
      // the owner check is `asOwner` (smrt-inference's shared controller)
      'routes/settings/inference/+page.server.ts#actions',
      'routes/settings/inference/+page.server.ts#load',
      // the owner session or a one-use link token (never staff)
      'routes/api/shell/app/receive/+server.ts#POST',
      // one-line delegates whose implementations call ownerOf (pinned below)
      'routes/api/assistant/status/+server.ts#GET',
      'routes/api/assistant/threads/+server.ts#GET',
      'routes/api/assistant/threads/[id]/+server.ts#GET',
      'routes/api/assistant/turn/+server.ts#POST',
      // The managed-model handler restores the local owner session for every operation.
      'routes/api/connect-ai/managed-local-model/+server.ts#GET',
      'routes/api/connect-ai/managed-local-model/+server.ts#POST',
      // owner-only look (theme preset + colour scheme); the handlers call ownerOf (pinned below)
      'routes/api/shell/appearance/+server.ts#GET',
      'routes/api/shell/appearance/+server.ts#PUT',
      // owner-only template catalog; the handlers call ownerOf (pinned below)
      'routes/api/shell/templates/+server.ts#GET',
      'routes/api/shell/templates/+server.ts#POST',
      'routes/api/shell/onboarding/+server.ts#GET',
      'routes/api/shell/onboarding/chatgpt/+server.ts#GET',
      'routes/api/shell/onboarding/chatgpt/+server.ts#POST',
      'routes/api/shell/onboarding/complete/+server.ts#POST',
      'routes/api/shell/onboarding/connect/+server.ts#POST',
      'routes/api/shell/onboarding/engine/+server.ts#POST',
      'routes/api/shell/onboarding/local/+server.ts#GET',
      'routes/api/shell/onboarding/local/+server.ts#POST',
      'routes/api/shell/onboarding/skip/+server.ts#POST',
      // the MCP policy: owner everything, staff only their granted record tools
      'routes/mcp/+server.ts#POST',
      'routes/mcp/remote/+server.ts#POST',
      'routes/.well-known/oauth-protected-resource/mcp/remote/+server.ts#GET',
    ].sort();
    const strip = (t: string) => t.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
    const handlers: { id: string; text: string }[] = [];
    for (const [f, raw] of files) {
      if (!/^routes\/.*\+(server|page\.server|layout\.server)\.ts$/.test(f))
        continue;
      // `svelte-kit sync` writes the generated model REST (gitignored); the
      // hand-written routes are the ones this rule is about.
      if (raw.startsWith('// Auto-generated by @smrt/core')) continue;
      const text = strip(raw);
      // top-level declarations, so an alias can be followed to its body
      const decl =
        /^(?:export\s+)?(?:async\s+)?(?:const|function|let)\s+(\w+)/gm;
      const marks = [...text.matchAll(decl)].map((m) => ({
        name: m[1],
        at: m.index as number,
        exported: m[0].startsWith('export'),
      }));
      const body = (i: number) =>
        text.slice(marks[i].at, marks[i + 1]?.at ?? text.length);
      for (let i = 0; i < marks.length; i++) {
        if (
          !marks[i].exported ||
          !/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|load|actions)$/.test(
            marks[i].name,
          )
        )
          continue;
        let code = body(i);
        const alias = /=\s*(\w+);?\s*$/.exec(code);
        const target = alias ? marks.findIndex((m) => m.name === alias[1]) : -1;
        if (target >= 0) code = body(target);
        if (f === 'routes/+layout.server.ts' && marks[i].name === 'load') {
          const delegated = layoutPolicyBody(raw);
          expect(
            delegated,
            'layout must call the verified local policy body',
          ).not.toBeNull();
          code += `\n${strip(delegated ?? '')}`;
        }
        handlers.push({ id: `${f}#${marks[i].name}`, text: code });
      }
    }
    expect(handlers.length).toBeGreaterThan(60);
    const ids = new Set(handlers.map((h) => h.id));
    for (const id of [...RECORD, ...PUBLIC_OR_DELEGATING])
      expect(ids.has(id), `${id} is listed but not found`).toBe(true);
    const named = new Set([...RECORD, ...PUBLIC_OR_DELEGATING]);
    expect(named.size).toBe(RECORD.length + PUBLIC_OR_DELEGATING.length);
    const callers = handlers
      .filter((h) => /\bcallerOf\(/.test(h.text))
      .map((h) => h.id)
      .sort();
    // callerOf only where pinned, and every pinned one calls it
    expect(callers).toEqual(RECORD);
    const guestCallers = handlers
      .filter((h) => /\ballowGuest\s*:\s*true\b/.test(h.text))
      .map((h) => h.id)
      .sort();
    expect(guestCallers).toEqual(GUEST_RECORD);
    const preflights = handlers
      .filter((h) => /\bguestPreflight\(/.test(h.text))
      .map((h) => h.id)
      .sort();
    expect(preflights).toEqual(GUEST_PREFLIGHT);
    for (const h of handlers.filter((x) => GUEST_PREFLIGHT.includes(x.id)))
      expect(h.text, h.id).not.toMatch(
        /\b(ownerOf|callerOf|hostFor|getHost|runCommand|runRest)\(/,
      );
    for (const h of handlers) {
      if (named.has(h.id)) {
        // a public/delegating handler claims no verified owner of its own
        if (!RECORD.includes(h.id))
          expect(h.text, h.id).not.toMatch(/\bcallerOf\(/);
        continue;
      }
      // everything else is a builder handler
      expect(h.text, h.id).toMatch(/\bownerOf\(/);
      expect(h.text, h.id).not.toMatch(/\bcallerOf\(/);
    }
    // a record handler never admits staff to a structural command or a delete,
    // and never builds the owner's authority by hand
    for (const h of handlers.filter((x) => RECORD.includes(x.id)))
      expect(h.text, h.id).not.toMatch(
        /runCommand\(|requestRecordDelete\(|decideApproval|requestApproval\(|\bprincipalFor\(|\bauthorCaller\(|\brunAs\(/,
      );
    // Only the trusted thrower or its exact same-error/request native adapter.
    for (const h of handlers.filter(
      (x) => !named.has(x.id) || RECORD.includes(x.id),
    )) {
      const [path] = h.id.split('#');
      const module = files.find(([file]) => file === path)?.[1] ?? '';
      expect(unsafePolicyCatch(module, h.text), h.id).toBe(false);
    }
    // no other way to export a handler: no export lists, aliases or destructuring
    for (const [f, raw] of files.filter(([f]) =>
      /^routes\/.*\+(server|page\.server|layout\.server)\.ts$/.test(f),
    )) {
      const text = strip(raw);
      expect(text, f).not.toMatch(/^export\s*\{(?![^}]*\btype\b)/m);
      expect(text, f).not.toMatch(/^export\s+(const|let)\s*[{[]/m);
      expect(text, f).not.toMatch(/^export\s+default\b/m);
    }
    // api/app's shared pass() takes the verified caller; it checks nothing itself
    const appRoute = strip(
      files.find(([f]) => f === 'routes/api/app/[...path]/+server.ts')?.[1] ??
        '',
    );
    const pass = appRoute.slice(
      appRoute.indexOf('async function pass('),
      appRoute.indexOf('const record:'),
    );
    expect(pass.length).toBeGreaterThan(300);
    expect(pass).toMatch(/who: Caller/);
    expect(pass).toMatch(/principalOfCaller\(who/);
    expect(pass).not.toMatch(
      /\b(ownerOf|callerOf|principalFor|authorCaller|runAs)\(/,
    );
    // /mcp still mounts the policy-checked MCP server, and that server still authorizes every call
    const mcpRoute = strip(
      files.find(([f]) => f === 'routes/mcp/+server.ts')?.[1] ?? '',
    );
    expect(mcpRoute).toMatch(/mountMcpRoute\(createShellMcpServer\(/);
    expect(mcpRoute).toMatch(/resolvePrincipal: principalFromSessionLocals/);
    const mcpServer = strip(
      files.find(([f]) => f === 'lib/server/mcp-server.ts')?.[1] ?? '',
    );
    expect(mcpServer).toMatch(/await authorizeCall\(who, name, scope\)/);
    expect(mcpServer).toMatch(/toolsFor\(who/);
  });

  it('every /api/mobile route answers a paired phone only (#6447)', () => {
    const routes = files.filter(([f]) => f.startsWith('routes/api/mobile/'));
    expect(routes.map(([f]) => f)).toEqual([
      'routes/api/mobile/session/+server.ts',
    ]);
    for (const [f, t] of routes) {
      const handlers = t.match(/^export const [A-Z]+/gm) ?? [];
      const delegates =
        t.match(
          /^export const [A-Z]+: RequestHandler = \(event\) =>\s*phoneRoute\(event,/gm,
        ) ?? [];
      expect(handlers.length, f).toBeGreaterThan(0);
      expect(delegates.length, f).toBe(handlers.length);
    }
    // The route itself is in smrt-cli's local services.
    const sessions = readFileSync(
      new URL(
        '../../../../cli/src/local-services/phone-sessions.ts',
        import.meta.url,
      ),
      'utf8',
    );
    expect(sessions).toMatch(
      /if \(!\(await isPhoneRequest\(event\)\)\)\s*return serviceJson\([^)]*404\)/,
    );
    // and its session is refused as a cookie before any route runs
    expect(files.find(([f]) => f === 'hooks.server.ts')?.[1]).toMatch(
      /sequence\(\s*withPhoneSession\(runtime\.handle, \(\) => runtime\.sessionCookie\.name\),\s*refusePhoneSessionCookie,/,
    );
  });

  it('every onboarding route is a one-line delegate, and each handler checks the owner', () => {
    const routes = files.filter(([f]) =>
      /^routes\/api\/shell\/onboarding\/(.*\/)?\+server\.ts$/.test(f),
    );
    expect(routes.length).toBe(7);
    for (const [f, t] of routes)
      expect(t, f).toMatch(
        /onboardingRoutes\.(state|connect|engine|localState|local|chatgptState|chatgpt|complete|skip)\(/,
      );
    const impl = files.find(([f]) => f === 'lib/server/onboarding.ts');
    expect((impl?.[1].match(/await ownerOf\(event\)/g) ?? []).length).toBe(9);
  });

  it('the agent CLI engine never decides approvals or sets `approved`', () => {
    for (const [f, t] of files.filter(
      ([f]) =>
        f.startsWith('lib/server/agent-cli/') ||
        f === 'lib/server/assistant/agent-turn.ts' ||
        f === 'lib/server/assistant/model.ts' ||
        f === 'lib/server/chatgpt.ts' ||
        f === 'lib/server/onboarding.ts',
    ))
      expect(t, f).not.toMatch(
        /decideApproval|approved\s*:\s*true|'approval_decide'/,
      );
  });

  it('every appearance route is a one-line delegate, and each handler checks the owner', () => {
    const routes = files.filter(([f]) =>
      /^routes\/api\/shell\/appearance\/\+server\.ts$/.test(f),
    );
    expect(routes.length).toBe(1);
    expect(routes[0][1]).toMatch(/appearanceRoutes\.state\(/);
    expect(routes[0][1]).toMatch(/appearanceRoutes\.save\(/);
    const impl = files.find(([f]) => f === 'lib/server/appearance.ts');
    expect((impl?.[1].match(/await ownerOf\(event\)/g) ?? []).length).toBe(2);
  });

  it('every template route is a one-line delegate, and each handler checks the owner', () => {
    const routes = files.filter(([f]) =>
      /^routes\/api\/shell\/templates\/\+server\.ts$/.test(f),
    );
    expect(routes.length).toBe(1);
    expect(routes[0][1]).toMatch(/templateRoutes\.list\(/);
    expect(routes[0][1]).toMatch(/templateRoutes\.add\(/);
    const impl = files.find(([f]) => f === 'lib/server/template-routes.ts');
    expect((impl?.[1].match(/await ownerOf\(event\)/g) ?? []).length).toBe(2);
  });

  it('every assistant route is a one-line delegate, and each handler checks the owner', () => {
    const routes = files.filter(([f]) =>
      /^routes\/api\/assistant\/.*\+server\.ts$/.test(f),
    );
    expect(routes.length).toBe(4);
    for (const [f, t] of routes)
      expect(t, f).toMatch(/assistantRoutes\.(status|threads|thread|turn)\(/);
    const impl = files.find(([f]) => f === 'lib/server/assistant/routes.ts');
    expect((impl?.[1].match(/await ownerOf\(event\)/g) ?? []).length).toBe(4);
  });

  it('only host.ts turns on `autoApprove`, and only for a draft copy', () => {
    const offenders = files
      .filter(
        ([f, text]) =>
          f !== 'lib/server/host.ts' && /autoApprove\s*:\s*true/.test(text),
      )
      .map(([f]) => f);
    expect(offenders).toEqual([]);
    const host = files.find(([f]) => f === 'lib/server/host.ts')?.[1] ?? '';
    // exactly one site, inside the function that opens a draft's host
    expect(host.match(/autoApprove\s*:\s*true/g)?.length).toBe(1);
    expect(host).toMatch(
      /export function openDraftHost[\s\S]{0,600}autoApprove: true/,
    );
  });

  it('no request path reaches a host without naming the copy (hostFor, never getHost)', () => {
    const named = [
      'lib/server/builder.ts',
      'lib/server/catalog.ts',
      'lib/objects/App.ts',
      'routes/api/shell/describe/+server.ts',
      'routes/api/shell/history/+server.ts',
      'routes/api/shell/undo/+server.ts',
      'routes/api/shell/undo-to/+server.ts',
      'routes/api/shell/records/[model]/+server.ts',
      'routes/api/shell/records/[model]/[id]/+server.ts',
      'routes/api/app/[...path]/+server.ts',
    ];
    for (const f of named) {
      const text = files.find(([name]) => name === f)?.[1];
      expect(text, f).toBeTruthy();
      expect(text, f).not.toMatch(/\bgetHost\(/);
    }
    // and each of the routes reads the copy from the request
    for (const f of named.filter((n) => n.startsWith('routes/')))
      expect(files.find(([name]) => name === f)?.[1], f).toMatch(
        /hostFor\('live'\)|requestRecordDelete|describeCopy|historyFor|runCommand|runRest|App\./,
      );
  });

  it('no MCP tool, /mcp route or assistant tool path reaches managed model install, license acceptance, use or cancel', () => {
    // Downloading, accepting a license and switching the engine are UI-only
    // (agents/ui-api-mcp-parity.md): they need the same-origin REST POST and
    // its one-time offer. Only these files may name the mutating control.
    const mutating =
      /\b(?:acknowledgeLicense|install|activate|cancel|reserveDownload)\s*\(|\bbinding\.select\b|\.select\(\s*targetId|\[\s*['"`](?:install|activate|cancel|acknowledgeLicense|reserveDownload|select)['"`]\s*\]|\.(?:install|activate|cancel|acknowledgeLicense|reserveDownload)\.(?:call|apply|bind)\b/;
    // The REST route is the one place the owner's one-time offer is checked;
    // the wrapper only builds its owner binding (select) and holds no offer.
    const allowed = new Set([
      'routes/api/connect-ai/managed-local-model/+server.ts',
      'lib/server/managed-local-model.ts',
    ]);
    const code = (text: string) =>
      text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    // Derived, not listed: every server file under lib/server/ or routes/ that
    // reaches the desktop control or the wrapper around it is checked, by a
    // static import, a dynamic import() or one level of re-export, so a new
    // importer cannot slip by.
    const control =
      /(?:@happyvertical\/smrt-desktop\/managed-local-model|(?:\.{1,2}\/|#lib\/server\/|\$lib\/server\/)(?:[\w.-]+\/)*managed-local-model(?:\.[jt]s)?)/;
    const quoted = (re: RegExp) => `['"]${re.source}['"]`;
    const reaches = (t: string, target: RegExp = control) =>
      new RegExp(`from\\s+${quoted(target)}`).test(t) ||
      new RegExp(`\\bimport\\s*\\(\\s*${quoted(target)}\\s*\\)`).test(t) ||
      new RegExp(`\\bimport\\s+${quoted(target)}`).test(t);
    const reExports = (t: string) =>
      new RegExp(`\\bexport\\b[^;]*?\\bfrom\\s+${quoted(control)}`).test(t);
    const importersOf = (
      list: readonly (readonly [string, string])[],
    ): (readonly [string, string])[] => {
      const scanned = list.filter(
        ([f]) =>
          (f.startsWith('lib/server/') || f.startsWith('routes/')) &&
          !allowed.has(f),
      );
      const direct = scanned.filter(([, raw]) => reaches(code(raw)));
      // One level: a file that re-exports the control hands it to whoever
      // imports that file by name.
      const hubs = direct
        .filter(([, raw]) => reExports(code(raw)))
        .map(([f]) => f.replace(/^.*\//, '').replace(/\.[jt]s$/, ''));
      const viaHub = scanned.filter(
        ([f, raw]) =>
          !direct.some(([d]) => d === f) &&
          hubs.some((hub) =>
            reaches(
              code(raw),
              new RegExp(
                `(?:\\.{1,2}/|#lib/server/|\\$lib/server/)(?:[\\w.-]+/)*${hub.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\.[jt]s)?`,
              ),
            ),
          ),
      );
      return [...direct, ...viaHub];
    };
    // Positive controls: each new pattern bites on a minimal fixture, so a
    // regex that silently stops matching cannot pass this test.
    for (const call of [
      'await control.install.call(control, id, rev, lic);',
      'control.activate.apply(control, args);',
      'const go = control.cancel.bind(control);',
      'control.acknowledgeLicense.call(control, a, b, c);',
      'control.reserveDownload.bind(control)(id);',
    ])
      expect(call, call).toMatch(mutating);
    expect('control.status(id)').not.toMatch(mutating);
    const fixture = (name: string, text: string) => [name, text] as const;
    const planted = importersOf([
      fixture(
        'lib/server/a.ts',
        "const m = await import('./managed-local-model.js');",
      ),
      fixture(
        'routes/api/b/+server.ts',
        "import { desktopManagedLocalModel } from '#lib/server/managed-local-model';",
      ),
      fixture(
        'lib/server/hub.ts',
        "export * from '@happyvertical/smrt-desktop/managed-local-model';",
      ),
      fixture(
        'routes/api/c/+server.ts',
        "import { x } from '../../lib/server/hub.js';",
      ),
      fixture(
        'lib/server/unrelated.ts',
        "import { y } from './managed-model-tools.js';",
      ),
    ]).map(([f]) => f);
    expect(planted.sort()).toEqual([
      'lib/server/a.ts',
      'lib/server/hub.ts',
      'routes/api/b/+server.ts',
      'routes/api/c/+server.ts',
    ]);
    const importers = importersOf(files);
    // The check must keep seeing the files it exists to guard.
    for (const guarded of [
      'lib/server/managed-model-tools.ts',
      'lib/server/assistant/config.ts',
    ])
      expect(
        importers.map(([f]) => f),
        guarded,
      ).toContain(guarded);
    for (const [f, raw] of importers) {
      const t = code(raw);
      expect(t.match(/\backnowledgeLicense\b/), f).toBeNull();
      expect(t, f).not.toMatch(mutating);
    }
    for (const [f, raw] of files) {
      const t = code(raw);
      if (!/managed/i.test(t) || allowed.has(f)) continue;
      expect(t.match(/\backnowledgeLicense\b/), f).toBeNull();
      if (
        f === 'lib/server/catalog.ts' ||
        f === 'lib/server/engine-tools.ts' ||
        f === 'lib/server/mcp-server.ts' ||
        f.startsWith('lib/server/assistant/')
      )
        expect(t, f).not.toMatch(mutating);
    }
    const tools = code(
      files.find(([f]) => f === 'lib/server/managed-model-tools.ts')?.[1] ?? '',
    );
    // The control is only ever listed or read, never called to change state.
    expect(tools).toMatch(/desktopManagedLocalModel\(\)/);
    expect(tools).toMatch(/control\.list|control\.status/);
    expect(tools).not.toMatch(/control\.(?!list|status|qualificationBlocked)/);
    expect(tools).not.toMatch(
      /\.(?:selected|stop)\(|sameOrigin|\.offer\b|\.license\b|\.notice\b/,
    );
    // No byte-count figure other than the download size may be surfaced.
    expect(tools).not.toMatch(/disclosure|freeBytes|totalBytes|requiredBytes/);
  });

  it('the assistant never decides approvals or reads a login', () => {
    for (const [f, t] of files.filter(([f]) =>
      f.startsWith('lib/server/assistant/'),
    )) {
      if (f === 'lib/server/assistant/turn.ts')
        // only the deny list may name it
        expect(t.match(/'approval_decide'/g)?.length ?? 0).toBe(1);
      else expect(t, f).not.toMatch(/'approval_decide'|decideApproval/);
    }
  });
  it('new engine catalog adapters keep the owner, target and approval boundaries', () => {
    const adapter =
      files.find(([f]) => f === 'lib/server/engine-tools.ts')?.[1] ?? '';
    expect(adapter).toMatch(/await assertOwner\(\)/);
    expect(adapter).toMatch(/hostFor\(scope.records\)/);
    expect(adapter).toMatch(/structureHost\(\)/);
    expect(adapter).toMatch(/runCommand\(/);
    expect(adapter).not.toMatch(/\.execute\(|approved\s*:/);
    for (const name of [
      'setcalculation',
      'definereport',
      'renamereport',
      'removereport',
      'loadrecords',
      'extractmodel',
      'mergerecords',
      'runreport',
    ])
      expect(adapter).toContain(`app_${name}`);
  });
});

describe('engine principal invariants (#5188)', () => {
  it('nothing outside the engine mints the system principal', () => {
    const offenders = files
      .filter(([, t]) => /mintSystemPrincipal/.test(t))
      .map(([f]) => f);
    expect(offenders).toEqual([]);
    const index = readFileSync(join(root, 'engine', 'index.ts'), 'utf8');
    expect(index).not.toMatch(/mintSystemPrincipal/);
  });

  it('no route or shell source builds a principal by hand', () => {
    // `enginePrincipal` is called only from owner.ts (`principalFor`), which
    // takes an owner that `requireOwner` verified.
    const offenders = files
      .filter(
        ([f, t]) =>
          !f.endsWith('lib/server/owner.ts') &&
          !f.startsWith('test/') &&
          /enginePrincipal\s*\(/.test(t),
      )
      .map(([f]) => f);
    expect(offenders).toEqual([]);
  });
});
