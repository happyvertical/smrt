/**
 * Command-line projection of the operation list. It only turns arguments into a
 * tool call; the host's CLI sends it with its own credential (normally to the
 * MCP endpoint), where permissions and input are checked. Browser-safe.
 */
import {
  coerceProjectQuestionValue,
  PROJECT_QUESTION_OPERATIONS,
  type ProjectQuestionOperation,
} from './operations.js';

const flagName = (property: string) =>
  property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** One usage line per command. */
export function projectQuestionCliUsage(): string[] {
  return PROJECT_QUESTION_OPERATIONS.map(({ cli, inputSchema }) =>
    [
      ...cli.command,
      ...Object.keys(inputSchema.properties ?? {}).map((property) => {
        const flag = `--${flagName(property)} <value>`;
        return inputSchema.required?.includes(property) ? flag : `[${flag}]`;
      }),
    ].join(' '),
  );
}

/**
 * Parse the words after `project-questions`, e.g.
 * `['answer', '--question-id', id, '--expected-revision', '1']`. Objects and
 * lists are JSON; `base` holds input the host read from a file or stdin.
 * Throws `TypeError` on a usage mistake.
 */
export function parseProjectQuestionCommand(
  argv: readonly string[],
  base: Record<string, unknown> = {},
): { operation: ProjectQuestionOperation; input: Record<string, unknown> } {
  const [verb, ...rest] = argv;
  const operation = PROJECT_QUESTION_OPERATIONS.find(
    (entry) => entry.cli.command[1] === verb,
  );
  if (!operation) throw new TypeError('Unknown project-questions command.');
  const properties = operation.inputSchema.properties ?? {};
  const input: Record<string, unknown> = { ...base };
  const seen = new Set<string>();
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index];
    const equals = arg.indexOf('=');
    const flag = equals < 0 ? arg : arg.slice(0, equals);
    const property = Object.keys(properties).find(
      (name) => `--${flagName(name)}` === flag,
    );
    if (!property) throw new TypeError('Unknown or unsupported option.');
    if (seen.has(property)) throw new TypeError(`${flag} was given twice.`);
    seen.add(property);
    let value = equals < 0 ? undefined : arg.slice(equals + 1);
    const next = rest[index + 1];
    if (value === undefined && next !== undefined && !next.startsWith('--')) {
      value = next;
      index++;
    }
    if (value === undefined) {
      if (properties[property].type !== 'boolean')
        throw new TypeError(`${flag} requires a value.`);
      value = 'true';
    }
    input[property] = coerceProjectQuestionValue(properties[property], value);
  }
  return { operation, input };
}

/** Parse and send one command through the host's tool caller. */
export async function runProjectQuestionCommand(
  argv: readonly string[],
  call: (tool: string, input: Record<string, unknown>) => Promise<unknown>,
  base?: Record<string, unknown>,
): Promise<unknown> {
  const { operation, input } = parseProjectQuestionCommand(argv, base);
  return call(operation.tool, input);
}
