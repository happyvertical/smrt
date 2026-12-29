/**
 * Scan for hand-written substitutes for a permission check (#6470).
 *
 * The question "may this person do this?" has one answer in
 * `@happyvertical/smrt-users`: `can()`, and `isInstallationOwner()` for the
 * whole installation. This finds server code that answers it some other way.
 *
 * One file, three callers: the `smrt()` Vite plugin, `smrt doctor` and
 * `scripts/check-permission-shortcuts.mjs`. The script runs it under plain
 * `node` before anything is built, so this file imports nothing from the
 * package and uses only TypeScript that Node can strip.
 *
 * Syntactic and per file: a value passed between files is not followed. Each
 * file is parsed once, walked once, and every name lookup is a map read, so
 * the cost is linear in the source.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { type Comment, parseSync } from 'oxc-parser';

export type PermissionShortcutRule =
  | 'owner-count'
  | 'email-list'
  | 'role-permission-table'
  | 'open-unless-production'
  | 'role-name'
  | 'exception-without-reason';

/** One finding. `key` is stable when lines move; baselines count by it. */
export interface PermissionShortcutFinding {
  rule: PermissionShortcutRule;
  /** `role-name` is `low`: often a label or a rule about roles themselves. */
  severity: 'warning' | 'low';
  file: string;
  line: number;
  snippet: string;
  message: string;
  key: string;
}

/** `key -> count` of the findings an application already had. */
export type PermissionShortcutBaseline = Record<string, number>;

/** Baseline file name, beside the project's `package.json`. */
export const PERMISSION_SHORTCUT_BASELINE = 'smrt-permission-baseline.json';

const CALLS =
  'can(person, permission, tenant, { db }) or isInstallationOwner(person, { db }) from @happyvertical/smrt-users';

const MESSAGES: Record<PermissionShortcutRule, string> = {
  'owner-count': `decides access by counting owners or taking the first one, which says nothing about this person and breaks with a second owner. Use ${CALLS}.`,
  'email-list': `grants access by comparing an email address with a configured list. Grant a permission once, then check it with ${CALLS}.`,
  'role-permission-table':
    'keeps its own table of what each role may do, so a denied or edited permission is ignored. Use can(person, permission, tenant, { db }) from @happyvertical/smrt-users, which reads the stored grants.',
  'open-unless-production': `leaves sign-in or a bypass open whenever NODE_ENV is not "production", including when it is unset. Require a setting that switches it on, and check people with ${CALLS}.`,
  'role-name': `compares a role name. Ask for the permission instead: ${CALLS}.`,
  'exception-without-reason':
    'has a smrt-permission-ok comment with no reason. Write why the line is safe: // smrt-permission-ok: <reason>.',
};

// biome-ignore lint/suspicious/noExplicitAny: ESTree nodes are walked structurally
type Node = any;

const WORD = /[A-Z]?[a-z]+|[A-Z]+(?![a-z])/g;
const words = (name: string): string[] =>
  (name.match(WORD) ?? []).map((word) => word.toLowerCase());

/** Words that may surround "owner" in the name of a list or count of owners. */
const OWNER_WORDS = new Set(['owner', 'owners', 'admin', 'admins']);
const OWNER_COMPANY = new Set(
  (
    'super superuser superusers user users member members membership memberships active sole ' +
    'only existing tenant tenants other others remaining current all list rows row ids id people ' +
    'persons accounts installation platform system local operator operators candidate candidates ' +
    'first find get list load fetch query count number num total of for by role'
  ).split(' '),
);
const PRIVILEGED = new Set(
  'owner owners admin admins super superuser superusers superadmin superadmins operator operators staff root'.split(
    ' ',
  ),
);
const ROLE_NAMES = new Set(
  'owner admin superadmin super_admin super-admin administrator'.split(' '),
);
const TABLE_ROLES = new Set([
  ...ROLE_NAMES,
  ...'member viewer editor manager staff guest user operator'.split(' '),
]);
const PERMISSION_WORDS = new Set(
  'permission permissions capability capabilities scope scopes grant grants privileges abilities'.split(
    ' ',
  ),
);
const PERMISSION_SLUG = /^(?:\*|[a-z][\w-]*[.:][\w.:*-]+)$/i;
const ACCESS_NAME =
  /bypass|dev[-_ ]?(?:auth|login|session|user|sign)|sign[-_ ]?in|log[-_ ]?in|impersonat|skip[-_ ]?auth|demo[-_ ]?(?:user|owner|session|auth)|auto[-_ ]?login|fake[-_ ]?(?:user|auth|session)|session[-_ ]?for/i;
