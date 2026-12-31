import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import {
  discoverPlaygroundTargets,
  discoverWorkspacePlaygrounds,
} from '@happyvertical/smrt-playground';
import { normalizePath, type Plugin } from 'vite';
import {
  buildWorkbenchProject,
  detectWorkbenchMode,
  discoverWorkbenchTargets,
  findWorkspaceRoot,
  resolveWorkbenchScope,
} from './discovery.js';
import type {
  DiscoveredWorkbenchTarget,
  SmrtWorkbenchVitePluginOptions,
} from './types.js';

const VIRTUAL_WORKBENCH_PROJECT_MODULE_ID = 'virtual:smrt-workbench/project';
const RESOLVED_VIRTUAL_WORKBENCH_PROJECT_MODULE_ID = `\0${VIRTUAL_WORKBENCH_PROJECT_MODULE_ID}`;

function toViteImportSpecifier(specifier: string): string {
  if (!isAbsolute(specifier)) {
    return specifier;
  }

  return `/@fs/${normalizePath(specifier)}`;
}

function targetSpecifier(target: DiscoveredWorkbenchTarget): string | null {
  return (
    target.importSpecifier || target.sourcePath || target.runtimePath || null
  );
}

function isWorkbenchPlaygroundPackage(name: string): boolean {
  return (
    (name.startsWith('@happyvertical/smrt-') ||
      name === '@happyvertical/smrter') &&
    name !== '@happyvertical/smrt-workbench'
  );
}

function buildVirtualModuleCode(
  projectJson: string,
  workbenchSpecifiers: string[],
  playgroundSpecifiers: string[],
): string {
  const workbenchImports = workbenchSpecifiers
    .map(
      (specifier, index) =>
        `import workbench${index} from ${JSON.stringify(toViteImportSpecifier(specifier))};`,
    )
    .join('\n');
  const playgroundImports = playgroundSpecifiers
    .map(
      (specifier, index) =>
        `import playground${index} from ${JSON.stringify(toViteImportSpecifier(specifier))};`,
    )
    .join('\n');
  const workbenchList = workbenchSpecifiers
    .map((_, index) => `...toModules(workbench${index})`)
    .join(', ');
  const playgroundList = playgroundSpecifiers
    .map((_, index) => `...toModules(playground${index})`)
    .join(', ');

  return `${workbenchImports}
${playgroundImports}

const toModules = (value) => {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter(Boolean);
  if (Array.isArray(value.modules)) return value.modules.filter(Boolean);
  return [value];
};

export const workbenchProject = ${projectJson};
export const workbenchModules = [${workbenchList}].filter(Boolean);
export const playgroundModules = [${playgroundList}].filter(Boolean);
export default { workbenchProject, workbenchModules, playgroundModules };
`;
}

function envValue(name: string): string | undefined {
  const value = process.env[name];
  return value && value.length > 0 ? value : undefined;
}

function addWatchFileIfExists(
  context: { addWatchFile(path: string): void },
  path: string,
) {
  if (existsSync(path)) {
    context.addWatchFile(path);
  }
}

export function smrtWorkbenchVitePlugin(
  options: SmrtWorkbenchVitePluginOptions = {},
): Plugin {
  return {
    name: 'smrt-workbench-vite-plugin',
    enforce: 'pre',
    resolveId(id) {
      if (id === VIRTUAL_WORKBENCH_PROJECT_MODULE_ID) {
        return RESOLVED_VIRTUAL_WORKBENCH_PROJECT_MODULE_ID;
      }
      return null;
    },
    async load(id) {
      if (id !== RESOLVED_VIRTUAL_WORKBENCH_PROJECT_MODULE_ID) {
        return null;
      }

      const cwd =
        options.cwd || envValue('SMRT_WORKBENCH_CWD') || process.cwd();
      const projectRoot =
        options.projectRoot || envValue('SMRT_WORKBENCH_PROJECT_ROOT') || cwd;
      const packageName =
        options.packageName || envValue('SMRT_WORKBENCH_PACKAGE');
      const scope = resolveWorkbenchScope(cwd, {
        projectRoot,
        workspaceRoot: options.workspaceRoot,
        packageName,
      });
      const effectiveMode =
        options.mode === 'auto' || !options.mode
          ? detectWorkbenchMode(scope.projectRoot)
          : options.mode;
      const project = await buildWorkbenchProject(scope);
      const workbenchTargets = await discoverWorkbenchTargets(
        scope.projectRoot,
        effectiveMode,
        options.localWorkbenchPath || 'src/workbench.ts',
        scope.packageName,
        options.packagesPattern,
      );
      const playgroundSpecifiers =
        effectiveMode === 'workspace'
          ? (await discoverWorkspacePlaygrounds(scope.projectRoot))
              .filter(
                (target) =>
                  !scope.packageName ||
                  target.packageName === scope.packageName,
              )
              .map((target) => target.sourcePath)
          : (
              await discoverPlaygroundTargets(
                scope.projectRoot,
                'consumer',
                options.localPlaygroundPath || 'src/playground.ts',
              )
            ).flatMap((target) => {
              if (target.source === 'app') {
                return !scope.packageName && target.sourcePath
                  ? [target.sourcePath]
                  : [];
              }
              const { packageName, importSpecifier } = target;
              return packageName &&
                importSpecifier &&
                isWorkbenchPlaygroundPackage(packageName) &&
                (!scope.packageName || scope.packageName === packageName)
                ? [importSpecifier]
                : [];
            });
      const workbenchSpecifiers = workbenchTargets
        .map(targetSpecifier)
        .filter((specifier): specifier is string => Boolean(specifier));

      addWatchFileIfExists(this, resolve(scope.projectRoot, 'package.json'));
      addWatchFileIfExists(
        this,
        resolve(scope.projectRoot, 'pnpm-workspace.yaml'),
      );

      const workspaceRoot =
        options.workspaceRoot || findWorkspaceRoot(scope.projectRoot);
      if (workspaceRoot) {
        addWatchFileIfExists(
          this,
          resolve(workspaceRoot, 'pnpm-workspace.yaml'),
        );
      }

      for (const packageSummary of project.packages) {
        if (packageSummary.directory) {
          addWatchFileIfExists(
            this,
            resolve(packageSummary.directory, 'package.json'),
          );
        }
      }

      for (const specifier of [
        ...workbenchSpecifiers,
        ...playgroundSpecifiers,
      ]) {
        if (isAbsolute(specifier)) {
          this.addWatchFile(specifier);
        }
      }

      return buildVirtualModuleCode(
        JSON.stringify(project),
        workbenchSpecifiers,
        playgroundSpecifiers,
      );
    },
  };
}

export { VIRTUAL_WORKBENCH_PROJECT_MODULE_ID };
