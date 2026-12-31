/**
 * Gnode CLI Commands
 *
 * Commands for creating and managing gnodes (federated local knowledge bases)
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CLICommand } from '../cli-generator.js';
import {
  cleanupGitTemplate,
  discoverInstalledTemplates,
  getGitTemplateDir,
  loadTemplate,
  resolveTemplate,
  type TemplateConfig,
} from '../loaders/index.js';
import { configureSmrtConsumerRegistry } from '../utils/consumer-registry.js';
import { generate } from '../utils/generator.js';
import {
  addMcpAppsRuntime,
  assertMcpAppsPluginName,
  scaffoldMcpAppsPackage,
} from './mcp-apps-packaging.js';

/**
 * Parsed option bag for the `gnode create` handler. The CLI parser produces
 * `Record<string, unknown>`; this narrows the flags the command reads.
 */
interface GnodeCreateOptions {
  template?: string;
  outputDir?: string;
  'output-dir'?: string;
  location?: string;
  lat?: string;
  lon?: string;
  timezone?: string;
  mcpApps?: boolean;
  'mcp-apps'?: boolean;
}

const SCOPED_PACKAGE_NAME = /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/;

function projectIdentity(name: string, outputDir: string) {
  const packagePath = join(outputDir, 'package.json');
  if (existsSync(packagePath)) {
    const existing = JSON.parse(readFileSync(packagePath, 'utf8')) as {
      name?: unknown;
    };
    if (
      typeof existing.name !== 'string' ||
      !SCOPED_PACKAGE_NAME.test(existing.name)
    ) {
      throw new Error(
        'Generated applications require a scoped package identity (for example @smrt-app/my-app); rename the existing project before generating into it',
      );
    }
    return existing.name;
  }
  if (SCOPED_PACKAGE_NAME.test(name)) return name;
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug)
    throw new Error('MCP Apps project name must contain a package slug');
  return `@smrt-app/${slug}`;
}

function mcpAppsPluginName(packageName: string) {
  return packageName.split('/').at(-1) ?? packageName;
}

function createProjectCommandOptions() {
  return {
    template: {
      type: 'string' as const,
      description:
        'Template to use (installed npm package, git repo, or local path)',
      default: 'sveltekit',
    },
    'output-dir': {
      type: 'string' as const,
      description: 'Output directory (defaults to ./<name>)',
    },
    // Site-specific options for placeholder substitution
    location: {
      type: 'string' as const,
      description: 'Site location name (e.g., "Bentley, AB")',
    },
    lat: {
      type: 'string' as const,
      description: 'Latitude coordinate for weather/geo features',
    },
    lon: {
      type: 'string' as const,
      description: 'Longitude coordinate for weather/geo features',
    },
    timezone: {
      type: 'string' as const,
      description: 'IANA timezone (e.g., "America/Edmonton")',
      default: 'America/Edmonton',
    },
    'mcp-apps': {
      type: 'boolean' as const,
      description:
        'Add opt-in portable MCP Apps plugin metadata under mcp-apps/',
    },
  };
}