/** Refusing to leave a tenant without an owner is what a count is for. */
const LAST_OWNER =
  /\b(?:last|at least one|retain|protect|without)\b.{0,24}\b(?:owner|admin|tenant)/i;
/** The initializer already selects one person's rows. */
const ONE_PERSON =
  /where:[^}]{0,200}\buser_?id\b|\buser_?id\b *===|=== *[\w.]*user\.?_?id\b/i;
const REFUSAL_CALL =
  /^(?:error|fail|redirect|deny|forbid|forbidden|unauthorized|reject)$/;
const SELECTS = /^(?:find|findLast|findIndex|filter|map|sort|toSorted)$/;
const EXCEPTION = /smrt-permission-ok\b:?(.*)/s;

const WRAPPERS = new Set([
  'TSNonNullExpression',
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion',
  'ParenthesizedExpression',
  'ChainExpression',
  'AwaitExpression',
]);
function unwrap(node: Node): Node {
  let current = node;
  while (current && WRAPPERS.has(current.type)) {
    current = current.expression ?? current.argument;
  }
  return current;
}

/** The last name of an expression: `a.b` -> `b`, `find()` -> `find`. */
function nameOf(node: Node): string {
  const target = unwrap(node);
  switch (target?.type) {
    case 'Identifier':
      return target.name;
    case 'MemberExpression':
      if (!target.computed) return target.property.name ?? '';
      return stringOf(target.property) ?? '';
    case 'CallExpression':
      return nameOf(target.callee);
    default:
      return '';
  }
}

function stringOf(node: Node): string | undefined {
  const target = unwrap(node);
  return target?.type === 'Literal' && typeof target.value === 'string'
    ? target.value
    : undefined;
}
const isNumber = (node: Node): boolean =>
  unwrap(node)?.type === 'Literal' && typeof unwrap(node).value === 'number';

/** Whether a name can mean a list of owners: `owners`, `activeOwnerIds`. */
function isOwnerListName(name: string): boolean {
  const parts = words(name);
  return (
    parts.some((part) => OWNER_WORDS.has(part)) &&
    parts.every((part) => OWNER_WORDS.has(part) || OWNER_COMPANY.has(part)) &&
    /s$|list|count|number|total|rows/i.test(name)
  );
}

const COMPARE = new Set(['===', '!==', '==', '!=', '<', '>', '<=', '>=']);

/**
 * `process.env.NODE_ENV`, `env.NODE_ENV ?? 'development'`. A default of
 * 'production' is closed when the variable is unset, so it does not count.
 */
const isNodeEnv = (node: Node): boolean => {
  const target = unwrap(node);
  return target?.type === 'LogicalExpression'
    ? isNodeEnv(target.left) && stringOf(target.right) !== 'production'
    : nameOf(target) === 'NODE_ENV';
};

/** What an expression says about production, or undefined. */
function productionTest(
  node: Node,
  names: Map<string, 'is' | 'not'>,
): 'is' | 'not' | undefined {
  const target = unwrap(node);
  if (target?.type === 'Identifier') return names.get(target.name);
  if (target?.type === 'UnaryExpression' && target.operator === '!') {
    const inner = productionTest(target.argument, names);
    return inner && (inner === 'is' ? 'not' : 'is');
  }
  if (target?.type !== 'BinaryExpression') return undefined;
  const { left, right, operator } = target;
  const matches =
    (isNodeEnv(left) && stringOf(right) === 'production') ||
    (isNodeEnv(right) && stringOf(left) === 'production');
  if (!matches) return undefined;
  if (operator === '===' || operator === '==') return 'is';
  return operator === '!==' || operator === '!=' ? 'not' : undefined;
}

function statements(node: Node): Node[] {
  if (!node) return [];
  return node.type === 'BlockStatement' ? node.body : [node];
}
function refuses(statement: Node): boolean {
  if (statement.type === 'ThrowStatement') return true;
  if (statement.type === 'ReturnStatement') return true;
  return (
    statement.type === 'ExpressionStatement' &&
    unwrap(statement.expression)?.type === 'CallExpression' &&
    REFUSAL_CALL.test(nameOf(statement.expression))
  );
}
const decides = (node: Node): boolean => statements(node).some(refuses);
const isVerdict = (node: Node): boolean => {
  const target = unwrap(node);
  return (
    target?.type === 'Literal' &&
    (typeof target.value === 'boolean' || target.raw === 'null')
  );
};
/** "Nobody", as the other branch of `only ? owner : undefined`. */
const isNobody = (node: Node): boolean =>
  isVerdict(node) || nameOf(node) === 'undefined';

