/**
 * Structural and semantic validator for `smrt-package.json` (`SmrtPackageDescriptor`, ADR 0003 / #6625).
 *
 * Enforces every rule in `docs/adr/0003-smrt-package.schema.json` plus semantic
 * cross-checks (`package` identity, closed `$mount` set and `href:<pageId>`
 * targets, preset references, `package.json#exports` subpaths, manifest object
 * references, and WebMCP intent references) without executing package code.
 */

import type { SmrtPackageDescriptor } from '@happyvertical/smrt-types';

const PACKAGE_NAME_RE = /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/;
const QUALIFIED_OBJECT_RE =
  /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*:[A-Z][A-Za-z0-9]*$/;
const SUBPATH_RE = /^\.(\/[a-z0-9][a-z0-9._/-]*)?$/;
const EXPORT_REF_RE =
  /^(\.(?:\/[a-z0-9][a-z0-9._/-]*)?)#([A-Za-z_$][A-Za-z0-9_$]*)$/;
const DESCRIPTOR_ID_RE = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;
const PERMISSION_SLUG_RE = /^[a-z][a-z0-9_-]*\.[A-Za-z][A-Za-z0-9_-]*$/;
const MOUNT_PATH_RE =
  /^\/([a-z0-9][a-z0-9-]*|\[[a-z][A-Za-z0-9]*\])(\/([a-z0-9][a-z0-9-]*|\[[a-z][A-Za-z0-9]*\]))*$/;
const KEY_NAME_RE = /^[a-z][a-z0-9-]*$/;
const HREF_MOUNT_RE = /^href:([a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+)$/;
const DEFAULT_ROLES = new Set(['owner', 'admin', 'member', 'viewer']);
const EXTENSION_STRATEGIES = new Set(['sti', 'reference']);

export interface PackageDescriptorDiagnostic {
  path: string;
  message: string;
}

export interface ValidatePackageDescriptorOptions {
  /** Expected `package.json#name` of the owning package. */
  expectedPackageName?: string;
  /** Keys of the owning `package.json#exports` map (e.g. `['.', './svelte']`). */
  exportSubpaths?: Iterable<string>;
  /** Qualified object names present in the package's `manifest.json` (`@scope/pkg:Model`). */
  manifestObjects?: Iterable<string>;
  /** Declared WebMCP intent IDs from `smrt-knowledge.json` (`agentSurface.intents`). */
  knowledgeIntents?: Iterable<string>;
}

export type PackageDescriptorValidationResult =
  | {
      ok: true;
      descriptor: SmrtPackageDescriptor;
      diagnostics: PackageDescriptorDiagnostic[];
    }
  | {
      ok: false;
      errors: string[];
      diagnostics: PackageDescriptorDiagnostic[];
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !Object.hasOwn(value, '__proto__')
  );
}

function checkUniqueStrings(
  value: unknown,
  path: string,
  pattern: RegExp | null,
  patternLabel: string,
  bad: (path: string, message: string) => void,
  minItems = 0,
): string[] {
  if (!Array.isArray(value)) {
    bad(path, `${path} must be an array`);
    return [];
  }
  if (value.length < minItems) {
    bad(path, `${path} must contain at least ${minItems} item(s)`);
  }
  const seen = new Set<string>();
  const result: string[] = [];
  value.forEach((item, index) => {
    const at = `${path}[${index}]`;
    if (typeof item !== 'string' || item.length === 0) {
      bad(at, `${at} must be a non-empty string`);
      return;
    }
    if (pattern && !pattern.test(item)) {
      bad(at, `${at} ("${item}") must be a valid ${patternLabel}`);
    }
    if (seen.has(item)) {
      bad(at, `${at} duplicates "${item}"`);
    }
    seen.add(item);
    result.push(item);
  });
  return result;
}

