/**
 * `smrt cookbook validate|apply` (#3748). See `agents/cookbook.md`.
 */

import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPackageManagerRunner } from '../app/runtime.js';
import type { CLICommand } from '../cli-generator.js';
import { APP_START_GUIDE_URL } from './app-start-guide.js';
import {
  ApplyError,
  applyCookbook,
  DEFAULT_TEMPLATE,
  stageCookbookGraduation,
} from './cookbook/apply.js';
import {
  asList,
  cliVersion,
  printApplyResult,
  readCookbookSource,
  validateCookbookSource,
} from './cookbook/shared.js';
import {
  CookbookStatusError,
  exportLiveCookbook,
  formatCookbookStatusReport,
  inspectCookbookStatus,
} from './cookbook/status-export.js';
import type { CookbookReport } from './cookbook/validate.js';
import { refreshScaffoldedProject } from './scaffold-agent-docs.js';

interface CookbookCliOptions {
  json?: boolean;
  manifests?: string[] | string;
  'no-registry'?: boolean;
  template?: string;
  into?: boolean;
  'dry-run'?: boolean;
  'no-install'?: boolean;
  'runtime-composition'?: boolean;
  db?: string;
  'db-type'?: 'sqlite' | 'postgres';
  tenant?: string;
  application?: string;
  file?: string;
  output?: string;
  write?: boolean;
}

async function loadAndValidate(
  source: string,
  options: CookbookCliOptions,
  dir: string,
): Promise<CookbookReport> {
  return validateCookbookSource(await readCookbookSource(source), {
    dir,
    manifests: asList(options.manifests),
    registry: !options['no-registry'],
  });
}

function printReport(source: string, report: CookbookReport, json?: boolean) {
  if (json) {
    console.log(
      JSON.stringify(
        {
          ok: report.ok,
          source,
          errors: report.errors,
          warnings: report.warnings,
          packages: report.packages,
        },
        null,
        2,
      ),
    );
    return;
  }
  for (const warning of report.warnings) console.warn(`warning: ${warning}`);
  if (report.ok) {
    console.log(
      `${source} is a valid cookbook (${report.packages.length} package(s))`,
    );
    return;
  }
  console.error(`${source} is not a valid cookbook:`);
  for (const error of report.errors) console.error(`  - ${error}`);
}

const sharedOptions: CLICommand['options'] = {
  json: {
    type: 'boolean',
    description: 'Print machine-readable JSON',
    default: false,
  },
  manifests: {
    type: 'string',
    description:
      'Extra package manifests (file or directory); repeatable. Searched before the workspace, node_modules and the registry',
    multiple: true,
  },
  'no-registry': {
    type: 'boolean',
    description:
      'Do not fetch manifests of uninstalled packages from the registry',
    default: false,
  },
};

const statusOptions: CLICommand['options'] = {
  json: {
    type: 'boolean',
    description: 'Print machine-readable JSON',
    default: false,
  },
  db: {
    type: 'string',
    description: 'Database URL or SQLite file path',
  },
  'db-type': {
    type: 'string',
    description: 'Database engine (sqlite or postgres)',
  },
  tenant: {
    type: 'string',
    description: 'Tenant identifier when multiple tenants exist in the journal',
  },
  application: {
    type: 'string',
    description:
      'Application identifier in _smrt_app_model_changes when multiple exist',
  },
  file: {
    type: 'string',
    description:
      'Seed file to compare against (defaults to smrt.cookbook.json or smrt.application.json)',
  },
};

const exportOptions: CLICommand['options'] = {
  ...statusOptions,
  output: {
    type: 'string',
    description: 'Write canonical cookbook JSON atomically to this file path',
  },
  write: {
    type: 'boolean',
    description:
      'Update the on-disk smrt.cookbook.json (or smrt.application.json initialComposition) in place',
    default: false,
  },
};