/** Cheap filter: a file without these words cannot produce a finding. */
export function sourceMayContainPermissionShortcut(source: string): boolean {
  return /NODE_ENV|smrt-permission-ok|owner|admin|staff|operator|superuser/i.test(
    source,
  );
}

interface Scope {
  name: string;
  /** Names bound to an owner count or a first owner -> the binding. */
  owners: Map<string, Node>;
  parent?: Scope;
}

/** Scan one source file. A file that does not parse yields nothing. */
export function scanPermissionShortcuts(
  source: string,
  file: string,
): PermissionShortcutFinding[] {
  if (!sourceMayContainPermissionShortcut(source)) return [];
  const parsed = parseSync(file, source);
  if (parsed.errors.length > 0) return [];

  const lineStarts = [0];
  for (
    let at = source.indexOf('\n');
    at !== -1;
    at = source.indexOf('\n', at + 1)
  ) {
    lineStarts.push(at + 1);
  }
  const lineOf = (offset: number): number => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lineStarts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
  const slice = (node: Node, max = 400): string =>
    source.slice(node.start, Math.min(node.end, node.start + max));

  const peopleFile = /\bmemberships?\b|\broles?\b/i.test(source);

  const findings: PermissionShortcutFinding[] = [];
  const emit = (rule: PermissionShortcutRule, start: number, end: number) => {
    const snippet = source
      .slice(start, Math.min(end, start + 160))
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100);
    findings.push({
      rule,
      severity: rule === 'role-name' ? 'low' : 'warning',
      file,
      line: lineOf(start),
      snippet,
      message: MESSAGES[rule],
      key: `${file}::${rule}::${snippet}`,
    });
  };

  const exceptions = readExceptions(parsed.comments, source, lineOf, emit);
  /** One finding per rule and line: `a.length === 1 && a[0]` is one mistake. */
  const reported = new Set<string>();
  const report = (rule: PermissionShortcutRule, node: Node, at: Node) => {
    const place = `${rule}:${lineOf(node.start)}`;
    if (reported.has(place)) return;
    reported.add(place);
    if (
      exceptions.has(lineOf(node.start)) ||
      exceptions.has(lineOf(at.start))
    ) {
      return;
    }
    emit(rule, node.start, node.end);
  };

  /** The start of each declared name's initializer, to tell owners apart. */
  const origins = new Map<string, string>();
  /** Names of collections of people filled in a loop over a list of owners. */
  const gathered = new Set<string>();

  /**
   * A list of people who own or administer a tenant. Code also has owners of
   * records, files and names, so the word alone is not enough: the list must
   * come from roles or memberships, and not already be about one person.
   */
  const isOwnerList = (node: Node): boolean => {
    const target = unwrap(node);
    const name = nameOf(target);
    if (target.type === 'Identifier' && gathered.has(name)) return true;
    if (!isOwnerListName(name)) return false;
    const origin =
      target.type === 'Identifier' ? origins.get(name) : slice(target);
    if (origin !== undefined && ONE_PERSON.test(origin)) return false;
    return (
      /active|admin|super|member/i.test(name) ||
      /role|member|admin|active_?owner/i.test(origin ?? '') ||
      (origin === undefined && peopleFile)
    );
  };
  /** `for (const o of owners) people.set(o.userId, o)`: people is owners too. */
  const gather = (loop: Node) => {
    if (!isOwnerList(loop.right)) return;
    const each = loop.left.declarations?.[0]?.id?.name;
    const walk = (node: Node): void => {
      if (node.type === 'CallExpression') {
        const callee = unwrap(node.callee);
        const into =
          callee?.type === 'MemberExpression' &&
          /^(?:add|push|set)$/.test(nameOf(callee))
            ? unwrap(callee.object)
            : undefined;
        const [what] = node.arguments;
        if (
          into?.type === 'Identifier' &&
          what &&
          (nameOf(what) === each || /user|person/i.test(nameOf(what)))
        ) {
          gathered.add(into.name);
        }
      }
      for (const child of Object.values(node).flat()) {
        if ((child as Node)?.type) walk(child as Node);
      }
    };
    walk(loop.body);
  };
  const isOwnerCount = (node: Node): boolean => {
    const target = unwrap(node);
    if (
      target?.type === 'MemberExpression' &&
      !target.computed &&
      /^(?:length|size)$/.test(target.property.name)
    ) {
      return isOwnerList(target.object);
    }
    return /count|number|total/i.test(nameOf(target)) && isOwnerList(target);
  };
  /** `owners[0]`, `owners.at(0)`, `findFirstOwner()`. */
  const isFirstOwner = (node: Node): boolean => {
    const target = unwrap(node);
    if (target?.type === 'MemberExpression' && target.computed) {
      return unwrap(target.property)?.value === 0 && isOwnerList(target.object);
    }
    if (target?.type !== 'CallExpression') return false;
    const callee = unwrap(target.callee);
    if (callee?.type === 'MemberExpression' && nameOf(callee) === 'at') {
      return (
        unwrap(target.arguments[0])?.value === 0 && isOwnerList(callee.object)
      );
    }
    const parts = words(nameOf(callee));
    return (
      parts.some((part) => part === 'first' || part === 'sole') &&
      parts.some((part) => OWNER_WORDS.has(part))
    );
  };
  /**
   * A count compared with a number other than zero. "Is there any owner yet?"
   * is about the installation being set up, not about a person.
   */
  const isOwnerCountTest = (node: Node): boolean => {
    if (node.type !== 'BinaryExpression' || !COMPARE.has(node.operator)) {
      return false;
    }
    const [count, number] = isNumber(node.right)
      ? [node.left, node.right]
      : [node.right, node.left];
    return (
      isNumber(number) && unwrap(number).value !== 0 && isOwnerCount(count)
    );
  };

  const production = new Map<string, 'is' | 'not'>();
  /** Names whose value comes from the environment or a config object. */
  const configured = new Set<string>();

  const isConfigured = remember((node: Node): boolean => {
    const target = unwrap(node);
    if (target?.type === 'Identifier') {
      const parts = words(target.name);
      return (
        configured.has(target.name) ||
        (parts.some((part) => PRIVILEGED.has(part)) &&
          parts.some((part) => part === 'email' || part === 'emails'))
      );
    }
    if (target?.type === 'CallExpression') {
      return isConfigured(target.callee) || target.arguments.some(isConfigured);
    }
    if (target?.type === 'MemberExpression') {
      return (
        /^(?:env|config)$/i.test(nameOf(target.object)) ||
        isConfigured(target.object) ||
        isConfigured({ type: 'Identifier', name: nameOf(target) })
      );
    }
    return false;
  });
  const isEmail = remember((node: Node): boolean => {
    const target = unwrap(node);
    if (words(nameOf(target)).includes('email')) return true;
    return (
      target?.type === 'CallExpression' &&
      (target.arguments.some(isEmail) ||
        (unwrap(target.callee)?.type === 'MemberExpression' &&
          isEmail(unwrap(target.callee).object)))
    );
  });

  /** Context while walking: the statement, and whether a test decides access. */
  interface Context {
    scope: Scope;
    at: Node;
    guard: boolean;
    /** Text naming what the surrounding code is for. */
    label: string;
    /** Inside the callback of `find()` or `filter()`: picks rows. */
    selects?: boolean;
  }

  const declare = (node: Node, context: Context) => {
    const init = unwrap(node.init);
    if (!init) return;
    if (node.id.type === 'ArrayPattern') {
      const [first] = node.id.elements;
      if (first?.type === 'Identifier' && isOwnerList(init)) {
        context.scope.owners.set(first.name, node);
      }
      return;
    }
    if (node.id.type !== 'Identifier') return;
    const { name } = node.id;
    origins.set(name, slice(init));
    if (isOwnerCountTest(init) || isFirstOwner(init)) {
      context.scope.owners.set(name, node);
    }
    const environment = productionTest(init, production);
    if (environment) production.set(name, environment);
    if (/\benv\b/i.test(slice(init, 200))) configured.add(name);
    if (isRoleTable(name, init)) report('role-permission-table', node, node);
  };

  /** NODE_ENV tests: `test` runs `allowed` when it holds. */
  const checkProduction = (test: Node, context: Context, body?: Node) => {
    const parts = flatten(test);
    const kinds = parts.map((part) => productionTest(part, production));
    if (!kinds.some(Boolean)) return;
    // Read the condition once: every production test in it shares the answer.
    const text = parts
      .slice(0, 20)
      .map((part) => slice(part, 80))
      .join(' ');
    const named = ACCESS_NAME.test(`${context.label} ${text}`);
    const switchedOn = parts.some(isSwitchedOn);
    const acts = !body || decides(body);
    const calls =
      !named && body ? ACCESS_NAME.test(callNames(slice(body, 300))) : false;
    parts.forEach((part, index) => {
      if (kinds[index] === 'is') {
        // `if (production) return 404` before the work: open otherwise.
        if (parts.length > 1 || !body || !acts) return;
        if (ACCESS_NAME.test(context.label)) {
          report('open-unless-production', part, context.at);
        }
      } else if (kinds[index] === 'not' && !switchedOn) {
        if (named ? acts : calls) {
          report('open-unless-production', part, context.at);
        }
      }
    });
  };

  const visitChildren = (node: Node, context: Context) => {
    for (const key of Object.keys(node)) {
      const child = node[key];
      if (Array.isArray(child)) {
        for (const item of child) if (item?.type) visit(item, context);
      } else if (child?.type) visit(child, context);
    }
  };

  const visit = (node: Node, outer: Context): void => {
    if (node.type.startsWith('TS') && !WRAPPERS.has(node.type)) {
      if (node.type === 'TSModuleDeclaration') visitChildren(node, outer);
      return;
    }
    let context = outer;
    if (/Statement$|Declaration$/.test(node.type)) {
      context = { ...context, at: node, guard: false };
    }
    switch (node.type) {
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression': {
        const name = node.id?.name ?? '';
        const inner: Context = {
          scope: { name, owners: new Map(), parent: context.scope },
          at: context.at,
          guard: false,
          label: addLabel(context.label, name),
        };
        for (const param of node.params) visit(param, inner);
        if (!node.body) return;
        const expression = node.body.type !== 'BlockStatement';
        if (expression) checkProduction(node.body, inner);
        visit(node.body, {
          ...inner,
          guard: expression && !context.selects && isTest(node.body),
          selects: false,
        });
        return;
      }
      case 'MethodDefinition':
      case 'PropertyDefinition':
      case 'Property': {
        const label = node.computed ? '' : (node.key.name ?? node.key.value);
        context = { ...context, guard: false, label: String(label ?? '') };
        if (node.value) {
          if (node.type === 'Property') checkProduction(node.value, context);
          if (node.type !== 'MethodDefinition') {
            if (isRoleTable(context.label, node.value)) {
              report('role-permission-table', node, node);
            }
          }
        }
        break;
      }
      case 'ForOfStatement':
        gather(node);
        break;
      case 'VariableDeclarator': {
        declare(node, context);
        const name = node.id.type === 'Identifier' ? node.id.name : '';
        context = { ...context, label: addLabel(context.label, name) };
        if (node.init) checkProduction(node.init, context);
        break;
      }
      case 'IfStatement': {
        const decisive = decides(node.consequent) || decides(node.alternate);
        const protects =
          LAST_OWNER.test(slice(node.consequent)) ||
          LAST_OWNER.test(words(context.label).join(' '));
        checkProduction(node.test, context, node.consequent);
        visit(node.test, { ...context, guard: decisive && !protects });
        // `if (path === '/dev-login') { ... }`: the test names the branch.
        const named = flatten(node.test)
          .filter((part) => part.type === 'BinaryExpression')
          .map((part) => stringOf(part.right) ?? stringOf(part.left) ?? '')
          .join(' ');
        visit(node.consequent, {
          ...context,
          label: addLabel(context.label, named),
        });
        if (node.alternate) visit(node.alternate, context);
        return;
      }
      case 'ConditionalExpression':
        visit(node.test, {
          ...context,
          guard: isNobody(node.consequent) || isNobody(node.alternate),
        });
        visit(node.consequent, { ...context, guard: false });
        visit(node.alternate, { ...context, guard: false });
        return;
      case 'ReturnStatement':
        if (node.argument) {
          checkProduction(node.argument, context);
          visit(node.argument, { ...context, guard: isTest(node.argument) });
        }
        return;
      case 'CallExpression': {
        // `app.post('/dev-login', handler)`: the route names the handler.
        const route = node.arguments.map(stringOf).filter(Boolean).join(' ');
        checkCall(node, context);
        context = { ...context, selects: SELECTS.test(nameOf(node.callee)) };
        if (route.length < 200 && route.includes('/')) {
          context = { ...context, label: addLabel(context.label, route) };
        }
        break;
      }
      case 'BinaryExpression':
        checkComparison(node, context);
        break;
      case 'Identifier':
        if (context.guard) {
          for (
            let scope: Scope | undefined = context.scope;
            scope;
            scope = scope.parent
          ) {
            const binding = scope.owners.get(node.name);
            if (!binding) continue;
            report('owner-count', binding, binding);
            break;
          }
        }
        return;
      case 'MemberExpression':
        if (context.guard && isFirstOwner(node)) {
          report('owner-count', node, context.at);
        }
        visit(node.object, context);
        if (node.computed) visit(node.property, context);
        return;
    }
    visitChildren(node, context);
  };

  const checkComparison = (node: Node, context: Context) => {
    if (context.guard && isOwnerCountTest(node)) {
      report('owner-count', node, context.at);
    }
    if (!/^[!=]==?$/.test(node.operator)) return;
    for (const [one, two] of [
      [node.left, node.right],
      [node.right, node.left],
    ]) {
      if (isEmail(one) && isConfigured(two) && !isEmailOnly(two)) {
        report('email-list', node, context.at);
        return;
      }
      if (
        context.guard &&
        ROLE_NAMES.has(stringOf(two)?.toLowerCase() ?? '') &&
        isRoleValue(one)
      ) {
        report('role-name', node, context.at);
        return;
      }
    }
  };

  /** `ADMINS.includes(email)`, `ADMINS.some((e) => e === email)`, roles. */
  const checkCall = (node: Node, context: Context) => {
    const callee = unwrap(node.callee);
    if (callee?.type !== 'MemberExpression' || callee.computed) return;
    const [argument] = node.arguments;
    if (!argument) return;
    const method = callee.property.name;
    if (method === 'includes' || method === 'has') {
      if (isEmail(argument) && isConfigured(callee.object)) {
        report('email-list', node, context.at);
      } else if (
        context.guard &&
        ROLE_NAMES.has(stringOf(argument)?.toLowerCase() ?? '') &&
        /^roles?$/i.test(words(nameOf(callee.object)).at(-1) ?? '')
      ) {
        report('role-name', node, context.at);
      } else if (
        context.guard &&
        isRoleValue(argument) &&
        unwrap(callee.object)?.elements?.some((element: Node) =>
          ROLE_NAMES.has(stringOf(element)?.toLowerCase() ?? ''),
        )
      ) {
        report('role-name', node, context.at);
      }
    } else if (method === 'some' && isConfigured(callee.object)) {
      const body = unwrap(argument).body;
      if (
        body?.type === 'BinaryExpression' &&
        (isEmail(body.left) || isEmail(body.right))
      ) {
        report('email-list', node, context.at);
      }
    }
  };

  const isEmailOnly = (node: Node): boolean => {
    const parts = words(nameOf(node));
    return parts.length === 1 && !configured.has(nameOf(node));
  };

  visit(parsed.program, {
    scope: { name: '', owners: new Map() },
    at: parsed.program,
    guard: false,
    label: '',
  });
  return findings.sort((a, b) => a.line - b.line);
}