function checkPlainJsonNoMount(
  value: unknown,
  path: string,
  bad: (path: string, message: string) => void,
): void {
  if (
    value === null ||
    typeof value === 'string' ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    typeof value === 'boolean'
  ) {
    return;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      checkPlainJsonNoMount(value[index], `${path}[${index}]`, bad);
    }
    return;
  }
  if (isRecord(value)) {
    if (Object.hasOwn(value, '$mount')) {
      bad(
        path,
        `${path} contains a nested "$mount" object; "$mount" is only valid as a top-level prop value ({ "$mount": "routesBase" | "navigation" | "href:<pageId>" })`,
      );
      return;
    }
    for (const [k, v] of Object.entries(value)) {
      checkPlainJsonNoMount(v, `${path}.${k}`, bad);
    }
    return;
  }
  bad(path, `${path} must be plain JSON`);
}

function checkProps(
  value: unknown,
  path: string,
  hrefTargets: Array<{ path: string; pageId: string }>,
  bad: (path: string, message: string) => void,
): void {
  if (!isRecord(value)) {
    bad(path, `${path} must be an object`);
    return;
  }
  for (const [propKey, propVal] of Object.entries(value)) {
    const at = `${path}.${propKey}`;
    if (isRecord(propVal) && Object.hasOwn(propVal, '$mount')) {
      const keys = Object.keys(propVal);
      if (keys.length !== 1) {
        bad(at, `${at} "$mount" object must not contain additional properties`);
        continue;
      }
      const mountSpec = propVal.$mount;
      if (mountSpec === 'routesBase' || mountSpec === 'navigation') {
        continue;
      }
      if (typeof mountSpec === 'string') {
        const match = HREF_MOUNT_RE.exec(mountSpec);
        if (match) {
          hrefTargets.push({ path: `${at}.$mount`, pageId: match[1] });
          continue;
        }
      }
      bad(
        `${at}.$mount`,
        `${at}.$mount must be "routesBase", "navigation", or "href:<pageId>"`,
      );
    } else {
      checkPlainJsonNoMount(propVal, at, bad);
    }
  }
}

function exportSubpathMatches(
  subpath: string,
  exportSubpaths: ReadonlySet<string>,
): boolean {
  if (exportSubpaths.has(subpath)) return true;
  for (const pattern of exportSubpaths) {
    const star = pattern.indexOf('*');
    if (star === -1) continue;
    const prefix = pattern.slice(0, star);
    const suffix = pattern.slice(star + 1);
    if (subpath.startsWith(prefix) && subpath.endsWith(suffix)) {
      return true;
    }
  }
  return false;
}

