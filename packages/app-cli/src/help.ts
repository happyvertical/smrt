/**
 * `<name> <resource> --help` and `<name> <resource> <command> --help`: print
 * what a command takes, from the discovery payload's JSON Schema, so a caller
 * does not have to learn field names from error messages.
 *
 * @packageDocumentation
 */

import type { CliResource, CommandDefinition } from './discovery.js';

type Schema = Record<string, unknown>;

const MAX_DEPTH = 4;

/** True for the arguments that ask for help instead of running the command. */
export function isHelpFlag(arg: string | undefined): boolean {
  return arg === '--help' || arg === '-h' || arg === 'help';
}

/** The commands of one resource, one per line with its description. */
export function renderResourceHelp(
  name: string,
  resource: CliResource,
): string {
  const lines = [
    `Usage: ${name} ${resource.slug} <command> [id] [--flags...] [json-payload]`,
    '',
  ];
  lines.push('Commands:');
  const width = Math.max(
    0,
    ...resource.commands.map((c) => c.commandName.length),
  );
  for (const command of resource.commands) {
    const idHint = command.scope === 'item' ? ' <id>' : '';
    const description = firstLine(command.description);
    lines.push(
      `  ${`${command.commandName}${idHint}`.padEnd(width + 5)}${description ? ` ${description}` : ''}`.trimEnd(),
    );
  }
  lines.push(
    '',
    `Run \`${name} ${resource.slug} <command> --help\` for a command's fields.`,
  );
  return `${lines.join('\n')}\n`;
}

/** One command: usage, description, and every field of its schema. */
export function renderCommandHelp(
  name: string,
  resource: CliResource,
  command: CommandDefinition,
): string {
  const idHint = command.scope === 'item' ? ' <id>' : '';
  const lines = [
    `Usage: ${name} ${resource.slug} ${command.commandName}${idHint} [--flags...] [json-payload]`,
  ];
  if (command.description) lines.push('', command.description);
  const schema = command.parameters as Schema | undefined;
  const properties = propertiesOf(schema);
  lines.push('');
  if (!schema || Object.keys(properties).length === 0) {
    lines.push(
      'No field schema is published for this command; pass a JSON payload.',
    );
  } else {
    lines.push(
      command.httpMethod === 'GET'
        ? 'Fields (flags, or a JSON payload sent as the query):'
        : 'Fields (flags, or one JSON payload):',
    );
    describeProperties(properties, requiredOf(schema), 1, lines);
    if (schema.additionalProperties === false)
      lines.push('', 'Any other field is refused.');
  }
  return `${lines.join('\n')}\n`;
}

function propertiesOf(schema: Schema | undefined): Record<string, Schema> {
  const properties = schema?.properties;
  return properties &&
    typeof properties === 'object' &&
    !Array.isArray(properties)
    ? (properties as Record<string, Schema>)
    : {};
}

function requiredOf(schema: Schema | undefined): Set<string> {
  return new Set(
    Array.isArray(schema?.required) ? (schema?.required as string[]) : [],
  );
}

function firstLine(text: string | undefined): string {
  return (text ?? '').split('\n')[0]?.trim() ?? '';
}

function typeOf(schema: Schema): string {
  const type = schema.type;
  const base = Array.isArray(type)
    ? type.join(' | ')
    : typeof type === 'string'
      ? type
      : 'any';
  if (base === 'array') {
    const items = schema.items as Schema | undefined;
    return items ? `array of ${typeOf(items)}` : 'array';
  }
  return base;
}

function describeProperties(
  properties: Record<string, Schema>,
  required: Set<string>,
  depth: number,
  lines: string[],
): void {
  const indent = '  '.repeat(depth);
  for (const [name, schema] of Object.entries(properties)) {
    const notes = [
      typeOf(schema),
      required.has(name) ? 'required' : 'optional',
    ];
    if (Array.isArray(schema.enum))
      notes.push(
        `one of: ${(schema.enum as unknown[]).map(String).join(', ')}`,
      );
    if (schema.default !== undefined)
      notes.push(`default: ${JSON.stringify(schema.default)}`);
    lines.push(`${indent}${name}  (${notes.join('; ')})`);
    if (typeof schema.description === 'string' && schema.description.trim())
      lines.push(
        `${indent}  ${schema.description.trim().replace(/\n/g, `\n${indent}  `)}`,
      );
    if (depth >= MAX_DEPTH) continue;
    const nested =
      typeOf(schema).startsWith('array') &&
      schema.items &&
      typeof schema.items === 'object'
        ? (schema.items as Schema)
        : schema;
    const nestedProps = propertiesOf(nested);
    if (Object.keys(nestedProps).length > 0)
      describeProperties(nestedProps, requiredOf(nested), depth + 1, lines);
  }
}
