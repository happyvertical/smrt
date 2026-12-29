/**
 * SMRT Init Command
 *
 * Initialize SMRT in an existing SvelteKit project
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CLICommand } from '../cli-generator.js';
import { refreshScaffoldedProject } from './scaffold-agent-docs.js';

/**
 * Parsed option bag for the init handler. The CLI parser produces
 * `Record<string, unknown>`; this narrows the flags the command reads.
 */
interface InitOptions {
  database?: string;
  force?: boolean;
  skipExample?: boolean;
}

/**
 * Subset of `package.json` fields the init command inspects.
 */
interface InitPackageJson {
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  [key: string]: unknown;
}

const RUNTIME_DEPENDENCIES = [
  '@happyvertical/smrt-core',
  '@happyvertical/smrt-config',
  '@modelcontextprotocol/server',
] as const;

const CLI_DEPENDENCY = '@happyvertical/smrt-cli';
export const MCP_SERVER_VERSION = '^2.3.1';

/**
 * Find the SMRT monorepo root when init runs against one of its workspace
 * projects. Consumer projects must use the published CLI release line instead.
 */
function findSmrtWorkspaceRoot(startDir: string): string | null {
  let current = resolve(startDir);

  while (true) {
    if (
      existsSync(join(current, 'pnpm-workspace.yaml')) &&
      existsSync(
        join(current, 'packages', 'smrt-playground', 'host', 'package.json'),
      )
    ) {
      return current;
    }

    const parent = dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

function getSmrtDependencyVersion(projectRoot: string): string {
  if (findSmrtWorkspaceRoot(projectRoot)) {
    return 'workspace:*';
  }

  let current = dirname(fileURLToPath(import.meta.url));
  while (true) {
    const packageJsonPath = join(current, 'package.json');
    if (existsSync(packageJsonPath)) {
      const cliPackageJson = JSON.parse(
        readFileSync(packageJsonPath, 'utf-8'),
      ) as InitPackageJson;
      if (cliPackageJson.name === CLI_DEPENDENCY && cliPackageJson.version) {
        return `^${cliPackageJson.version}`;
      }
    }

    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }

  throw new Error('Could not determine the installed SMRT CLI version');
}

/**
 * Declare the packages emitted by init and the default MCP generator. Generated
 * MCP servers resolve from the host application under pnpm, so the CLI's own
 * transitive dependencies are not sufficient.
 */
function ensureInitDependencies(
  packageJsonPath: string,
  packageJson: InitPackageJson,
  projectRoot: string,
): string[] {
  const smrtVersion = getSmrtDependencyVersion(projectRoot);
  const added: string[] = [];
  let changed = false;
  packageJson.dependencies ??= {};
  packageJson.devDependencies ??= {};

  for (const dependency of RUNTIME_DEPENDENCIES) {
    const existing = packageJson.dependencies[dependency];
    if (existing) {
      if (dependency in packageJson.devDependencies) {
        delete packageJson.devDependencies[dependency];
        changed = true;
      }
      continue;
    }

    const version =
      packageJson.devDependencies[dependency] ??
      (dependency === '@modelcontextprotocol/server'
        ? MCP_SERVER_VERSION
        : smrtVersion);
    packageJson.dependencies[dependency] = version;
    delete packageJson.devDependencies[dependency];
    added.push(`${dependency}@${version}`);
    changed = true;
  }

  if (
    !packageJson.dependencies[CLI_DEPENDENCY] &&
    !packageJson.devDependencies[CLI_DEPENDENCY]
  ) {
    packageJson.devDependencies[CLI_DEPENDENCY] = smrtVersion;
    added.push(`${CLI_DEPENDENCY}@${smrtVersion}`);
    changed = true;
  }

  if (changed) {
    writeFileSync(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`);
  }

  return added;
}

/**
 * Template for smrt.config.ts
 */
const SMRT_CONFIG_TEMPLATE = `/**
 * SMRT Configuration
 *
 * This file configures the SMRT framework for your project.
 * See: https://github.com/happyvertical/smrt
 */

export default {
  // Global SMRT settings
  smrt: {
    logLevel: 'info',
    schemaMigration: {
      strategy: 'auto-add',
    },
  },

  // Package-specific configuration
  packages: {
    // CLI configuration
    cli: {
      database: {
        type: '{{DATABASE_TYPE}}',
        url: process.env.DATABASE_URL || '{{DATABASE_URL}}',
      },
      verbose: false,
    },

    // AI configuration (optional)
    ai: process.env.OPENAI_API_KEY
      ? {
          provider: 'openai',
          apiKey: process.env.OPENAI_API_KEY,
        }
      : undefined,
  },
};
`;

/**
 * Template for src/lib/server/smrt.ts: the `runtime` export generated routes
 * resolve collections through (core's `createGeneratedCollectionAccess`).
 * It deliberately exports no `getCollection`/`getSmrtConfig`, which are
 * deprecated (#3416, #3446).
 */
const SERVER_SMRT_TEMPLATE = `/**
 * The application's SMRT runtime, as generated API routes consume it:
 * they call \`runtime.getCollection()\` / \`runtime.classOptions()\` on every
 * request. Call them per request in your own routes too.
 *
 * For the full application runtime (profiles, owner bootstrap, sessions,
 * tenancy), replace this object with \`createSmrtSvelteKitRuntime()\` from
 * \`@happyvertical/smrt-app-runtime/sveltekit\` and mount its \`handle\` and
 * \`init\` in \`src/hooks.server.ts\`.
 */

import {
  type GeneratedCollectionRuntime,
  ObjectRegistry,
  type SmrtClassOptions,
  type SmrtObject,
} from '@happyvertical/smrt-core';

// Import all SMRT objects to register them
import '../objects/index.js';

// Per-object overrides, for example:
//   AuditLog: { db: { type: 'postgres', url: process.env.AUDIT_DB_URL! } }
const classOverrides: Record<string, Partial<SmrtClassOptions>> = {};

function classOptions(className: string): SmrtClassOptions {
  return {
    db: {
      url: process.env.DATABASE_URL || './data/app.db',
      type: (process.env.DATABASE_TYPE as 'sqlite' | 'postgres') || 'sqlite',
    },
    ...classOverrides[className],
  };
}

export const runtime = {
  classOptions,
  getCollection<T extends SmrtObject = SmrtObject>(className: string) {
    return ObjectRegistry.getCollection<T>(className, classOptions(className));
  },
} satisfies GeneratedCollectionRuntime;
`;

/**
 * Template for src/lib/objects/index.ts
 */
const OBJECTS_INDEX_TEMPLATE = `/**
 * SMRT Objects Index
 *
 * Export all SMRT objects from this file.
 * They will be automatically registered and available for CLI/API/MCP.
 */

// Export your SMRT objects here
// Example: export { Product } from './Product.js';
`;

/**
 * Template for src/lib/objects/Example.ts
 */
const EXAMPLE_OBJECT_TEMPLATE = `/**
 * Example SMRT Object
 *
 * This is a sample SMRT object to demonstrate the pattern.
 * You can delete this file and create your own objects.
 */

import { SmrtObject, smrt } from '@happyvertical/smrt-core';

@smrt({
  api: {
    include: ['list', 'get', 'create', 'update', 'delete', 'summarize'],
  },
  cli: { include: ['list', 'get', 'summarize'] },
})
export class Example extends SmrtObject {
  title: string = '';
  content: string = '';
  createdAt: Date = new Date();

  /**
   * AI-powered summarization
   */
  async summarize(): Promise<string> {
    return await this.do('Create a brief summary of this content');
  }
}
`;

/**
 * Template for .env.example
 */
const ENV_EXAMPLE_TEMPLATE = `# Database
DATABASE_URL=./data/app.db
DATABASE_TYPE=sqlite

# AI Provider (optional)
OPENAI_API_KEY=
# ANTHROPIC_API_KEY=

# Site
PUBLIC_SITE_NAME=My SMRT App
PUBLIC_SITE_URL=http://localhost:5173
`;

/**
 * Gitignore additions for SMRT
 */
const GITIGNORE_ADDITIONS = `
# SMRT auto-generated
src/routes/api/**/+server.ts
src/lib/server/smrt-register.ts
src/lib/types/smrt-generated/

# Database
*.db
*.db-journal
data/
`;

/**
 * Init commands
 */
export const initCommands: Record<string, CLICommand> = {
  init: {
    name: 'init',
    description: 'Initialize SMRT in an existing SvelteKit project',
    aliases: ['setup'],
    args: [],
    options: {
      database: {
        type: 'string',
        description: 'Database type (sqlite|postgres)',
        default: 'sqlite',
        short: 'd',
      },
      force: {
        type: 'boolean',
        description: 'Overwrite existing files',
        default: false,
        short: 'f',
      },
      'skip-example': {
        type: 'boolean',
        description: 'Skip creating example object',
        default: false,
      },
    },
    handler: async (_args: string[], options: InitOptions) => {
      console.log('\n🚀 Initializing SMRT in your project...\n');

      const cwd = process.cwd();
      const dbType = options.database || 'sqlite';
      const dbUrl =
        dbType === 'sqlite' ? './data/app.db' : 'postgres://localhost/app';

      // Check if this looks like a SvelteKit project
      const packageJsonPath = resolve(cwd, 'package.json');
      if (!existsSync(packageJsonPath)) {
        console.error(
          '❌ No package.json found. Are you in a project directory?',
        );
        process.exit(1);
      }

      let packageJson: InitPackageJson;
      try {
        packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
      } catch {
        console.error('❌ Failed to parse package.json');
        process.exit(1);
      }

      const isSvelteKit =
        packageJson.devDependencies?.['@sveltejs/kit'] ||
        packageJson.dependencies?.['@sveltejs/kit'];

      if (!isSvelteKit) {
        console.warn('⚠️  This does not appear to be a SvelteKit project.');
        console.warn(
          '   SMRT init is designed for SvelteKit. Continuing anyway...\n',
        );
      }

      const dependenciesAdded = ensureInitDependencies(
        packageJsonPath,
        packageJson,
        cwd,
      );

      // Track what we create
      const created: string[] = [];
      const skipped: string[] = [];

      // Helper to write file
      const writeFile = (
        path: string,
        content: string,
        description: string,
      ) => {
        const fullPath = resolve(cwd, path);
        if (existsSync(fullPath) && !options.force) {
          skipped.push(`${path} (already exists)`);
          return false;
        }

        // Ensure directory exists
        const dir = fullPath.substring(0, fullPath.lastIndexOf('/'));
        if (dir && !existsSync(dir)) {
          mkdirSync(dir, { recursive: true });
        }

        writeFileSync(fullPath, content);
        created.push(`${path} - ${description}`);
        return true;
      };

      // 1. Create smrt.config.ts
      const smrtConfig = SMRT_CONFIG_TEMPLATE.replace(
        '{{DATABASE_TYPE}}',
        dbType,
      ).replace('{{DATABASE_URL}}', dbUrl);
      writeFile('smrt.config.ts', smrtConfig, 'SMRT configuration');

      // 2. Create src/lib/server/smrt.ts
      writeFile(
        'src/lib/server/smrt.ts',
        SERVER_SMRT_TEMPLATE,
        'SMRT runtime for generated routes',
      );

      // 3. Create src/lib/objects/index.ts
      writeFile(
        'src/lib/objects/index.ts',
        OBJECTS_INDEX_TEMPLATE,
        'Objects index',
      );

      // 4. Create example object (unless skipped)
      if (!options.skipExample) {
        writeFile(
          'src/lib/objects/Example.ts',
          EXAMPLE_OBJECT_TEMPLATE,
          'Example SMRT object',
        );
      }

      // 5. Create .env.example (if doesn't exist)
      writeFile('.env.example', ENV_EXAMPLE_TEMPLATE, 'Environment example');

      // 6. Update .gitignore
      const gitignorePath = resolve(cwd, '.gitignore');
      if (existsSync(gitignorePath)) {
        const currentGitignore = readFileSync(gitignorePath, 'utf-8');
        if (!currentGitignore.includes('SMRT auto-generated')) {
          writeFileSync(gitignorePath, currentGitignore + GITIGNORE_ADDITIONS);
          created.push('.gitignore - Added SMRT patterns');
        } else {
          skipped.push('.gitignore (already has SMRT patterns)');
        }
      } else {
        writeFile('.gitignore', GITIGNORE_ADDITIONS.trim(), 'Git ignore file');
      }

      // 7. Create data directory for SQLite
      if (dbType === 'sqlite') {
        const dataDir = resolve(cwd, 'data');
        if (!existsSync(dataDir)) {
          mkdirSync(dataDir, { recursive: true });
          created.push('data/ - Database directory');
        }
      }

      // Report results
      console.log('✅ Created files:');
      for (const file of created) {
        console.log(`   • ${file}`);
      }

      if (skipped.length > 0) {
        console.log('\n⏭️  Skipped (use --force to overwrite):');
        for (const file of skipped) {
          console.log(`   • ${file}`);
        }
      }

      // A project that already has smrt installed starts aware (#4878).
      await refreshScaffoldedProject(cwd);

      // Next steps
      console.log('\n📋 Next steps:\n');

      if (dependenciesAdded.length > 0) {
        console.log('1. Added SMRT dependencies to package.json:');
        for (const dependency of dependenciesAdded) {
          console.log(`   • ${dependency}`);
        }
        console.log('   Run your package manager install command.\n');
      }

      console.log(
        '2. Prepare the supported SvelteKit 3 toolchain before building:',
      );
      console.log(
        '   Use Node >=26.0.0, @sveltejs/kit ^3.4.1, Svelte >=5.57.1,',
      );
      console.log(
        '   TypeScript 6, Vite >=8.0.12 and @sveltejs/vite-plugin-svelte 7.',
      );
      console.log(
        '   SvelteKit 2 applications must upgrade to SvelteKit 3 first.',
      );
      console.log(
        '   Migration guide: https://github.com/happyvertical/smrt/blob/main/docs/content/sveltekit-3-migration.md',
      );

      console.log(
        '\n3. Configure native #lib imports for your application layout:',
      );
      console.log(
        '   Merge these entries into package.json for the default src/lib layout;',
      );
      console.log(
        '   preserve existing imports and custom mappings. Keep equivalent exact maps',
      );
      console.log(
        '   or aliases that resolve your generated paths; do not replace the imports object.',
      );
      console.log(`
   {
     "imports": {
       "#lib/*": "./src/lib/*"
     }
   }
`);
      console.log(
        '   Use file extensions in imports, for example #lib/server/smrt.js.',
      );

      console.log('\n4. Update tsconfig.json for Kit 3 tooling:');
      console.log(
        '   Set extends to $app/tsconfig; preserve your existing compiler options',
      );
      console.log(
        '   and include/exclude customizations while including the application sources.',
      );
      console.log(`
   {
     "extends": "$app/tsconfig",
     "include": ["src", "test", "*"],
     "exclude": ["src/service-worker"]
   }
`);
      console.log(
        '   Run svelte-kit sync before the project check/typecheck and build scripts.',
      );

      console.log(
        '\n5. Update your SvelteKit 3 vite.config.ts to add smrtPlugin:',
      );
      console.log(
        '   Keep your existing adapter and compiler options; this example uses',
      );
      console.log(
        '   @sveltejs/adapter-node ^6.0.6. Move former svelte.config.js options',
      );
      console.log('   into sveltekit() and remove that legacy config file.');
      console.log(`
   import adapter from '@sveltejs/adapter-node';
   import { sveltekit } from '@sveltejs/kit/vite';
   import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';
   import { defineConfig } from 'vite';

   export default defineConfig({
     plugins: [
       sveltekit({ adapter: adapter() }),
       smrtPlugin({
         include: ['src/lib/objects/**/*.ts'],
         exclude: ['**/*.test.ts'],
         generateTypes: true,
         svelteKit: {
           enabled: true,
           routesDir: 'src/routes/api',
           objectsDir: 'src/lib/objects',
           configPath: 'src/lib/server',
         },
       }),
     ],
   });
`);

      console.log('6. Create your SMRT objects in src/lib/objects/');
      console.log('   (See Example.ts for the pattern)');
      console.log('\n7. Export objects from src/lib/objects/index.ts');
      console.log(
        '\n8. Run your project check/typecheck and build scripts, then npm run dev',
      );
      console.log('   API routes will auto-generate in src/routes/api/\n');

      console.log('💡 Useful commands:');
      console.log('   smrt objects         - List discovered objects');
      console.log('   smrt introspect      - Analyze project');
      console.log('   smrt db:migrate      - Initialize or migrate database\n');
    },
  },
};