/** Validate an unknown parsed JSON value as a v1 `SmrtPackageDescriptor`. */
export function validatePackageDescriptor(
  input: unknown,
  options: ValidatePackageDescriptorOptions = {},
): PackageDescriptorValidationResult {
  const diagnostics: PackageDescriptorDiagnostic[] = [];
  const bad = (path: string, message: string) =>
    diagnostics.push({ path, message });

  if (!isRecord(input)) {
    bad('', 'smrt-package.json must be a JSON object');
    return {
      ok: false,
      errors: diagnostics.map((d) => d.message),
      diagnostics,
    };
  }

  const allowedTopKeys = new Set([
    '$schema',
    '$comment',
    'descriptorVersion',
    'package',
    'requires',
    'permissions',
    'ui',
    'pages',
    'dock',
    'assistantTools',
    'webmcp',
    'config',
    'extensions',
    'presets',
    'defaultPreset',
  ]);
  for (const key of Object.keys(input)) {
    if (!allowedTopKeys.has(key)) {
      bad(key, `Unknown top-level property "${key}"`);
    }
  }

  if (input.$schema !== undefined && typeof input.$schema !== 'string') {
    bad('$schema', '$schema must be a string');
  }
  if (input.$comment !== undefined && typeof input.$comment !== 'string') {
    bad('$comment', '$comment must be a string');
  }
  if (input.descriptorVersion !== 1) {
    bad('descriptorVersion', 'descriptorVersion must be 1');
  }
  if (
    typeof input.package !== 'string' ||
    !PACKAGE_NAME_RE.test(input.package)
  ) {
    bad('package', 'package must be a scoped npm package name (@scope/name)');
  } else if (
    options.expectedPackageName &&
    input.package !== options.expectedPackageName
  ) {
    bad(
      'package',
      `descriptor package "${input.package}" does not match package.json name "${options.expectedPackageName}"`,
    );
  }

  const pkgName = typeof input.package === 'string' ? input.package : '';
  const exportSubpaths = options.exportSubpaths
    ? new Set(options.exportSubpaths)
    : null;
  const manifestObjects = options.manifestObjects
    ? new Set(options.manifestObjects)
    : null;
  const knowledgeIntents = options.knowledgeIntents
    ? new Set(options.knowledgeIntents)
    : null;

  const checkExportRef = (ref: unknown, at: string) => {
    if (typeof ref !== 'string') {
      bad(at, `${at} must be an export reference (<subpath>#<exportName>)`);
      return;
    }
    const match = EXPORT_REF_RE.exec(ref);
    if (!match) {
      bad(
        at,
        `${at} ("${ref}") must match <subpath>#<exportName>, e.g. "./svelte#MyPage"`,
      );
      return;
    }
    const [, subpath] = match;
    if (exportSubpaths && !exportSubpathMatches(subpath, exportSubpaths)) {
      bad(
        at,
        `${at} references subpath "${subpath}", which is not exported in package.json#exports`,
      );
    }
  };

  if (input.requires !== undefined) {
    if (!isRecord(input.requires)) {
      bad('requires', 'requires must be an object');
    } else {
      for (const key of Object.keys(input.requires)) {
        if (key !== 'smrt' && key !== 'packages') {
          bad(`requires.${key}`, `Unknown property "requires.${key}"`);
        }
      }
      if (
        input.requires.smrt !== undefined &&
        (typeof input.requires.smrt !== 'string' || !input.requires.smrt.trim())
      ) {
        bad('requires.smrt', 'requires.smrt must be a non-empty semver range');
      }
      if (input.requires.packages !== undefined) {
        checkUniqueStrings(
          input.requires.packages,
          'requires.packages',
          PACKAGE_NAME_RE,
          'scoped package name',
          bad,
        );
      }
    }
  }

  if (input.permissions !== undefined) {
    if (!Array.isArray(input.permissions)) {
      bad('permissions', 'permissions must be an array');
    } else {
      const slugs = new Set<string>();
      input.permissions.forEach((perm, index) => {
        const at = `permissions[${index}]`;
        if (!isRecord(perm)) {
          bad(at, `${at} must be an object`);
          return;
        }
        for (const key of Object.keys(perm)) {
          if (
            ![
              'slug',
              'name',
              'description',
              'category',
              'defaultRoles',
            ].includes(key)
          ) {
            bad(`${at}.${key}`, `Unknown property "${at}.${key}"`);
          }
        }
        if (
          typeof perm.slug !== 'string' ||
          !PERMISSION_SLUG_RE.test(perm.slug)
        ) {
          bad(`${at}.slug`, `${at}.slug must be a valid permission slug`);
        } else if (slugs.has(perm.slug)) {
          bad(`${at}.slug`, `Duplicate permission slug "${perm.slug}"`);
        } else {
          slugs.add(perm.slug);
        }
        if (typeof perm.name !== 'string' || perm.name.trim().length === 0) {
          bad(`${at}.name`, `${at}.name must be a non-empty string`);
        }
        if (
          perm.description !== undefined &&
          typeof perm.description !== 'string'
        ) {
          bad(`${at}.description`, `${at}.description must be a string`);
        }
        if (perm.category !== undefined && typeof perm.category !== 'string') {
          bad(`${at}.category`, `${at}.category must be a string`);
        }
        if (!Array.isArray(perm.defaultRoles)) {
          bad(`${at}.defaultRoles`, `${at}.defaultRoles must be an array`);
        } else {
          const roles = new Set<string>();
          perm.defaultRoles.forEach((role, rIdx) => {
            if (typeof role !== 'string' || !DEFAULT_ROLES.has(role)) {
              bad(
                `${at}.defaultRoles[${rIdx}]`,
                `${at}.defaultRoles[${rIdx}] must be owner, admin, member, or viewer`,
              );
            } else if (roles.has(role)) {
              bad(
                `${at}.defaultRoles[${rIdx}]`,
                `Duplicate role "${role}" in ${at}.defaultRoles`,
              );
            } else {
              roles.add(role);
            }
          });
        }
      });
    }
  }

  if (input.ui !== undefined) {
    if (!isRecord(input.ui)) {
      bad('ui', 'ui must be an object');
    } else {
      for (const key of Object.keys(input.ui)) {
        if (key !== 'register')
          bad(`ui.${key}`, `Unknown property "ui.${key}"`);
      }
      if (input.ui.register !== undefined) {
        const subpaths = checkUniqueStrings(
          input.ui.register,
          'ui.register',
          SUBPATH_RE,
          'exports subpath',
          bad,
        );
        if (exportSubpaths) {
          subpaths.forEach((subpath, idx) => {
            if (!exportSubpathMatches(subpath, exportSubpaths)) {
              bad(
                `ui.register[${idx}]`,
                `ui.register[${idx}] ("${subpath}") is not exported in package.json#exports`,
              );
            }
          });
        }
      }
    }
  }

  const pageIds = new Set<string>();
  const hrefTargets: Array<{ path: string; pageId: string }> = [];
  if (input.pages !== undefined) {
    if (!Array.isArray(input.pages)) {
      bad('pages', 'pages must be an array');
    } else {
      input.pages.forEach((page, index) => {
        const at = `pages[${index}]`;
        if (!isRecord(page)) {
          bad(at, `${at} must be an object`);
          return;
        }
        const allowed = new Set([
          'id',
          'title',
          'description',
          'path',
          'component',
          'load',
          'actions',
          'permissions',
          'routes',
          'packages',
          'props',
          'nav',
          'render',
        ]);
        for (const key of Object.keys(page)) {
          if (!allowed.has(key))
            bad(`${at}.${key}`, `Unknown property "${at}.${key}"`);
        }
        if (typeof page.id !== 'string' || !DESCRIPTOR_ID_RE.test(page.id)) {
          bad(
            `${at}.id`,
            `${at}.id must be a dotted identifier (e.g. pkg.page)`,
          );
        } else if (pageIds.has(page.id)) {
          bad(`${at}.id`, `Duplicate page id "${page.id}"`);
        } else {
          pageIds.add(page.id);
        }
        if (typeof page.title !== 'string' || page.title.trim().length === 0) {
          bad(`${at}.title`, `${at}.title must be a non-empty string`);
        }
        if (
          page.description !== undefined &&
          typeof page.description !== 'string'
        ) {
          bad(`${at}.description`, `${at}.description must be a string`);
        }
        if (typeof page.path !== 'string' || !MOUNT_PATH_RE.test(page.path)) {
          bad(
            `${at}.path`,
            `${at}.path must be an absolute route path using static or [param] segments`,
          );
        }
        checkExportRef(page.component, `${at}.component`);
        if (page.load !== undefined) checkExportRef(page.load, `${at}.load`);
        if (page.actions !== undefined) {
          checkExportRef(page.actions, `${at}.actions`);
        }
        checkUniqueStrings(
          page.permissions,
          `${at}.permissions`,
          PERMISSION_SLUG_RE,
          'permission slug',
          bad,
        );
        if (page.routes !== undefined) {
          const routes = checkUniqueStrings(
            page.routes,
            `${at}.routes`,
            QUALIFIED_OBJECT_RE,
            'provider-qualified object (@scope/pkg:Model)',
            bad,
          );
          if (manifestObjects && pkgName) {
            routes.forEach((ref, rIdx) => {
              if (
                ref.startsWith(`${pkgName}:`) &&
                !manifestObjects.has(ref) &&
                !manifestObjects.has(ref.slice(pkgName.length + 1))
              ) {
                bad(
                  `${at}.routes[${rIdx}]`,
                  `${at}.routes[${rIdx}] ("${ref}") does not exist in ${pkgName} manifest`,
                );
              }
            });
          }
        }
        if (page.packages !== undefined) {
          checkUniqueStrings(
            page.packages,
            `${at}.packages`,
            PACKAGE_NAME_RE,
            'scoped package name',
            bad,
          );
        }
        if (page.props !== undefined) {
          checkProps(page.props, `${at}.props`, hrefTargets, bad);
        }
        if (page.nav !== undefined && page.nav !== false) {
          if (!isRecord(page.nav)) {
            bad(`${at}.nav`, `${at}.nav must be false or a navigation object`);
          } else {
            for (const key of Object.keys(page.nav)) {
              if (
                !['label', 'description', 'icon', 'order', 'group'].includes(
                  key,
                )
              ) {
                bad(`${at}.nav.${key}`, `Unknown property "${at}.nav.${key}"`);
              }
            }
            if (
              typeof page.nav.label !== 'string' ||
              page.nav.label.trim().length === 0
            ) {
              bad(
                `${at}.nav.label`,
                `${at}.nav.label must be a non-empty string`,
              );
            }
            for (const k of ['description', 'icon', 'group'] as const) {
              if (
                page.nav[k] !== undefined &&
                typeof page.nav[k] !== 'string'
              ) {
                bad(`${at}.nav.${k}`, `${at}.nav.${k} must be a string`);
              }
            }
            if (
              page.nav.order !== undefined &&
              (typeof page.nav.order !== 'number' ||
                !Number.isInteger(page.nav.order))
            ) {
              bad(`${at}.nav.order`, `${at}.nav.order must be an integer`);
            }
          }
        }
        if (page.render !== undefined) {
          if (!isRecord(page.render)) {
            bad(`${at}.render`, `${at}.render must be an object`);
          } else {
            for (const key of Object.keys(page.render)) {
              if (key !== 'ssr' && key !== 'csr') {
                bad(
                  `${at}.render.${key}`,
                  `Unknown property "${at}.render.${key}"`,
                );
              }
            }
            for (const k of ['ssr', 'csr'] as const) {
              if (
                page.render[k] !== undefined &&
                typeof page.render[k] !== 'boolean'
              ) {
                bad(`${at}.render.${k}`, `${at}.render.${k} must be a boolean`);
              }
            }
          }
        }
      });
    }
  }

  const dockIds = new Set<string>();
  if (input.dock !== undefined) {
    if (!Array.isArray(input.dock)) {
      bad('dock', 'dock must be an array');
    } else {
      input.dock.forEach((tool, index) => {
        const at = `dock[${index}]`;
        if (!isRecord(tool)) {
          bad(at, `${at} must be an object`);
          return;
        }
        for (const key of Object.keys(tool)) {
          if (
            ![
              'id',
              'label',
              'component',
              'permissions',
              'props',
              'order',
            ].includes(key)
          ) {
            bad(`${at}.${key}`, `Unknown property "${at}.${key}"`);
          }
        }
        if (typeof tool.id !== 'string' || !DESCRIPTOR_ID_RE.test(tool.id)) {
          bad(`${at}.id`, `${at}.id must be a dotted identifier`);
        } else if (dockIds.has(tool.id)) {
          bad(`${at}.id`, `Duplicate dock tool id "${tool.id}"`);
        } else {
          dockIds.add(tool.id);
        }
        if (typeof tool.label !== 'string' || tool.label.trim().length === 0) {
          bad(`${at}.label`, `${at}.label must be a non-empty string`);
        }
        checkExportRef(tool.component, `${at}.component`);
        checkUniqueStrings(
          tool.permissions,
          `${at}.permissions`,
          PERMISSION_SLUG_RE,
          'permission slug',
          bad,
        );
        if (tool.props !== undefined) {
          checkProps(tool.props, `${at}.props`, hrefTargets, bad);
        }
        if (
          tool.order !== undefined &&
          (typeof tool.order !== 'number' || !Number.isInteger(tool.order))
        ) {
          bad(`${at}.order`, `${at}.order must be an integer`);
        }
      });
    }
  }

  for (const target of hrefTargets) {
    if (!pageIds.has(target.pageId)) {
      bad(
        target.path,
        `${target.path} targets unknown page id "${target.pageId}" (must be declared in pages[])`,
      );
    }
  }

  const assistantToolSlugs = new Set<string>();
  if (input.assistantTools !== undefined) {
    if (!Array.isArray(input.assistantTools)) {
      bad('assistantTools', 'assistantTools must be an array');
    } else {
      input.assistantTools.forEach((item, index) => {
        const at = `assistantTools[${index}]`;
        if (!isRecord(item)) {
          bad(at, `${at} must be an object`);
          return;
        }
        for (const key of Object.keys(item)) {
          if (key !== 'tool' && key !== 'reason') {
            bad(`${at}.${key}`, `Unknown property "${at}.${key}"`);
          }
        }
        if (
          typeof item.tool !== 'string' ||
          !PERMISSION_SLUG_RE.test(item.tool)
        ) {
          bad(`${at}.tool`, `${at}.tool must be a valid permission slug`);
        } else if (assistantToolSlugs.has(item.tool)) {
          bad(`${at}.tool`, `Duplicate assistantTool "${item.tool}"`);
        } else {
          assistantToolSlugs.add(item.tool);
        }
        if (
          typeof item.reason !== 'string' ||
          item.reason.trim().length === 0
        ) {
          bad(`${at}.reason`, `${at}.reason must be a non-empty string`);
        }
      });
    }
  }

  if (input.webmcp !== undefined) {
    if (!isRecord(input.webmcp)) {
      bad('webmcp', 'webmcp must be an object');
    } else {
      for (const key of Object.keys(input.webmcp)) {
        if (key !== 'intents') {
          bad(`webmcp.${key}`, `Unknown property "webmcp.${key}"`);
        }
      }
      if (input.webmcp.intents !== undefined) {
        const intents = checkUniqueStrings(
          input.webmcp.intents,
          'webmcp.intents',
          null,
          'intent id',
          bad,
        );
        if (knowledgeIntents) {
          intents.forEach((id, idx) => {
            if (!knowledgeIntents.has(id)) {
              bad(
                `webmcp.intents[${idx}]`,
                `webmcp.intents[${idx}] ("${id}") is not declared in smrt-knowledge.json agentSurface.intents`,
              );
            }
          });
        }
      }
    }
  }

  if (input.config !== undefined) {
    if (!isRecord(input.config)) {
      bad('config', 'config must be an object');
    } else {
      for (const key of Object.keys(input.config)) {
        if (key !== 'key' && key !== 'defaults') {
          bad(`config.${key}`, `Unknown property "config.${key}"`);
        }
      }
      if (
        typeof input.config.key !== 'string' ||
        !KEY_NAME_RE.test(input.config.key)
      ) {
        bad('config.key', 'config.key must match ^[a-z][a-z0-9-]*$');
      }
      if (
        input.config.defaults !== undefined &&
        !isRecord(input.config.defaults)
      ) {
        bad('config.defaults', 'config.defaults must be an object');
      }
    }
  }

  if (input.extensions !== undefined) {
    if (!Array.isArray(input.extensions)) {
      bad('extensions', 'extensions must be an array');
    } else {
      input.extensions.forEach((ext, index) => {
        const at = `extensions[${index}]`;
        if (!isRecord(ext)) {
          bad(at, `${at} must be an object`);
          return;
        }
        for (const key of Object.keys(ext)) {
          if (!['model', 'strategies', 'description'].includes(key)) {
            bad(`${at}.${key}`, `Unknown property "${at}.${key}"`);
          }
        }
        if (
          typeof ext.model !== 'string' ||
          !QUALIFIED_OBJECT_RE.test(ext.model)
        ) {
          bad(
            `${at}.model`,
            `${at}.model must be a provider-qualified object (@scope/pkg:Model)`,
          );
        } else if (
          manifestObjects &&
          typeof input.package === 'string' &&
          ext.model.startsWith(`${input.package}:`) &&
          !manifestObjects.has(ext.model) &&
          !manifestObjects.has(ext.model.slice(input.package.length + 1))
        ) {
          bad(
            `${at}.model`,
            `${at}.model ("${ext.model}") does not exist in ${input.package} manifest`,
          );
        }
        if (!Array.isArray(ext.strategies) || ext.strategies.length === 0) {
          bad(
            `${at}.strategies`,
            `${at}.strategies must be a non-empty array of "sti" | "reference"`,
          );
        } else {
          const seen = new Set<string>();
          ext.strategies.forEach((s, sIdx) => {
            if (typeof s !== 'string' || !EXTENSION_STRATEGIES.has(s)) {
              bad(
                `${at}.strategies[${sIdx}]`,
                `${at}.strategies[${sIdx}] must be "sti" or "reference"`,
              );
            } else if (seen.has(s)) {
              bad(
                `${at}.strategies[${sIdx}]`,
                `Duplicate strategy "${s}" in ${at}.strategies`,
              );
            } else {
              seen.add(s);
            }
          });
        }
        if (
          ext.description !== undefined &&
          typeof ext.description !== 'string'
        ) {
          bad(`${at}.description`, `${at}.description must be a string`);
        }
      });
    }
  }

  const presetNames = new Set<string>();
  if (!isRecord(input.presets) || Object.keys(input.presets).length === 0) {
    bad('presets', 'presets must be a non-empty object');
  } else {
    for (const [presetName, preset] of Object.entries(input.presets)) {
      const at = `presets.${presetName}`;
      if (!KEY_NAME_RE.test(presetName)) {
        bad(at, `Preset key "${presetName}" must match ^[a-z][a-z0-9-]*$`);
      } else {
        presetNames.add(presetName);
      }
      if (!isRecord(preset)) {
        bad(at, `${at} must be an object`);
        continue;
      }
      for (const key of Object.keys(preset)) {
        if (
          ![
            'description',
            'pages',
            'dock',
            'routes',
            'packages',
            'assistantTools',
            'config',
          ].includes(key)
        ) {
          bad(`${at}.${key}`, `Unknown property "${at}.${key}"`);
        }
      }
      if (
        typeof preset.description !== 'string' ||
        preset.description.trim().length === 0
      ) {
        bad(
          `${at}.description`,
          `${at}.description must be a non-empty string`,
        );
      }
      const presetPages = checkUniqueStrings(
        preset.pages,
        `${at}.pages`,
        DESCRIPTOR_ID_RE,
        'page id',
        bad,
      );
      presetPages.forEach((id, pIdx) => {
        if (!pageIds.has(id)) {
          bad(
            `${at}.pages[${pIdx}]`,
            `${at}.pages[${pIdx}] references unknown page "${id}"`,
          );
        }
      });
      if (preset.dock !== undefined) {
        const presetDock = checkUniqueStrings(
          preset.dock,
          `${at}.dock`,
          DESCRIPTOR_ID_RE,
          'dock tool id',
          bad,
        );
        presetDock.forEach((id, dIdx) => {
          if (!dockIds.has(id)) {
            bad(
              `${at}.dock[${dIdx}]`,
              `${at}.dock[${dIdx}] references unknown dock tool "${id}"`,
            );
          }
        });
      }
      if (preset.routes !== undefined) {
        const extraRoutes = checkUniqueStrings(
          preset.routes,
          `${at}.routes`,
          QUALIFIED_OBJECT_RE,
          'provider-qualified object',
          bad,
        );
        if (manifestObjects && pkgName) {
          extraRoutes.forEach((ref, rIdx) => {
            if (
              ref.startsWith(`${pkgName}:`) &&
              !manifestObjects.has(ref) &&
              !manifestObjects.has(ref.slice(pkgName.length + 1))
            ) {
              bad(
                `${at}.routes[${rIdx}]`,
                `${at}.routes[${rIdx}] ("${ref}") does not exist in ${pkgName} manifest`,
              );
            }
          });
        }
      }
      if (preset.packages !== undefined) {
        checkUniqueStrings(
          preset.packages,
          `${at}.packages`,
          PACKAGE_NAME_RE,
          'scoped package name',
          bad,
        );
      }
      if (preset.assistantTools !== undefined) {
        const tools = checkUniqueStrings(
          preset.assistantTools,
          `${at}.assistantTools`,
          PERMISSION_SLUG_RE,
          'permission slug',
          bad,
        );
        tools.forEach((slug, tIdx) => {
          if (!assistantToolSlugs.has(slug)) {
            bad(
              `${at}.assistantTools[${tIdx}]`,
              `${at}.assistantTools[${tIdx}] ("${slug}") must be declared in top-level assistantTools[]`,
            );
          }
        });
      }
      if (preset.config !== undefined && !isRecord(preset.config)) {
        bad(`${at}.config`, `${at}.config must be an object`);
      }
    }
  }

  if (
    typeof input.defaultPreset !== 'string' ||
    !KEY_NAME_RE.test(input.defaultPreset)
  ) {
    bad('defaultPreset', 'defaultPreset must match ^[a-z][a-z0-9-]*$');
  } else if (presetNames.size > 0 && !presetNames.has(input.defaultPreset)) {
    bad(
      'defaultPreset',
      `defaultPreset "${input.defaultPreset}" does not exist in presets`,
    );
  }

  if (diagnostics.length > 0) {
    return {
      ok: false,
      errors: diagnostics.map((d) =>
        d.path ? `${d.path}: ${d.message}` : d.message,
      ),
      diagnostics,
    };
  }

  return {
    ok: true,
    descriptor: structuredClone(input) as unknown as SmrtPackageDescriptor,
    diagnostics: [],
  };
}

