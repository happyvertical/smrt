import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateDevPlaneRoute as generateDevPlaneRouteInto } from './dev-plane-route.js';
import { RouteFilePlan } from './generated-route-files.js';
import { AUTO_GENERATED_ROUTE_HEADER } from './route-header.js';
import type { SvelteKitOptions } from './sveltekit-generator.js';

/** Plan the route, then check and commit the plan as the generator does. */
function generateDevPlaneRoute(
  projectRoot: string,
  options: SvelteKitOptions,
): boolean {
  const plan = new RouteFilePlan();
  const planned = generateDevPlaneRouteInto(projectRoot, options, plan);
  plan.preflight();
  plan.commit();
  return planned;
}

// Writes are asserted by destination path.
vi.mock(
  '../consumer-plugin/artifact-publication.js',
  () => import('./__tests__/in-place-artifact-publication.js'),
);

vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  return {
    ...actual,
    existsSync: vi.fn(),
    mkdirSync: vi.fn(),
    writeFileSync: vi.fn(),
  };
});
// Template-shape tests only; real consumer resolution of the import-only
// dev-plane subpath is exercised in dev-plane-route-resolution.test.ts (#3913).
vi.mock('./consumer-import.js', () => ({
  consumerResolvesImport: (_projectRoot: string, specifier: string) =>
    specifier === '@happyvertical/smrt-dev-mcp/dev-plane',
}));

const base: SvelteKitOptions = {
  enabled: true,
  routesDir: 'src/routes/api',
  objectsDir: 'src/lib/objects',
};

describe('generateDevPlaneRoute (#2782)', () => {
  beforeEach(() => {
    vi.mocked(writeFileSync).mockReset();
    vi.mocked(existsSync).mockReturnValue(false);
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('is opt-in and writes nothing by default', () => {
    expect(generateDevPlaneRoute('/consumer', base)).toBe(false);
    expect(
      generateDevPlaneRoute('/consumer', {
        ...base,
        devPlaneRoute: { enabled: false },
      }),
    ).toBe(false);
    expect(writeFileSync).not.toHaveBeenCalled();
  });

  it('emits a dev-only, token-gated catch-all route importing the dev-plane', () => {
    expect(
      generateDevPlaneRoute('/consumer', {
        ...base,
        devPlaneRoute: { enabled: true },
      }),
    ).toBe(true);
    expect(mkdirSync).toHaveBeenCalled();
    const [path, content] = vi.mocked(writeFileSync).mock.calls[0] as [
      string,
      string,
    ];
    expect(path).toBe('/consumer/src/routes/api/_dev/[...tool]/+server.ts');
    expect(content.startsWith(AUTO_GENERATED_ROUTE_HEADER)).toBe(true);
    expect(content).toContain("import { dev } from '$app/env'");
    expect(content).toContain("from '@happyvertical/smrt-dev-mcp/dev-plane'");
    expect(content).toContain("from '#lib/server/smrt.js'");
    // #3416: the app's config module is resolved through the runtime
    // accessor, after the generated registration.
    expect(content).toContain("import '#lib/server/smrt-register.js';");
    expect(content).toContain(
      'const { getSmrtConfig } = createGeneratedCollectionAccess(',
    );
    expect(content).toContain('SMRT_DEV_MCP_TOKEN');
    expect(content).toContain('if (!dev) throw error(404');
    expect(content).toContain('export const GET = handle');
    expect(content).toContain('export const POST = handle');
  });

  it('honours a custom config path and file name', () => {
    generateDevPlaneRoute('/consumer', {
      ...base,
      devPlaneRoute: { enabled: true },
      configPath: 'src/lib/server/infra',
      configFileName: 'smrt-config.ts',
    });
    const [, content] = vi.mocked(writeFileSync).mock.calls[0] as [
      string,
      string,
    ];
    expect(content).toContain("from '#lib/server/infra/smrt-config.js'");
  });
});
