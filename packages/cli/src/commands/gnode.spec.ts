/**
 * Gnode Commands Tests
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requireCommandHandler } from '../__tests__/command-handler.js';
import type { CLICommand } from '../cli-generator.js';

// Mock dependencies
const mockResolveTemplate = vi.fn();
const mockLoadTemplate = vi.fn();
const mockGenerate = vi.fn();
const mockCleanupGitTemplate = vi.fn();
const mockDiscoverInstalledTemplates = vi.fn();
const mockScaffoldMcpAppsPackage = vi.fn();
const mockConfigureSmrtConsumerRegistry = vi.fn();
const mockAddMcpAppsRuntime = vi.fn();

vi.mock('./mcp-apps-packaging.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./mcp-apps-packaging.js')>()),
  addMcpAppsRuntime: (...args: any[]) => mockAddMcpAppsRuntime(...args),
  scaffoldMcpAppsPackage: (...args: any[]) =>
    mockScaffoldMcpAppsPackage(...args),
}));

vi.mock('../utils/consumer-registry.js', () => ({
  configureSmrtConsumerRegistry: (...args: any[]) =>
    mockConfigureSmrtConsumerRegistry(...args),
}));

vi.mock('../loaders/index.js', () => ({
  resolveTemplate: (...args: any[]) => mockResolveTemplate(...args),
  loadTemplate: (...args: any[]) => mockLoadTemplate(...args),
  cleanupGitTemplate: (...args: any[]) => mockCleanupGitTemplate(...args),
  discoverInstalledTemplates: (...args: any[]) =>
    mockDiscoverInstalledTemplates(...args),
}));

vi.mock('../utils/generator.js', () => ({
  generate: (...args: any[]) => mockGenerate(...args),
}));

describe('Gnode Commands', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('app:create & app:list-templates', () => {
    it('defines canonical app:create and app:list-templates commands', async () => {
      const { gnodeCommands } = await import('./gnode.js');
      const createCmd = gnodeCommands['app:create'];
      const listCmd = gnodeCommands['app:list-templates'];

      expect(createCmd).toBeDefined();
      expect(createCmd.name).toBe('app:create');
      expect(createCmd.description).toContain('application');
      expect(createCmd.args).toEqual(['name']);

      expect(listCmd).toBeDefined();
      expect(listCmd.name).toBe('app:list-templates');
      expect(listCmd.aliases).toContain('app:ls');
    });

    it('scaffolds an app via app:create without emitting gnode deprecation warning', async () => {
      mockResolveTemplate.mockResolvedValue({
        type: 'npm',
        location: 'sveltekit',
        resolved: '/node_modules/sveltekit',
      });
      mockLoadTemplate.mockResolvedValue({
        name: 'sveltekit',
        description: 'SvelteKit template',
        dependencies: {},
      });
      mockGenerate.mockResolvedValue(undefined);

      const { gnodeCommands } = await import('./gnode.js');
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await requireCommandHandler(gnodeCommands['app:create'])(['my-app'], {});

      expect(mockGenerate).toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
      logSpy.mockRestore();
    });

    it('emits deprecation warning when invoking legacy gnode aliases', async () => {
      mockDiscoverInstalledTemplates.mockResolvedValue([]);
      const { gnodeCommands } = await import('./gnode.js');
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await requireCommandHandler(gnodeCommands['gnode list-templates'])(
        [],
        {},
      );

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('smrt app:list-templates'),
      );
      warnSpy.mockRestore();
      logSpy.mockRestore();
    });

    it('honors kebab-case --output-dir parsed from argv', async () => {
      mockResolveTemplate.mockResolvedValue({
        type: 'npm',
        location: 'sveltekit',
        resolved: '/node_modules/sveltekit',
      });
      mockLoadTemplate.mockResolvedValue({
        name: 'sveltekit',
        description: 'SvelteKit template',
        dependencies: {},
      });
      mockGenerate.mockResolvedValue(undefined);

      const { CLIGenerator, parseCliCommandArgs } = await import(
        '../cli-generator.js'
      );
      const { gnodeCommands } = await import('./gnode.js');
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const parsed = parseCliCommandArgs(
        ['app:create', 'demo', '--output-dir', './apps/demo'],
        [gnodeCommands['app:create']],
        {},
      );
      const cli = new CLIGenerator({ prompt: false, colors: false });
      await cli.executeCommand(
        parsed,
        [],
        ['app:create', 'demo', '--output-dir', './apps/demo'],
      );

      expect(mockGenerate).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ outputDir: './apps/demo' }),
      );
      logSpy.mockRestore();
    });

    it('dispatches app:create and app:ls to scaffolding even when an App model exists', async () => {
      mockDiscoverInstalledTemplates.mockResolvedValue([]);
      const { CLIGenerator } = await import('../cli-generator.js');
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const cli = new CLIGenerator({ prompt: false, colors: false });
      const appModelCreateSpy = vi.fn();
      vi.spyOn(
        cli as unknown as {
          findObjectCommand: (name: string) => Promise<unknown>;
        },
        'findObjectCommand',
      ).mockResolvedValue({
        name: 'app:create',
        description: 'Generated App create',
        args: ['name'],
        handler: appModelCreateSpy,
      });

      await cli.executeCommand(
        { command: 'app:ls', args: [], options: {} },
        [],
        ['app:ls'],
      );

      expect(appModelCreateSpy).not.toHaveBeenCalled();
      expect(mockDiscoverInstalledTemplates).toHaveBeenCalled();
      logSpy.mockRestore();
    });
  });

  describe('gnode create', () => {
    it('should have correct command definition', async () => {
      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode create'];

      expect(command).toBeDefined();
      expect(command.name).toBe('gnode create');
      expect(command.description).toContain('gnode');
      expect(command.args).toEqual(['name']);
      expect(command.options).toHaveProperty('template');
      expect(command.options).toHaveProperty('output-dir');
    });

    it('should throw error if name is missing', async () => {
      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode create'];

      await expect(requireCommandHandler(command)([], {})).rejects.toThrow(
        /name is required/,
      );
    });

    it('should use default template if not specified', async () => {
      mockResolveTemplate.mockResolvedValue({
        type: 'npm',
        location: 'sveltekit',
        resolved: '/node_modules/sveltekit',
      });
      mockLoadTemplate.mockResolvedValue({
        name: 'SvelteKit',
        description: 'SvelteKit template',
        dependencies: {},
      });
      mockGenerate.mockResolvedValue(undefined);

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode create'];

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await requireCommandHandler(command)(['my-gnode'], {});

      expect(mockResolveTemplate).toHaveBeenCalledWith('sveltekit');

      consoleSpy.mockRestore();
    });

    it('should use specified template', async () => {
      mockResolveTemplate.mockResolvedValue({
        type: 'git',
        location: 'github:user/repo',
        resolved: 'github:user/repo',
      });
      mockLoadTemplate.mockResolvedValue({
        name: 'Custom Template',
        description: 'From git',
        dependencies: {},
      });
      mockGenerate.mockResolvedValue(undefined);

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode create'];

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await requireCommandHandler(command)(['my-gnode'], {
        template: 'github:user/repo',
      });

      expect(mockResolveTemplate).toHaveBeenCalledWith('github:user/repo');

      consoleSpy.mockRestore();
    });

    it('adds portable MCP Apps metadata only when opted in', async () => {
      mockResolveTemplate.mockResolvedValue({
        type: 'npm',
        location: 'sveltekit',
        resolved: '/node_modules/sveltekit',
      });
      mockLoadTemplate.mockResolvedValue({
        name: 'SvelteKit',
        description: 'SvelteKit template',
        dependencies: {},
      });
      mockGenerate.mockResolvedValue(undefined);
      const { gnodeCommands } = await import('./gnode.js');
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      await requireCommandHandler(gnodeCommands['gnode create'])(['my-app'], {
        outputDir: '/tmp/my-app',
        mcpApps: true,
      });
      expect(mockConfigureSmrtConsumerRegistry).toHaveBeenCalledWith(
        '/tmp/my-app',
      );
      expect(mockAddMcpAppsRuntime).toHaveBeenCalledWith(
        '/node_modules/sveltekit',
        '/tmp/my-app',
      );
      expect(mockScaffoldMcpAppsPackage).toHaveBeenCalledWith(
        '/tmp/my-app/mcp-apps',
        'my-app',
      );
      expect(mockGenerate.mock.calls[0]?.[2]).toMatchObject({
        name: '@smrt-app/my-app',
      });
      consoleSpy.mockRestore();
    });

    it('should use default output directory', async () => {
      mockResolveTemplate.mockResolvedValue({
        type: 'npm',
        location: 'template',
        resolved: '/node_modules/template',
      });
      mockLoadTemplate.mockResolvedValue({
        name: 'Template',
        description: 'Test',
        dependencies: {},
      });
      mockGenerate.mockResolvedValue(undefined);

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode create'];

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await requireCommandHandler(command)(['my-gnode'], {});

      expect(mockGenerate).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({
          name: '@smrt-app/my-gnode',
          outputDir: './my-gnode',
        }),
      );

      consoleSpy.mockRestore();
    });

    it('should use custom output directory if specified', async () => {
      mockResolveTemplate.mockResolvedValue({
        type: 'npm',
        location: 'template',
        resolved: '/node_modules/template',
      });
      mockLoadTemplate.mockResolvedValue({
        name: 'Template',
        description: 'Test',
        dependencies: {},
      });
      mockGenerate.mockResolvedValue(undefined);

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode create'];

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await requireCommandHandler(command)(['my-gnode'], {
        outputDir: '/custom/path',
      });

      expect(mockGenerate).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({
          outputDir: '/custom/path',
        }),
      );

      consoleSpy.mockRestore();
    });

    it('should cleanup git templates after creation', async () => {
      mockResolveTemplate.mockResolvedValue({
        type: 'git',
        location: 'github:user/repo',
        resolved: 'github:user/repo',
      });
      const mockConfig = {
        name: 'Template',
        description: 'Git template',
        dependencies: {},
        __tempDir: '/tmp/test',
      };
      mockLoadTemplate.mockResolvedValue(mockConfig);
      mockGenerate.mockResolvedValue(undefined);

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode create'];

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await requireCommandHandler(command)(['my-gnode'], {});

      expect(mockCleanupGitTemplate).toHaveBeenCalledWith(mockConfig);

      consoleSpy.mockRestore();
    });

    it('should not cleanup non-git templates', async () => {
      mockResolveTemplate.mockResolvedValue({
        type: 'npm',
        location: 'template',
        resolved: '/node_modules/template',
      });
      mockLoadTemplate.mockResolvedValue({
        name: 'Template',
        description: 'NPM template',
        dependencies: {},
      });
      mockGenerate.mockResolvedValue(undefined);

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode create'];

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await requireCommandHandler(command)(['my-gnode'], {});

      expect(mockCleanupGitTemplate).not.toHaveBeenCalled();

      consoleSpy.mockRestore();
    });

    it('should display progress messages', async () => {
      mockResolveTemplate.mockResolvedValue({
        type: 'npm',
        location: 'template',
        resolved: '/node_modules/template',
      });
      mockLoadTemplate.mockResolvedValue({
        name: 'Template',
        description: 'Test',
        dependencies: {},
      });
      mockGenerate.mockResolvedValue(undefined);

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode create'];

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await requireCommandHandler(command)(['my-gnode'], {});

      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Resolving template'),
      );
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Found template'),
      );

      consoleSpy.mockRestore();
    });

    it('should throw descriptive error on failure', async () => {
      mockResolveTemplate.mockRejectedValue(new Error('Template not found'));

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode create'];

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await expect(
        requireCommandHandler(command)(['my-gnode'], {}),
      ).rejects.toThrow(/Failed to create gnode/);
      await expect(
        requireCommandHandler(command)(['my-gnode'], {}),
      ).rejects.toThrow(/Template not found/);

      consoleSpy.mockRestore();
    });

    it('should handle template resolution errors', async () => {
      mockResolveTemplate.mockRejectedValue(new Error('Network error'));

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode create'];

      await expect(
        requireCommandHandler(command)(['my-gnode'], {}),
      ).rejects.toThrow();
    });

    it('should handle generation errors', async () => {
      mockResolveTemplate.mockResolvedValue({
        type: 'npm',
        location: 'template',
        resolved: '/node_modules/template',
      });
      mockLoadTemplate.mockResolvedValue({
        name: 'Template',
        description: 'Test',
        dependencies: {},
      });
      mockGenerate.mockRejectedValue(new Error('Generation failed'));

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode create'];

      await expect(
        requireCommandHandler(command)(['my-gnode'], {}),
      ).rejects.toThrow();
    });
  });

  describe('gnode list-templates', () => {
    it('should have correct command definition', async () => {
      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode list-templates'];

      expect(command).toBeDefined();
      expect(command.name).toBe('gnode list-templates');
      expect(command.description).toContain('available');
      expect(command.aliases).toContain('gnode ls');
    });

    it('should list discovered templates', async () => {
      const mockTemplates = [
        {
          name: 'SvelteKit Template',
          source: '@org/templates/sveltekit',
          config: {
            name: 'SvelteKit Template',
            description: 'SvelteKit starter',
            framework: 'sveltekit',
            dependencies: {},
          },
        },
        {
          name: 'Next.js Template',
          source: '@org/templates/nextjs',
          config: {
            name: 'Next.js Template',
            description: 'Next.js starter',
            framework: 'next',
            dependencies: {},
          },
        },
      ];

      mockDiscoverInstalledTemplates.mockResolvedValue(mockTemplates);

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode list-templates'];

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await requireCommandHandler(command)([], {});

      expect(mockDiscoverInstalledTemplates).toHaveBeenCalled();
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('SvelteKit Template'),
      );
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Next.js Template'),
      );
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Found 2 template(s)'),
      );

      consoleSpy.mockRestore();
    });

    it('should display helpful message when no templates found', async () => {
      mockDiscoverInstalledTemplates.mockResolvedValue([]);

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode list-templates'];

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await requireCommandHandler(command)([], {});

      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('No templates found'),
      );
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('npm install'),
      );
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('git repository'),
      );

      consoleSpy.mockRestore();
    });

    it('should display template metadata', async () => {
      const mockTemplates = [
        {
          name: 'Test Template',
          source: '@org/template',
          config: {
            name: 'Test Template',
            description: 'Test description',
            framework: 'sveltekit',
            dependencies: {},
          },
        },
      ];

      mockDiscoverInstalledTemplates.mockResolvedValue(mockTemplates);

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode list-templates'];

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await requireCommandHandler(command)([], {});

      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Test description'),
      );
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Source: @org/template'),
      );
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Framework: sveltekit'),
      );

      consoleSpy.mockRestore();
    });

    it('should handle framework undefined gracefully', async () => {
      const mockTemplates = [
        {
          name: 'Template',
          source: '@org/template',
          config: {
            name: 'Template',
            description: 'Test',
            dependencies: {},
            // No framework specified
          },
        },
      ];

      mockDiscoverInstalledTemplates.mockResolvedValue(mockTemplates);

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode list-templates'];

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await requireCommandHandler(command)([], {});

      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Framework: unknown'),
      );

      consoleSpy.mockRestore();
    });

    it('should display usage examples when templates exist', async () => {
      const mockTemplates = [
        {
          name: 'Template',
          source: '@org/template',
          config: {
            name: 'Template',
            description: 'Test',
            framework: 'test',
            dependencies: {},
          },
        },
      ];

      mockDiscoverInstalledTemplates.mockResolvedValue(mockTemplates);

      const { gnodeCommands } = await import('./gnode.js');

      const command = gnodeCommands['gnode list-templates'];

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await requireCommandHandler(command)([], {});

      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Usage:'),
      );
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('smrt gnode create'),
      );

      consoleSpy.mockRestore();
    });
  });

  describe('Command Integration', () => {
    it('should export gnodeCommands object', async () => {
      const { gnodeCommands } = await import('./gnode.js');

      expect(gnodeCommands).toBeDefined();
      expect(typeof gnodeCommands).toBe('object');
    });

    it('should have all required commands', async () => {
      const { gnodeCommands } = await import('./gnode.js');

      expect(gnodeCommands['gnode create']).toBeDefined();
      expect(gnodeCommands['gnode list-templates']).toBeDefined();
    });

    it('should have proper command signatures', async () => {
      const { gnodeCommands } = await import('./gnode.js');

      for (const [name, command] of Object.entries(gnodeCommands)) {
        expect(command.name).toBeDefined();
        expect(command.description).toBeDefined();
        expect(typeof command.handler).toBe('function');
      }
    });
  });
});