function parseSemver(version: string): [number, number, number] | null {
  const cleaned = version.trim().replace(/^v/, '').split(/[-+]/)[0] ?? '';
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(cleaned);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareSemver(
  a: [number, number, number],
  b: [number, number, number],
): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/**
 * Check whether an installed `smrt-core` version satisfies a simple semver
 * range (`>=x.y.z`, `^x.y.z`, `~x.y.z`, `=x.y.z`, `<x.y.z`, `<=x.y.z`, or
 * space-separated comparators). Returns `true` for unparseable/workspace dev
 * versions (`0.0.0`) so workspace development does not emit false positives.
 */
export function satisfiesCoreSemverRange(
  coreVersion: string,
  range: string,
): boolean {
  const actual = parseSemver(coreVersion);
  if (!actual || coreVersion === '0.0.0') return true;
  const tokens = range.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;

  for (const token of tokens) {
    if (token === '*') continue;
    const caret = /^\^(\d+\.\d+\.\d+)$/.exec(token);
    if (caret) {
      const min = parseSemver(caret[1]);
      if (!min) continue;
      const upper: [number, number, number] =
        min[0] > 0
          ? [min[0] + 1, 0, 0]
          : min[1] > 0
            ? [0, min[1] + 1, 0]
            : [0, 0, min[2] + 1];
      if (compareSemver(actual, min) < 0 || compareSemver(actual, upper) >= 0) {
        return false;
      }
      continue;
    }
    const tilde = /^~(\d+\.\d+\.\d+)$/.exec(token);
    if (tilde) {
      const min = parseSemver(tilde[1]);
      if (!min) continue;
      const upper: [number, number, number] = [min[0], min[1] + 1, 0];
      if (compareSemver(actual, min) < 0 || compareSemver(actual, upper) >= 0) {
        return false;
      }
      continue;
    }
    const cmp = /^(>=|<=|>|<|=)?(\d+\.\d+\.\d+)$/.exec(token);
    if (cmp) {
      const op = cmp[1] ?? '=';
      const target = parseSemver(cmp[2]);
      if (!target) continue;
      const c = compareSemver(actual, target);
      if (op === '>=' && c < 0) return false;
      if (op === '<=' && c > 0) return false;
      if (op === '>' && c <= 0) return false;
      if (op === '<' && c >= 0) return false;
      if (op === '=' && c !== 0) return false;
    }
  }
  return true;
}
