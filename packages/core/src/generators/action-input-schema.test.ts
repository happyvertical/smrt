/**
 * `@method({ inputSchema })` declares the schema of an action's options bag.
 *
 * A bag typed `Record<string, unknown>` (or a named interface) scans to an
 * opaque `object`, so MCP `tools/list` advertised `{ options: object }` and the
 * generated CLI had nothing to print: callers learned field names from error
 * messages. A declared schema is advertised instead. These tests cover the pure
 * resolver and the real scanner -> registry -> MCPGenerator path.
 */
import { describe, expect, it } from 'vitest';
import { method } from '../decorators/index.js';
import { SmrtObject } from '../object.js';
import { smrt } from '../registry.js';
import {
  buildCustomActionInputSchema,
  readMethodDecoratorConfig,
  resolveCustomActionMetadata,
  resolveEffectiveActionMetadata,
} from './custom-action.js';
import { MCPGenerator } from './mcp.js';

const SCHEMA = {
  type: 'object',
  description: 'Create one roadmap item.',
  properties: {
    title: { type: 'string', description: 'Item title.' },
    status: { type: 'string', enum: ['not_started', 'done'] },
    tags: { type: 'array', items: { type: 'string' } },
  },
  required: ['title'],
  additionalProperties: false,
};

describe('declared action input schema (pure)', () => {
  const method = (decoratorConfig: Record<string, unknown>) => ({
    isStatic: true,
    parameters: [
      { name: 'options', type: 'Record<string, unknown>', optional: false },
    ],
    decoratorConfig,
  });

  it('is read from @method and reaches the effective and resolved metadata', () => {
    const declared = method({ inputSchema: SCHEMA });
    expect(readMethodDecoratorConfig(declared)?.inputSchema).toEqual(SCHEMA);
    expect(
      resolveEffectiveActionMetadata({ actionName: 'create', method: declared })
        .inputSchema,
    ).toEqual(SCHEMA);
    expect(
      resolveCustomActionMetadata({ actionName: 'create', method: declared })
        .inputSchema,
    ).toEqual(SCHEMA);
  });

  it('refuses an unsafe declared schema like an inferred one', () => {
    const deep = (levels: number): Record<string, unknown> => {
      let node: Record<string, unknown> = { type: 'string' };
      for (let i = 0; i < levels; i += 1) {
        node = { type: 'object', properties: { next: node } };
      }
      return node;
    };
    const wide = {
      type: 'object',
      properties: Object.fromEntries(
        Array.from({ length: 2100 }, (_, i) => [`f${i}`, { type: 'string' }]),
      ),
    };
    const external = {
      type: 'object',
      properties: { a: { $ref: 'https://example.com/schema.json' } },
    };
    const cyclic: Record<string, unknown> = { type: 'object', properties: {} };
    (cyclic.properties as Record<string, unknown>).self = cyclic;
    for (const inputSchema of [deep(40), wide, external, cyclic]) {
      expect(() => readMethodDecoratorConfig(method({ inputSchema }))).toThrow(
        /Invalid @method\(\{ inputSchema \}\)/,
      );
    }
    expect(() =>
      resolveEffectiveActionMetadata({
        actionName: 'create',
        method: method({ inputSchema: wide }),
      }),
    ).toThrow(/exceeds 2048 nodes/);
  });

  it('ignores a declaration that is not an object schema', () => {
    for (const inputSchema of ['x', 3, null, [], { type: 'string' }, {}]) {
      expect(
        readMethodDecoratorConfig(method({ inputSchema }))?.inputSchema,
      ).toBeUndefined();
    }
  });

  it('advertises the declared schema under options and keeps it required', () => {
    const schema = buildCustomActionInputSchema(
      resolveCustomActionMetadata({
        actionName: 'create',
        method: method({ inputSchema: SCHEMA }),
      }),
    );
    expect(schema.required).toEqual(['options']);
    expect(schema.properties).toEqual({ options: SCHEMA });
  });

  it('adds a default description when the schema has none, without mutating it', () => {
    const { description: _drop, ...bare } = SCHEMA;
    const schema = buildCustomActionInputSchema(
      resolveCustomActionMetadata({
        actionName: 'create',
        method: method({ inputSchema: bare }),
      }),
    );
    expect(
      (schema.properties as Record<string, { description: string }>).options
        .description,
    ).toBe('Options for the custom action');
    expect(bare).not.toHaveProperty('description');
  });

  it('applies to the legacy untyped options bag too', () => {
    const schema = buildCustomActionInputSchema(
      resolveCustomActionMetadata({
        actionName: 'create',
        method: {
          isStatic: true,
          decoratorConfig: { inputSchema: SCHEMA },
        },
      }),
    );
    expect(schema.properties).toEqual({ options: SCHEMA });
  });

  it('leaves positional parameters and undeclared actions unchanged', () => {
    const positional = resolveCustomActionMetadata({
      actionName: 'annotate',
      method: {
        isStatic: true,
        parameters: [
          { name: 'label', type: 'string', optional: false },
          { name: 'count', type: 'number', optional: true },
        ],
        decoratorConfig: { inputSchema: SCHEMA },
      },
    });
    expect(buildCustomActionInputSchema(positional)).toEqual({
      type: 'object',
      properties: { label: { type: 'string' }, count: { type: 'number' } },
      required: ['label'],
    });
    const undeclared = buildCustomActionInputSchema(
      resolveCustomActionMetadata({
        actionName: 'create',
        method: method({}),
      }),
    );
    expect(undeclared.properties).toMatchObject({
      options: { type: 'object', description: 'Options for the custom action' },
    });
  });
});