/** An expression that is itself a yes or no answer. */
function isTest(node: Node): boolean {
  const target = unwrap(node);
  if (target?.type === 'LogicalExpression') {
    return isTest(target.left) || isTest(target.right);
  }
  return (
    (target?.type === 'BinaryExpression' && COMPARE.has(target.operator)) ||
    (target?.type === 'UnaryExpression' && target.operator === '!') ||
    (target?.type === 'CallExpression' &&
      /^(?:includes|has|some)$/.test(nameOf(target)))
  );
}

/** The operands of a chain of `&&` and `||`. */
function flatten(node: Node, out: Node[] = []): Node[] {
  const target = unwrap(node);
  if (target?.type === 'LogicalExpression') {
    flatten(target.left, out);
    flatten(target.right, out);
  } else if (target) out.push(target);
  return out;
}

/** `X === 'true'`, `X === '1'`: off unless somebody turns it on. */
function isSwitchedOn(node: Node): boolean {
  const target = unwrap(node);
  if (target?.type !== 'BinaryExpression' || !/^===?$/.test(target.operator)) {
    return false;
  }
  const value = stringOf(target.right) ?? stringOf(target.left);
  return value !== undefined && /^(?:true|1|on|yes|enabled)$/i.test(value);
}

/** Answer once per node: call chains would otherwise be walked repeatedly. */
function remember(ask: (node: Node) => boolean): (node: Node) => boolean {
  const answers = new WeakMap<object, boolean>();
  return (node) => {
    if (!node) return false;
    const known = answers.get(node);
    if (known !== undefined) return known;
    const answer = ask(node);
    answers.set(node, answer);
    return answer;
  };
}

