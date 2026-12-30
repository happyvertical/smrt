/**
 * The `delete` command of app subclasses of the mail models (#6675). A model
 * that must write something with every delete uses `beforeRowDelete()`, not an
 * override of `delete()`: the CLI lists an overridden `delete` as a command
 * even where `include` names only `list` and `get`. `Message` and `Attachment`
 * override it for rules of their own and always had that command.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ObjectRegistry,
  type SmartObjectConfig,
  smrt,
} from '@happyvertical/smrt-core';
import * as messages from '@happyvertical/smrt-messages';
import { describe, expect, it } from 'vitest';

const cliGeneratorPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../cli/src/cli-generator.ts',
);

interface CliGeneratorLike {
  generateObjectCommands(
    name: string,
    info: unknown,
  ): Promise<Array<{ name: string }>>;
  tryLoadUserClasses(): Promise<void>;
}

const READS: SmartObjectConfig['cli'] = { include: ['list', 'get'] };

describe('delete command of mail model subclasses', () => {
  it.each([
    // parent, commands with `include: list, get`, and with the parent's config
    ['Account', false, false],
    ['EmailAccount', false, false],
    ['SlackAccount', false, false],
    ['TelegramAccount', false, false],
    ['TwitterAccount', false, false],
    ['ZulipAccount', false, false],
    ['EmailFolder', false, true],
    ['Message', true, true],
    ['Attachment', true, true],
  ] as const)('%s', async (parent, withReads, inherited) => {
    const { CLIGenerator } = (await import(
      /* @vite-ignore */ cliGeneratorPath
    )) as { CLIGenerator: new (config: object) => CliGeneratorLike };
    const cli = new CLIGenerator({ prompt: false, colors: false });
    cli.tryLoadUserClasses = async () => {};
    const Parent = messages[parent] as unknown as new () => object;
    const hasDelete = async (name: string, config: SmartObjectConfig) => {
      const App = { [name]: class extends Parent {} }[name];
      const { tableStrategy } = ObjectRegistry.getConfig(parent);
      smrt({ ...(tableStrategy && { tableStrategy }), ...config })(
        App as never,
      );
      const commands = await cli.generateObjectCommands(
        name,
        ObjectRegistry.getClass(name),
      );
      expect(commands.length).toBeGreaterThan(0);
      return commands.some((command) => command.name.endsWith(':delete'));
    };
    expect(await hasDelete(`Reads${parent}`, { cli: READS })).toBe(withReads);
    expect(await hasDelete(`Plain${parent}`, {})).toBe(inherited);
  });
});