async function runCreateProject(
  args: string[],
  options: GnodeCreateOptions,
  commandLabel: 'app:create' | 'gnode create',
  errorNoun: 'app' | 'gnode',
): Promise<void> {
  if (commandLabel === 'gnode create') {
    console.warn(
      '⚠️  "smrt gnode create" is deprecated. Use "smrt app:create" instead.',
    );
  }
  const name = args[0];
  if (!name) {
    throw new Error(`Project name is required: smrt ${commandLabel} <name>`);
  }

  const outputDir = options['output-dir'] || options.outputDir || `./${name}`;
  const templateName = options.template || 'sveltekit';
  const mcpApps = options.mcpApps || options['mcp-apps'];
  const projectName = projectIdentity(name, outputDir);
  if (mcpApps) assertMcpAppsPluginName(mcpAppsPluginName(projectName));

  // Build site options if any site-related flags were provided
  const siteOptions =
    options.location || options.lat || options.lon
      ? {
          location: options.location,
          latitude: options.lat ? Number(options.lat) : undefined,
          longitude: options.lon ? Number(options.lon) : undefined,
          timezone: options.timezone,
        }
      : undefined;

  let gitConfig: TemplateConfig | undefined;
  try {
    // Resolve template source
    console.log(`🔍 Resolving template: ${templateName}...`);
    const source = await resolveTemplate(templateName);
    console.log(`✓ Found template: ${source.type}:${source.location}\n`);

    // Load template configuration
    const config = await loadTemplate(source);
    if (source.type === 'git') gitConfig = config;

    // Generate project
    await generate(source, config, {
      name: projectName,
      template: templateName,
      outputDir,
      site: siteOptions,
    });

    if (mcpApps || config.name === 'sveltekit')
      configureSmrtConsumerRegistry(outputDir);
    if (mcpApps) {
      addMcpAppsRuntime(
        source.type === 'git' ? getGitTemplateDir(config) : source.resolved,
        outputDir,
      );
      scaffoldMcpAppsPackage(
        `${outputDir}/mcp-apps`,
        mcpAppsPluginName(projectName),
      );
      console.log(
        '✓ Added MCP Apps metadata and the canonical @happyvertical package registry. Configure the authorized v2 MCP endpoint before deployment.',
      );
    }
  } catch (error) {
    throw new Error(
      `Failed to create ${errorNoun}: ${error instanceof Error ? error.message : 'Unknown error'}`,
      { cause: error },
    );
  } finally {
    if (gitConfig) await cleanupGitTemplate(gitConfig);
  }
}

async function runListTemplates(
  commandLabel: 'app:list-templates' | 'gnode list-templates',
): Promise<void> {
  if (commandLabel === 'gnode list-templates') {
    console.warn(
      '⚠️  "smrt gnode list-templates" is deprecated. Use "smrt app:list-templates" instead.',
    );
  }
  const createCmd =
    commandLabel === 'gnode list-templates' ? 'gnode create' : 'app:create';
  console.log('📦 Discovering installed templates...\n');

  const templates = await discoverInstalledTemplates();

  if (templates.length === 0) {
    console.log('No templates found in node_modules.');
    console.log('\nTo use a template, install a package that provides one:');
    console.log('  npm install @happyvertical/praeco');
    console.log('\nOr use a git repository:');
    console.log(`  smrt ${createCmd} my-town --template=github:user/repo`);
    return;
  }

  console.log('Available templates:\n');

  for (const t of templates) {
    console.log(`  ${t.name}`);
    console.log(`    ${t.config.description}`);
    console.log(`    Source: ${t.source}`);
    console.log(`    Framework: ${t.config.framework || 'unknown'}`);
    console.log();
  }

  console.log(`Found ${templates.length} template(s)\n`);
  console.log('Usage:');
  console.log(`  smrt ${createCmd} <name> --template=<template-name>`);
  console.log(`  smrt ${createCmd} my-town --template=sveltekit`);
}

/**
 * App scaffolding commands (`app:create`, `app:list-templates`) and deprecated
 * `gnode` aliases kept for 0.x compatibility (#6533).
 */
export const gnodeCommands: Record<string, CLICommand> = {
  'app:create': {
    name: 'app:create',
    description: 'Create a new smrt application from a template',
    args: ['name'],
    options: createProjectCommandOptions(),
    handler: async (args: string[], options: GnodeCreateOptions) => {
      await runCreateProject(args, options, 'app:create', 'app');
    },
  },

  'app:list-templates': {
    name: 'app:list-templates',
    description: 'List available smrt application templates',
    aliases: ['app:ls'],
    handler: async (_args: string[], _options: Record<string, unknown>) => {
      await runListTemplates('app:list-templates');
    },
  },

  'gnode create': {
    name: 'gnode create',
    description:
      '[DEPRECATED] Use "smrt app:create" instead. Create a new gnode from template',
    args: ['name'],
    options: createProjectCommandOptions(),
    handler: async (args: string[], options: GnodeCreateOptions) => {
      await runCreateProject(args, options, 'gnode create', 'gnode');
    },
  },

  'gnode list-templates': {
    name: 'gnode list-templates',
    description:
      '[DEPRECATED] Use "smrt app:list-templates" instead. List available gnode templates',
    aliases: ['gnode ls'],
    handler: async (_args: string[], _options: Record<string, unknown>) => {
      await runListTemplates('gnode list-templates');
    },
  },
};