/** Labels carry into nested code, so they stay short. */
const addLabel = (label: string, more: string): string =>
  more ? `${label} ${more}`.slice(-300) : label;

/** The names called in a snippet, without its strings or log calls. */
function callNames(text: string): string {
  return (text.match(/[A-Za-z_$][\w$]*(?=\()/g) ?? []).join(' ');
}

function isRoleValue(node: Node): boolean {
  const target = unwrap(node);
  // A row describing itself (`this.role`) is not a check on a caller.
  if (unwrap(target?.object)?.type === 'ThisExpression') return false;
  const last = words(nameOf(target)).at(-1);
  if (last === 'role') return true;
  if (
    target?.type === 'MemberExpression' &&
    /^(?:slug|name)$/.test(nameOf(target))
  ) {
    return words(nameOf(target.object)).at(-1) === 'role';
  }
  return /role(?:slug|name)$/i.test(nameOf(target));
}

/** `{ owner: ['a.b'], member: ['a.c'] }` */
function isRoleTable(name: string, node: Node): boolean {
  let table = unwrap(node);
  if (table?.type === 'CallExpression' && nameOf(table) === 'freeze') {
    table = unwrap(table.arguments[0]);
  }
  if (table?.type !== 'ObjectExpression') return false;
  const named = words(name).some((word) => PERMISSION_WORDS.has(word));
  let roles = 0;
  let grants = 0;
  for (const property of table.properties) {
    if (property.type !== 'Property') continue;
    const key = property.computed
      ? nameOf(property.key)
      : String(property.key.name ?? property.key.value ?? '');
    if (!TABLE_ROLES.has(key.toLowerCase())) continue;
    roles += 1;
    let list = unwrap(property.value);
    if (list?.type === 'NewExpression') list = unwrap(list.arguments[0]);
    if (list?.type !== 'ArrayExpression') continue;
    const slugs = list.elements.map(stringOf);
    if (
      named ||
      slugs.some((slug: string | undefined) => PERMISSION_SLUG.test(slug ?? ''))
    ) {
      grants += 1;
    }
  }
  return roles >= 2 && grants >= 1;
}

/**
 * Lines excused by `// smrt-permission-ok: <reason>`: the comment's own line
 * and the line after the comment block it is in. No reason, no exception.
 */
function readExceptions(
  comments: Comment[],
  source: string,
  lineOf: (offset: number) => number,
  emit: (rule: PermissionShortcutRule, start: number, end: number) => void,
): Set<number> {
  const lines = new Set<number>();
  comments.forEach((comment, index) => {
    const match = EXCEPTION.exec(comment.value);
    if (!match) return;
    let last = comment;
    let reason = match[1];
    for (const next of comments.slice(index + 1, index + 12)) {
      if (
        next.type !== 'Line' ||
        lineOf(next.start) !== lineOf(last.end) + 1 ||
        source.slice(last.end, next.start).trim()
      ) {
        break;
      }
      reason += ` ${next.value}`;
      last = next;
    }
    if (reason.replace(/[^\p{L}]/gu, '').length < 10) {
      emit('exception-without-reason', comment.start, comment.end);
      return;
    }
    lines.add(lineOf(comment.start));
    lines.add(lineOf(last.end) + 1);
  });
  return lines;
}

const SKIP_DIRS =
  /^(?:node_modules|dist|build|coverage|__tests__|__mocks__|__fixtures__|fixtures|test|tests|e2e|\..*)$/;
const SOURCE = /\.(?:ts|mts|js|mjs)$/;
const NOT_SERVER =
  /\.d\.m?ts$|\.(?:test|spec|stories|client)\.m?[jt]s$|\.svelte\.[jt]s$/;
const GENERATED = /DO NOT EDIT|Auto-generated|@generated/i;

/** Server source files of a project: these directories and root entry files. */
export function listServerSources(
  root: string,
  directories: readonly string[] = ['src', 'server'],
): string[] {
  const files: string[] = [];
  const walk = (directory: string, recurse: boolean) => {
    let entries: import('node:fs').Dirent[];
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (recurse && !SKIP_DIRS.test(entry.name)) walk(path, true);
      } else if (
        entry.isFile() &&
        SOURCE.test(entry.name) &&
        !NOT_SERVER.test(entry.name) &&
        (recurse || /^(?:server|hooks|index|main)\./.test(entry.name))
      ) {
        files.push(path);
      }
    }
  };
  walk(root, false);
  for (const directory of directories) walk(join(root, directory), true);
  return files.sort();
}