async function handleStatusCommand(
  args: string[],
  options: CookbookCliOptions,
): Promise<void> {
  try {
    const report = await inspectCookbookStatus({
      file: options.file ?? args[0],
      db: options.db,
      dbType: options['db-type'],
      tenant: options.tenant,
      application: options.application,
      json: options.json,
    });
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatCookbookStatusReport(report));
    }
  } catch (error) {
    if (error instanceof CookbookStatusError) {
      console.error(error.message);
      process.exitCode = 1;
      return;
    }
    throw error;
  }
}

async function handleExportCommand(
  args: string[],
  options: CookbookCliOptions,
): Promise<void> {
  try {
    const result = await exportLiveCookbook({
      file: options.file,
      output: options.output ?? args[0],
      write: options.write,
      db: options.db,
      dbType: options['db-type'],
      tenant: options.tenant,
      application: options.application,
      json: options.json,
    });
    if (result.writtenTo) {
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ok: true,
              writtenTo: result.writtenTo,
              source: result.source,
              revision: result.revision,
            },
            null,
            2,
          ),
        );
      } else {
        console.log(
          `Exported cookbook (${result.source}, revision ${result.revision}) to ${result.writtenTo}`,
        );
      }
      return;
    }
    console.log(JSON.stringify(result.cookbook, null, 2));
  } catch (error) {
    if (error instanceof CookbookStatusError) {
      console.error(error.message);
      process.exitCode = 1;
      return;
    }
    throw error;
  }
}

