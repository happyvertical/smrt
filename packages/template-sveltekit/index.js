/**
 * SMRT SvelteKit Template
 *
 * Provides the SvelteKit project template for SMRT framework.
 */

import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Paths inside `template/` that are not part of the scaffold output. These
 * exist only to support test-time tooling at the monorepo level (e.g. the
 * temporary `node_modules/$app/tsconfig.json` stub that lets the template's own
 * tests typecheck without first running `svelte-kit sync`).
 */
const COPY_SKIP = new Set(['.svelte-kit', 'node_modules', '__tests__', 'test', 'tests']);

function pathEntryExists(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

/**
 * Get the path to the template directory
 */
export function getTemplatePath() {
  return join(__dirname, 'template');
}

function normalizePackageSegment(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function packageNameForProject(name) {
  if (name.startsWith('@')) {
    const slash = name.indexOf('/');
    const scope = normalizePackageSegment(name.slice(1, slash));
    const packageName = normalizePackageSegment(name.slice(slash + 1));
    if (slash > 1 && scope && packageName) return `@${scope}/${packageName}`;
  }
  return `@smrt-app/${normalizePackageSegment(name) || 'app'}`;
}

/**
 * Copy the template to a destination directory
 *
 * @param {string} destination - Destination directory path
 * @param {object} options - Options for template copying
 * @param {string} [options.name] - Project name (updates package.json)
 * @param {boolean} [options.overwrite=false] - Overwrite existing files
 */
export function copyTemplate(destination, options = {}) {
  const templatePath = getTemplatePath();

  if (!existsSync(templatePath)) {
    throw new Error('Template directory not found');
  }

  // Create destination if it doesn't exist
  if (!existsSync(destination)) {
    mkdirSync(destination, { recursive: true });
  }
  if (!pathEntryExists(join(destination, '.npmrc'))) writeFileSync(join(destination, '.npmrc'), '@happyvertical:registry=https://npm.happyvertical.com/\n');
  else {
    const npmrc = join(destination, '.npmrc');
    if (!lstatSync(npmrc).isFile()) throw new Error('Generated application .npmrc must be a regular file');
    const current = readFileSync(npmrc, 'utf8'), routes = [...current.matchAll(/^\s*@happyvertical:registry\s*=\s*(\S+)(?:\s+[;#].*)?\s*$/gm)].map((match) => match[1]);
    if (routes.some((route) => route !== 'https://npm.happyvertical.com/')) throw new Error('Generated application .npmrc has a conflicting @happyvertical registry');
    if (!routes.length) writeFileSync(npmrc, `${current}${current.endsWith('\n') ? '' : '\n'}@happyvertical:registry=https://npm.happyvertical.com/\n`);
  }

  // Copy all template files, skipping internal-only directories
  cpSync(templatePath, destination, {
    recursive: true,
    force: options.overwrite || false,
    filter: (src) => {
      const relative = src.slice(templatePath.length + 1);
      if (!relative) return true;
      const topLevel = relative.split(/[\\/]/)[0];
      return !COPY_SKIP.has(topLevel);
    },
  });

  // npm pack omits files literally named `.gitignore`. Ship the canonical
  // contents under a neutral name and materialize the ignore file only in the
  // generated project so installed-package scaffolds retain secret hygiene.
  const packagedGitignore = join(destination, 'gitignore.template');
  if (!existsSync(packagedGitignore)) {
    throw new Error('Template package is missing gitignore.template');
  }
  const destinationGitignore = join(destination, '.gitignore');
  if (pathEntryExists(destinationGitignore) && !options.overwrite) {
    rmSync(packagedGitignore, { force: true });
  } else {
    rmSync(destinationGitignore, { force: true });
    renameSync(packagedGitignore, destinationGitignore);
  }

  // Update package.json with project name if provided
  if (options.name) {
    const packageJsonPath = join(destination, 'package.json');
    if (existsSync(packageJsonPath)) {
      const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
      // s-m-r-t runtime identities use scoped package-qualified class names.
      // Keep a friendly directory/project name while making the generated
      // package identity valid for isolated runtime registration.
      packageJson.name = packageNameForProject(options.name);
      writeFileSync(packageJsonPath, JSON.stringify(packageJson, null, 2));
    }
  }

  return destination;
}

/**
 * Template metadata
 */
export const templateInfo = {
  name: 'sveltekit',
  description: 'Profile-aware installable SvelteKit project with s-m-r-t integration',
  features: [
    'SvelteKit 3.x with Svelte 5',
    'Auto-generated REST API routes',
    's-m-r-t CLI integration',
    'TypeScript support',
    'SQLite database (configurable)',
    'Local, self-hosted, and cloud runtime profiles',
    'Deterministic install, diagnostics, and portability commands',
    'Production Node container and separate worker entry points',
    'Session-authorized tenancy with separate subdomain selection',
  ],
};

export default {
  getTemplatePath,
  copyTemplate,
  templateInfo,
};
