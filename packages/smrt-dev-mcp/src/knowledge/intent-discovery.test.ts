import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PACKAGED_INTENT_INDEX } from '../tools/intent-index.js';
import { buildArchitectureContext, buildContext } from './index.js';
import { discoverIntents } from './intent-discovery.js';

const idea =
  "In this SMRT application I need to parse a supplier's .xlsx file locally and, in a separate step, apply it as an application import and capture proof of what was applied. What supported SDK adapter and SMRT import operation should I reuse?";
const repoIndex = fileURLToPath(
  new URL('../../../../docs/knowledge/intents/index.md', import.meta.url),
);
const owner = '@happyvertical/smrt-spreadsheets';
let sandbox: string;
let rootDir: string;
let packageRoot: string;
let localIndex: string;

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), 'smrt-intent-discovery-'));
  rootDir = join(sandbox, 'app');
  packageRoot = join(sandbox, 'dev-mcp');
  localIndex = join(rootDir, '.agents/smrt-knowledge/intents/index.md');
  writeFile(join(rootDir, 'package.json'), '{"name":"fixture"}');
  writeFile(
    join(packageRoot, 'package.json'),
    '{"name":"@happyvertical/smrt-dev-mcp","version":"0.78.11"}',
  );
  writeFile(
    join(packageRoot, PACKAGED_INTENT_INDEX),
    readFileSync(repoIndex, 'utf8'),
  );
});

afterEach(() => {
  rmSync(sandbox, { force: true, recursive: true });
});

describe('offline architecture intent discovery', () => {
  it('finds the advertised workbook import in the packed full index', () => {
    const hits = discoverIntents({
      rootDir,
      query: idea,
      packages: [],
      packageRoot,
    });
    const workbook = hits.find(
      ({ intentPage }) => intentPage === '/intents/workbook-import.md',
    );
    expect(workbook?.entryPoint).toContain(
      '@happyvertical/smrt-spreadsheets/import',
    );
    expect(workbook?.entryPoint).toContain('runImport');
    expect(workbook?.homePackages).toContainEqual({
      name: owner,
      installation: 'not-installed',
    });
    expect(workbook).toMatchObject({
      exposure: 'unchecked',
      provenance: {
        source: 'packaged-index',
        release: '@happyvertical/smrt-dev-mcp@0.78.11',
        contentHash: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      },
    });
  });

  it('overlays matching local rows once and still finds other released rows', () => {
    const catalog = readFileSync(repoIndex, 'utf8');
    const local = catalog
      .split('\n')
      .filter(
        (line) =>
          !line.startsWith('|') || /^\| (?:[- ]|Intent|Workbook)/.test(line),
      )
      .join('\n')
      .replace('runImport', 'localImport');
    writeFile(localIndex, local);
    const hits = discoverIntents({
      rootDir,
      query: `${idea} and add background work and retries`,
      packages: [
        { name: owner, version: '0.78.5', isInstalledDependency: true },
      ],
      packageRoot,
    });
    const workbook = hits.filter(
      ({ intentPage }) => intentPage === '/intents/workbook-import.md',
    );
    expect(workbook).toHaveLength(1);
    expect(workbook[0].entryPoint).toContain('localImport');
    expect(workbook[0].provenance.source).toBe('project-bundle');
    expect(workbook[0].homePackages).toContainEqual({
      name: owner,
      installation: 'installed',
      version: '0.78.5',
    });
    expect(hits).toContainEqual(
      expect.objectContaining({
        intentPage: '/intents/background-work.md',
        provenance: expect.objectContaining({ source: 'packaged-index' }),
      }),
    );
  });

  it('skips an unreadable index or an escaping local bundle symlink', () => {
    writeFile(localIndex, 'invalid');
    const lookup = () =>
      discoverIntents({ rootDir, query: idea, packages: [], packageRoot });
    expect(lookup()[0]?.provenance.source).toBe('packaged-index');
    rmSync(localIndex);
    symlinkSync(join(packageRoot, PACKAGED_INTENT_INDEX), localIndex);
    expect(lookup()[0]?.provenance.source).toBe('packaged-index');
    expect(
      discoverIntents({
        rootDir,
        query: 'Etruscan pottery',
        packages: [],
        packageRoot,
      }),
    ).toEqual([]);
  });

  it('keeps project catalog, package focus and installed scopes distinct', async () => {
    const catalog = await buildArchitectureContext({ rootDir, package: owner });
    expect(catalog.intentMatches.map(({ intentPage }) => intentPage)).toContain(
      '/intents/workbook-import.md',
    );
    const installed = await buildArchitectureContext({
      rootDir,
      idea,
      scope: 'installed',
    });
    expect(installed.intentMatches).toEqual([]);
  });

  it('shares evidence in the MCP and CLI architecture result and prompt bundle', async () => {
    const result = await buildContext({ task: 'architecture', rootDir, idea });
    expect(result.task).toBe('architecture');
    if (result.task !== 'architecture') return;
    expect(result.intentMatches).toContainEqual(
      expect.objectContaining({ intentPage: '/intents/workbook-import.md' }),
    );
    expect(result.promptBundle.contextMarkdown).toContain(
      'Runtime exposure: unchecked.',
    );
    expect(result.promptBundle.contextMarkdown).toContain('runImport');
    expect(result.selectedPackages.map(({ name }) => name)).not.toContain(
      owner,
    );
  });
});