export const cookbookCommands: Record<string, CLICommand> = {
  'source build': {
    name: 'source build',
    description:
      'Build this app or workspace SMRT dependency closure from SMRT_ROOT',
    args: [],
    options: {},
    handler: async () => {
      if (!process.env.SMRT_ROOT) return;
      const root = realpathSync(process.env.SMRT_ROOT);
      const { readdirSync } = await import('node:fs');
      const projects = [process.cwd()];
      try {
        for (const entry of readdirSync(join(process.cwd(), 'apps')))
          projects.push(join(process.cwd(), 'apps', entry));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      const packages = new Set<string>();
      for (const project of projects) {
        const pkg = JSON.parse(
          readFileSync(join(project, 'package.json'), 'utf8'),
        );
        for (const name of Object.keys({
          ...pkg.dependencies,
          ...pkg.devDependencies,
        }))
          if (
            name.startsWith('@happyvertical/smrt-') ||
            name === '@happyvertical/smrter'
          )
            packages.add(name);
      }
      createPackageManagerRunner(root)([
        'exec',
        'turbo',
        'run',
        'build',
        '--concurrency=2',
        ...[...packages].sort().map((name) => `--filter=${name}...`),
      ]);
    },
  },
  'cookbook prepare': {
    name: 'cookbook prepare',
    description:
      'Generate preserved app subclasses and the verified lazy host exposure superset',
    args: [],
    options: {},
    handler: async () => {
      const root = process.cwd();
      const require = createRequire(join(root, 'package.json'));
      const { prepareCookbookHost } = await import(
        pathToFileURL(
          require.resolve(
            '@happyvertical/smrt-template-sveltekit/host/generate',
          ),
        ).href
      );
      await prepareCookbookHost({ root });
    },
  },
  'cookbook graduate': {
    name: 'cookbook graduate',
    description:
      'Stage app-owned composition from an existing bundled host build',
    args: [],
    options: {},
    handler: async () => {
      try {
        const file = stageCookbookGraduation();
        console.log(
          `Staged ${file}. Follow the Cookbook graduation guide to verify your cutover.`,
        );
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    },
  },
  'cookbook validate': {
    name: 'cookbook validate',
    description:
      'Validate a cookbook (file or URL) against cookbook/v1 and the recipe manifests',
    args: ['file'],
    options: sharedOptions,
    handler: async (args: string[], options: CookbookCliOptions) => {
      const source = args[0];
      if (!source) {
        console.error('Usage: smrt cookbook validate <file|url> [--json]');
        process.exit(2);
      }
      let report: CookbookReport;
      try {
        report = await loadAndValidate(source, options, process.cwd());
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
      }
      printReport(source, report, options.json);
      if (!report.ok) process.exit(1);
    },
  },
  'cookbook apply': {
    name: 'cookbook apply',
    description: `Scaffold from the CLI-bundled SvelteKit template or update a runtime-composed host with --into. Starter guide (including smrt-start): ${APP_START_GUIDE_URL}`,
    args: ['file', 'dir'],
    options: {
      ...sharedOptions,
      template: {
        type: 'string',
        description: `Project template: a local path, github:owner/repo[#ref], or a git URL (default ${DEFAULT_TEMPLATE})`,
      },
      into: {
        type: 'boolean',
        description:
          'Apply to an existing project (dir, default: current directory)',
        default: false,
      },
      'dry-run': {
        type: 'boolean',
        description: 'Print the planned changes without writing anything',
        default: false,
      },
      'runtime-composition': {
        type: 'boolean',
        description:
          'Keep smrt.cookbook.json as the composition source for a new bundled host',
        default: false,
      },
      'no-install': {
        type: 'boolean',
        description: 'Skip the package install',
        default: false,
      },
    },
    handler: async (args: string[], options: CookbookCliOptions) => {
      const [source, dir] = args;
      if (!source) {
        console.error(
          'Usage: smrt cookbook apply <file|url> [dir] [--into] [--template <t>] [--dry-run] [--no-install] [--runtime-composition]',
        );
        process.exit(2);
      }
      try {
        const report = await loadAndValidate(
          source,
          options,
          resolve(dir ?? '.'),
        );
        if (!report.ok || !report.cookbook) {
          printReport(source, report, options.json);
          process.exit(1);
        }
        const result = applyCookbook({
          cookbook: report.cookbook,
          hostedModels: report.hostedModels,
          runtimeComposition: options['runtime-composition'],
          packages: report.packages,
          dir,
          into: options.into,
          template: options.template,
          dryRun: options['dry-run'],
          install: !options['no-install'],
          installOutput: options.json ? 'stderr' : undefined,
          cliVersion: cliVersion(),
        });
        // After the project is written; stderr only, never fails the command (#4878).
        if (!result.dryRun) {
          await refreshScaffoldedProject(result.plan.targetDir);
        }
        if (options.json) {
          console.log(
            JSON.stringify(
              { ...result, warnings: [...report.warnings, ...result.warnings] },
              null,
              2,
            ),
          );
          return;
        }
        printApplyResult(result, report.warnings);
      } catch (error) {
        if (error instanceof ApplyError) {
          console.error(error.message);
          process.exit(1);
        }
        throw error;
      }
    },
  },
  'cookbook status': {
    name: 'cookbook status',
    aliases: ['app-def status'],
    description:
      'Compare on-disk cookbook/application seed against live _smrt_app_model_changes or host state',
    args: ['[file]'],
    options: statusOptions,
    handler: handleStatusCommand,
  },
  'cookbook export': {
    name: 'cookbook export',
    aliases: ['app-def export'],
    description:
      'Export the canonical live cookbook composition from _smrt_app_model_changes or host state',
    args: ['[output]'],
    options: exportOptions,
    handler: handleExportCommand,
  },
  'app-def status': {
    name: 'app-def status',
    description:
      'Forward-compatible alias for `smrt cookbook status` against ApplicationDefinition/cookbook journals',
    args: ['[file]'],
    options: statusOptions,
    handler: handleStatusCommand,
  },
  'app-def export': {
    name: 'app-def export',
    description:
      'Forward-compatible alias for `smrt cookbook export` against ApplicationDefinition/cookbook journals',
    args: ['[output]'],
    options: exportOptions,
    handler: handleExportCommand,
  },
};
