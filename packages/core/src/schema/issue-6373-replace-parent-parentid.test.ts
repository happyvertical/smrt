/**
 * #6373: a `replaceParent` subclass shares its ancestor's table, so it keeps
 * the ancestor's `parentId` declaration (constraint engines, description) on
 * both the build (manifest) side and the registry side, and the two agree.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadExternalManifestSync } from '../manifest/manifest-loader.js';
import { ObjectRegistry } from '../registry.js';
import { ManifestGenerator } from '../scanner/manifest-generator.js';
import type {
  SmartObjectDefinition,
  SmartObjectManifest,
} from '../scanner/types.js';
import { snapshotObjectRegistryState } from '../test-utils.js';

const CORE = '@happyvertical/smrt-core';
const UP = '@fixture/p6373-projects';
const APP = '@fixture/p6373-work';
const UP_KEY = `${UP}:Project`;
const APP_KEY = `${APP}:Project`;
const HIER_KEY = `${CORE}:SmrtHierarchical`;

const ENGINES = ['postgres', 'sqlite'];

function upstream(): SmartObjectDefinition {
  return {
    name: 'project',
    collection: 'projects',
    className: 'Project',
    qualifiedName: UP_KEY,
    packageName: UP,
    extends: 'SmrtHierarchical',
    filePath: 'src/project.ts',
    fields: {
      title: { type: 'text', _meta: {} },
      parentId: {
        type: 'foreignKey',
        related: 'Project',
        description: 'Parent project',
        _meta: {
          constraint: { engines: ENGINES },
          nullable: true,
          __statedOptions: ['nullable', 'constraint', 'description'],
        },
      },
    },
    methods: {},
    decoratorConfig: {},
  } as unknown as SmartObjectDefinition;
}

function replacement(): SmartObjectDefinition {
  return {
    name: 'project',
    collection: 'projects',
    className: 'Project',
    qualifiedName: APP_KEY,
    packageName: APP,
    extends: 'Project',
    extendsQualified: UP_KEY,
    filePath: 'src/work-project.ts',
    fields: { workflow: { type: 'text', _meta: {} } },
    methods: {},
    decoratorConfig: { replaceParent: true },
  } as unknown as SmartObjectDefinition;
}

function coreHierarchical(): SmartObjectDefinition {
  const core = loadExternalManifestSync(CORE) as SmartObjectManifest | null;
  const entry = core?.objects?.[HIER_KEY];
  if (!entry) throw new Error('core manifest has no SmrtHierarchical entry');
  return structuredClone(entry);
}

function manifest(): SmartObjectManifest {
  return {
    version: '1',
    timestamp: 0,
    packageName: APP,
    smrtDependencies: [CORE, UP],
    objects: {
      [HIER_KEY]: coreHierarchical(),
      [UP_KEY]: upstream(),
      [APP_KEY]: replacement(),
    },
  } as unknown as SmartObjectManifest;
}

const view = (field: unknown) => {
  // Registry fields mirror options under `_meta`; manifest fields carry them.
  const f = field as {
    constraint?: unknown;
    description?: unknown;
    _meta?: { constraint?: unknown };
  };
  return {
    constraint: f.constraint ?? f._meta?.constraint,
    description: f.description,
  };
};
const EXPECTED = {
  constraint: { engines: ENGINES },
  description: 'Parent project',
};

describe('#6373 replaceParent subclass keeps the ancestor parentId', () => {
  let restore: () => void;
  beforeEach(() => {
    restore = snapshotObjectRegistryState();
    ObjectRegistry.clear();
  });
  afterEach(() => restore());

  it('build side: the merged manifest keeps constraint and description', () => {
    const m = manifest();
    new ManifestGenerator().mergeInheritedFields(m);
    const parentId = m.objects[APP_KEY].fields.parentId;
    expect(view(parentId)).toEqual(EXPECTED);
    expect(parentId.related).toBe('Project');
  });

  it('registry side: the effective fields keep them, and agree with the build', async () => {
    const built = manifest();
    new ManifestGenerator().mergeInheritedFields(built);
    const unmerged = manifest();
    for (const [key, obj] of Object.entries(unmerged.objects)) {
      const pkg = (obj as SmartObjectDefinition).packageName ?? CORE;
      ObjectRegistry.registerFromManifest(key, obj, pkg);
    }
    const fields = await ObjectRegistry.getAllFields(APP_KEY);
    const registryParentId = fields.get('parentId');
    expect(view(registryParentId)).toEqual(EXPECTED);
    const buildParentId = built.objects[APP_KEY].fields.parentId;
    expect(view(registryParentId)).toEqual(view(buildParentId));
    expect(registryParentId?.related).toBe(buildParentId.related);
  });
});
