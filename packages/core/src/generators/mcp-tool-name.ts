import { createHash } from 'node:crypto';

/** Internal execution identity; never inferred from a protocol alias. */
export interface McpToolTarget {
  objectName: string;
  action: string;
  /** Original generated name before protocol canonicalization. */
  originalName?: string;
  /**
   * Registry key (qualified identity) of the generating class (#3490).
   * `objectName` is the wire/display name; every registry lookup — in-process
   * and in generated runtimes — goes through this key when present.
   */
  registryKey?: string;
}

/** Names of the custom tools whose declared effect is `read`. */
export function readOnlyToolNames(
  tools: readonly {
    name: string;
    annotations?: { readOnlyHint?: boolean } | undefined;
  }[],
): string[] {
  return tools
    .filter((tool) => tool.annotations?.readOnlyHint === true)
    .map((tool) => tool.name);
}

/** The declared method name of each custom tool, by tool name. */
export function customToolMethods(
  customActions: Readonly<Record<string, { methodName?: string }>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(customActions).flatMap(([tool, { methodName }]) =>
      methodName ? [[tool, methodName]] : [],
    ),
  );
}

/**
 * Preserve valid aliases and deterministically name previously invalid ones.
 * Reserve all valid names before assigning hashes so registry order cannot
 * cause an invalid alias to steal a valid published name. Collisions fail closed.
 * snakeCase selects the stricter workflow grammar without changing protocol defaults.
 */
export function canonicalMcpToolNames(
  entries: readonly { name: string; target: McpToolTarget }[],
  snakeCase = false,
): string[] {
  const valid = snakeCase ? /^[a-z][a-z0-9_]{0,63}$/ : /^[A-Za-z0-9_.-]{1,64}$/;
  const occupied = new Set<string>();
  const rawNames = new Set<string>();
  for (const { name } of entries) {
    if (rawNames.has(name)) throw new Error(`Duplicate MCP tool name: ${name}`);
    rawNames.add(name);
    if (valid.test(name)) occupied.add(name);
  }
  return entries.map(({ name, target }) => {
    if (valid.test(name)) return name;
    const identity = JSON.stringify([target.objectName, target.action, name]);
    let prefix = snakeCase
      ? name.toLowerCase().replace(/[^a-z0-9_]/g, '_')
      : name.replace(/[^A-Za-z0-9_.-]/g, '_');
    if (snakeCase && !/^[a-z]/.test(prefix)) prefix = `m_${prefix}`;
    prefix = prefix.slice(0, 31);
    const digest = createHash('sha256')
      .update(identity)
      .digest('hex')
      .slice(0, 32);
    const canonical = `${prefix}_${digest}`;
    if (occupied.has(canonical)) {
      throw new Error(`MCP tool name collision: ${canonical}`);
    }
    occupied.add(canonical);
    return canonical;
  });
}
