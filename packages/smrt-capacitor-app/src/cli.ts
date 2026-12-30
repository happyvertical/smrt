#!/usr/bin/env node
/**
 * CLI for @happyvertical/smrt-capacitor-app (#6569).
 *
 * Commands:
 *   bundle   --source <dir> --target <dir> [--base-path /app]
 *   validate --project <dir> --app-id <id> [--env production|staging|development]
 *            [--allow-plugin <name>]... [--allow-permission <name>]...
 *            [--no-require-release-signing]
 */

import { parseArgs } from 'node:util';
import { bundleWebApp } from './bundle.js';
import type { BundledAppEnvironment } from './config.js';
import { validateBundledApp } from './validate.js';

function writeOut(line: string): void {
  process.stdout.write(`${line}\n`);
}

function writeErr(line: string): void {
  process.stderr.write(`${line}\n`);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'bundle') {
    const { values } = parseArgs({
      args: rest,
      options: {
        source: { type: 'string' },
        target: { type: 'string' },
        'base-path': { type: 'string' },
      },
    });
    if (!values.source || !values.target) {
      writeErr(
        'Usage: smrt-capacitor-app bundle --source <dir> --target <dir> [--base-path /app]',
      );
      process.exitCode = 2;
      return;
    }
    const result = await bundleWebApp({
      sourceDir: values.source,
      targetDir: values.target,
      basePath: values['base-path'],
    });
    writeOut(
      `Bundled ${result.fileCount} file(s) from ${result.sourceDir} -> ${result.appDir}`,
    );
    return;
  }

  if (command === 'validate') {
    const { values } = parseArgs({
      args: rest,
      options: {
        project: { type: 'string' },
        'app-id': { type: 'string' },
        env: { type: 'string' },
        'allow-plugin': { type: 'string', multiple: true },
        'allow-permission': { type: 'string', multiple: true },
        'no-require-release-signing': { type: 'boolean' },
      },
    });
    if (!values.project || !values['app-id']) {
      writeErr(
        'Usage: smrt-capacitor-app validate --project <dir> --app-id <id> [--env production]',
      );
      process.exitCode = 2;
      return;
    }
    const result = validateBundledApp({
      projectDir: values.project,
      expectedAppId: values['app-id'],
      environment: (values.env ?? 'production') as BundledAppEnvironment,
      ...(values['allow-plugin']
        ? { allowedPlugins: values['allow-plugin'] }
        : {}),
      ...(values['allow-permission']
        ? { allowedPermissions: values['allow-permission'] }
        : {}),
      ...(values['no-require-release-signing']
        ? { requireReleaseSigning: false }
        : {}),
    });
    if (!result.ok) {
      for (const issue of result.errors) {
        writeErr(
          `[${issue.code}] ${issue.file ? `${issue.file}: ` : ''}${issue.message}`,
        );
      }
      process.exitCode = 1;
      return;
    }
    writeOut(`smrt-capacitor-app validate: ok (${values['app-id']})`);
    return;
  }

  writeErr('Usage: smrt-capacitor-app <bundle|validate> [options]');
  process.exitCode = 2;
}

main().catch((error: unknown) => {
  writeErr(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