/** Scan a project's server sources. File names in findings are POSIX, relative. */
export function scanProjectPermissionShortcuts(
  root: string,
  options: { relativeTo?: string; directories?: readonly string[] } = {},
): PermissionShortcutFinding[] {
  const base = options.relativeTo ?? root;
  return listServerSources(root, options.directories).flatMap((path) => {
    const source = readFileSync(path, 'utf8');
    if (GENERATED.test(source.slice(0, 600))) return [];
    const file = relative(base, path).split(sep).join('/');
    try {
      return scanPermissionShortcuts(source, file);
    } catch (error) {
      // Never report a half-read project as clean, or a baseline would shrink.
      throw new Error(
        `${file} could not be scanned: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  });
}

/** Findings as a baseline. */
export function countPermissionShortcuts(
  findings: readonly PermissionShortcutFinding[],
): PermissionShortcutBaseline {
  const counts: PermissionShortcutBaseline = {};
  for (const { key } of findings) counts[key] = (counts[key] ?? 0) + 1;
  return counts;
}

/** The project's baseline, or `null` when it has none. Throws when malformed. */
export function readPermissionShortcutBaseline(
  root: string,
): PermissionShortcutBaseline | null {
  let text: string;
  try {
    text = readFileSync(join(root, PERMISSION_SHORTCUT_BASELINE), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  return parsePermissionShortcutBaseline(text);
}

export function parsePermissionShortcutBaseline(
  text: string,
): PermissionShortcutBaseline {
  const findings = JSON.parse(text)?.findings;
  if (
    !findings ||
    typeof findings !== 'object' ||
    Array.isArray(findings) ||
    !Object.values(findings).every((n) => Number.isInteger(n) && Number(n) > 0)
  ) {
    throw new Error(
      `${PERMISSION_SHORTCUT_BASELINE} must hold { "findings": { key: count } }.`,
    );
  }
  return findings;
}

export function formatPermissionShortcutBaseline(
  baseline: PermissionShortcutBaseline,
): string {
  const findings = Object.fromEntries(
    Object.entries(baseline).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  const comment =
    'Permission shortcuts this code already had. May only shrink: fix one, then refresh this file.';
  return `${JSON.stringify({ comment, findings }, null, 2)}\n`;
}

/**
 * Split findings against a baseline: `fresh` are not covered by it, `stale`
 * entries have more allowance than the source needs. `shrunk` is the baseline
 * without that slack; it never holds more than `baseline` did.
 */
export function comparePermissionShortcuts(
  findings: readonly PermissionShortcutFinding[],
  baseline: PermissionShortcutBaseline,
): {
  fresh: PermissionShortcutFinding[];
  stale: string[];
  shrunk: PermissionShortcutBaseline;
} {
  const seen: PermissionShortcutBaseline = {};
  const fresh = findings.filter(({ key }) => {
    seen[key] = (seen[key] ?? 0) + 1;
    return seen[key] > (Object.hasOwn(baseline, key) ? baseline[key] : 0);
  });
  const stale: string[] = [];
  const shrunk: PermissionShortcutBaseline = {};
  for (const [key, allowed] of Object.entries(baseline)) {
    const used = Math.min(allowed, seen[key] ?? 0);
    if (used < allowed) stale.push(key);
    if (used > 0) shrunk[key] = used;
  }
  return { fresh, stale, shrunk };
}

/**
 * What a build or doctor shows for one project: findings its baseline does not
 * cover, and how many it does.
 */
export function checkProjectPermissionShortcuts(root: string): {
  fresh: PermissionShortcutFinding[];
  known: number;
  stale: string[];
} {
  const findings = scanProjectPermissionShortcuts(root);
  const baseline = readPermissionShortcutBaseline(root) ?? {};
  const { fresh, stale } = comparePermissionShortcuts(findings, baseline);
  return { fresh, known: findings.length - fresh.length, stale };
}

/** One line for a terminal. */
export function formatPermissionShortcut(
  finding: PermissionShortcutFinding,
): string {
  return `${finding.file}:${finding.line} [${finding.rule}] ${finding.message}`;
}
