import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { APP_START_GUIDE_URL } from '../app-start-guide.js';
import { DEFAULT_TEMPLATE } from '../cookbook/apply.js';
import { cookbookCommands } from '../cookbook.js';
import { renderAgentsBlock } from '../docs-agents-block.js';
import { generateMarkdown } from '../docs-claude.js';
import { onboardCommands } from '../onboard.js';

const root = fileURLToPath(new URL('../../../../../', import.meta.url));

describe('app starter orientation', () => {
  it('links the existing agent starting surfaces to one guide', () => {
    for (const path of [
      'README.md',
      'AGENTS.md',
      'packages/core/AGENTS.md',
      'packages/core/agents/cookbook.md',
      'packages/smrt-svelte/AGENTS.md',
      'packages/chat/AGENTS.md',
      'packages/app-shell/AGENTS.md',
      'packages/projects/AGENTS.md',
      'packages/smrt-dev-mcp/AGENTS.md',
    ]) {
      const link = path.startsWith('packages/')
        ? APP_START_GUIDE_URL
        : 'agents/start-app.md';
      expect(readFileSync(join(root, path), 'utf8'), path).toContain(
        `](${link})`,
      );
    }
    const guide = readFileSync(join(root, 'agents/start-app.md'), 'utf8');
    expect(guide).toContain(DEFAULT_TEMPLATE);
    expect(guide).toContain('smrt.application.json');
    expect(guide).toContain('--runtime-composition');
    expect(guide).toContain('https://github.com/happyvertical/smrt-start');
    expect(
      existsSync(join(root, 'packages/template-sveltekit/cookbook-template')),
    ).toBe(true);
  });

  it('links the guide from help and generated downstream guidance', () => {
    const apply = cookbookCommands['cookbook apply'];
    expect(apply.description).toContain(APP_START_GUIDE_URL);
    expect(onboardCommands.onboard.description).toContain(APP_START_GUIDE_URL);
    expect(apply.description).toContain('smrt-start');
    expect(apply.options?.template.description).toContain(DEFAULT_TEMPLATE);
    expect(
      renderAgentsBlock({ frameworkPath: '.agents/smrt-framework.md' }),
    ).toContain(APP_START_GUIDE_URL);
    const reference = generateMarkdown([]);
    expect(reference).toContain(APP_START_GUIDE_URL);
    expect(reference).toContain(DEFAULT_TEMPLATE);
    expect(reference).toContain('smrt.application.json');
    expect(reference).toContain('--runtime-composition');
    expect(reference).toContain('existing models, pages, and workflows');
    expect(reference).toContain('knowledge:architecture-context');
  });
});