type LoaderOptions = Record<string, unknown>;

@smrt({ mcp: { include: ['loadItems', 'plain'] } })
class SchemaPortfolio extends SmrtObject {
  /** Load items. */
  @method({
    effect: 'write',
    description: 'Load items into the portfolio.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Item title.' },
        status: { type: 'string', enum: ['not_started', 'done'] },
      },
      required: ['title'],
    },
  })
  static async loadItems(options: LoaderOptions): Promise<unknown> {
    return { options };
  }

  static async plain(options: LoaderOptions): Promise<unknown> {
    return { options };
  }

  @method({
    description: 'NOT-INCLUDED-DESCRIPTION',
    inputSchema: {
      type: 'object',
      properties: { notIncludedField: { type: 'string' } },
    },
  })
  static async notIncluded(options: LoaderOptions): Promise<unknown> {
    return { options };
  }
}

describe('declared action input schema (scanner to MCP)', () => {
  it('advertises the declared schema and description in tools/list', async () => {
    const tools = await new MCPGenerator(
      {},
      { user: { id: 'test-user' } },
    ).generateTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool as any]));
    const declared = byName.get('schemaportfolio_loaditems');
    expect(declared?.description).toBe('Load items into the portfolio.');
    expect(declared?.inputSchema.required).toEqual(['options']);
    expect(declared?.inputSchema.properties.options).toMatchObject({
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string', description: 'Item title.' },
        status: { type: 'string', enum: ['not_started', 'done'] },
      },
    });
    const plain = byName.get('schemaportfolio_plain');
    expect(plain?.description).toBe('Execute plain action on SchemaPortfolio');
    expect(plain?.inputSchema.properties.options.properties).toBeUndefined();
  });

  it('publishes nothing of an action the include list leaves out', async () => {
    const tools = await new MCPGenerator(
      {},
      { user: { id: 'test-user' } },
    ).generateTools();
    const names = tools.map((tool) => tool.name);
    expect(names).not.toContain('schemaportfolio_notincluded');
    const everything = JSON.stringify(tools);
    for (const secret of ['NOT-INCLUDED-DESCRIPTION', 'notIncludedField']) {
      expect(everything).not.toContain(secret);
    }
  });
});
