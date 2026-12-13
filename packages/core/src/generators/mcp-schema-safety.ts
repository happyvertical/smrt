/**
 * Resource envelope for the JSON Schemas MCP and WebMCP publish. Kept free of
 * imports so both generated and author-declared schemas can share one check.
 */

/**
 * Bounds for generated schemas. Field metadata is authored input, so it must
 * not turn a tools/list response into an unbounded composition or validation
 * workload. These limits are deliberately far above normal SMRT objects while
 * still keeping schemas comfortably inside MCP transport budgets.
 */
export const MCP_SCHEMA_LIMITS = {
  maxDepth: 16,
  maxNodes: 2_048,
  maxSerializedBytes: 65_536,
} as const;

/**
 * Validate the resource envelope of an emitted schema without resolving refs.
 * This is intentionally structural rather than a general JSON-Schema
 * evaluator: the server already owns every schema it emits, and this guard
 * exists to keep authored metadata from introducing hostile shape growth.
 */
export function assertMcpJsonSchemaSafety(
  schema: Record<string, unknown>,
): void {
  let nodes = 0;
  const ancestors = new WeakSet<object>();

  const visit = (value: unknown, depth: number, key?: string): void => {
    nodes += 1;
    if (nodes > MCP_SCHEMA_LIMITS.maxNodes) {
      throw new Error(
        `MCP JSON Schema exceeds ${MCP_SCHEMA_LIMITS.maxNodes} nodes`,
      );
    }
    if (depth > MCP_SCHEMA_LIMITS.maxDepth) {
      throw new Error(
        `MCP JSON Schema exceeds ${MCP_SCHEMA_LIMITS.maxDepth} levels of depth`,
      );
    }
    if (key === '$ref') {
      if (
        typeof value !== 'string' ||
        !value.startsWith('#/$defs/') ||
        value.includes('://')
      ) {
        throw new Error(
          'MCP JSON Schema may only use local #/$defs/ references',
        );
      }
      return;
    }
    if (value === null || typeof value !== 'object') return;
    if (ancestors.has(value)) {
      throw new Error('MCP JSON Schema must not contain cyclic values');
    }

    ancestors.add(value);
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, depth + 1);
    } else {
      for (const [childKey, child] of Object.entries(value)) {
        visit(child, depth + 1, childKey);
      }
    }
    ancestors.delete(value);
  };

  visit(schema, 0);

  let serialized: string;
  try {
    serialized = JSON.stringify(schema);
  } catch {
    throw new Error('MCP JSON Schema must be JSON-serializable');
  }
  if (
    new TextEncoder().encode(serialized).byteLength >
    MCP_SCHEMA_LIMITS.maxSerializedBytes
  ) {
    throw new Error(
      `MCP JSON Schema exceeds ${MCP_SCHEMA_LIMITS.maxSerializedBytes} serialized bytes`,
    );
  }
}
