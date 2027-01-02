/**
 * SvelteKit Template Configuration
 *
 * This file configures the template for use with `smrt gnode create`
 *
 * Version pins are kept in sync with `template/package.json` and the rest of
 * the s-m-r-t monorepo. Any changes here MUST be mirrored in
 * `template/package.json` so generated projects match the tracked template.
 */

export default {
  name: 'sveltekit',
  description: 'Minimal SvelteKit project with s-m-r-t integration',
  framework: 'sveltekit',
  version: '1.0.0',

  // Template directory location (relative to this config file)
  templateDir: './template',

  // Dependencies to add to generated project
  dependencies: {
    '@happyvertical/smrt-app-mcp': '^0.84.0',
    '@happyvertical/smrt-app-runtime': '^0.84.0',
    '@happyvertical/smrt-assets': '^0.84.0',
    '@happyvertical/smrt-attention': '^0.84.0',
    '@happyvertical/smrt-config': '^0.84.0',
    '@happyvertical/smrt-core': '^0.84.0',
    '@happyvertical/smrt-inference': '^0.84.0',
    '@happyvertical/smrt-ingestion': '^0.84.0',
    '@happyvertical/smrt-jobs': '^0.84.0',
    '@happyvertical/smrt-languages': '^0.84.0',
    '@happyvertical/smrt-manual': '^0.84.0',
    '@happyvertical/smrt-preferences': '^0.84.0',
    '@happyvertical/smrt-profiles': '^0.84.0',
    '@happyvertical/smrt-projects': '^0.84.0',
    '@happyvertical/smrt-prompts': '^0.84.0',
    '@happyvertical/smrt-reports': '^0.84.0',
    '@happyvertical/smrt-secrets': '^0.84.0',
    '@happyvertical/smrt-svelte': '^0.84.0',
    '@happyvertical/smrt-template-sveltekit': '^0.84.0',
    '@happyvertical/smrt-tags': '^0.84.0',
    '@happyvertical/smrt-tenancy': '^0.84.0',
    '@happyvertical/smrt-ui': '^0.84.0',
    '@happyvertical/smrt-users': '^0.84.0',
    '@happyvertical/smrt-web': '^0.84.0',
    '@happyvertical/sql': '^0.128.0',
    '@modelcontextprotocol/server': '^2.3.1',
  },

  devDependencies: {
    '@biomejs/biome': '2.5.3',
    '@happyvertical/smrt-cli': '^0.84.0',
    '@happyvertical/smrt-vitest': '^0.84.0',
    '@sveltejs/adapter-node': '^6.0.6',
    '@sveltejs/kit': '3.4.1',
    '@sveltejs/vite-plugin-svelte': '^7.3.0',
    '@types/node': '^24.13.6',
    'svelte': '^5.57.1',
    'svelte-check': '^4.7.6',
    'typescript': '6.0.3',
    'vite': '8.3.7',
    'vitest': '4.1.12',
  },

  // Optional: customize files
  files: {
    // Rename patterns during generation
    rename: {},
    // Skip certain files
    skip: ['.gitkeep'],
    // Append/merge patterns
    append: {},
  },

  // Placeholder substitutions
  placeholders: {
    '{{PROJECT_NAME}}': (ctx) => ctx.name,
    '{{PACKAGE_NAME}}': (ctx) => ctx.name.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
  },

  // Post-generation hooks
  hooks: {
    afterGenerate: async (ctx) => {
      console.log(`\n✅ Created ${ctx.name} successfully!`);
      console.log('\nNext steps:');
      console.log(`  cd ${ctx.name}`);
      console.log('  pnpm install');
      console.log('  pnpm app:install');
      console.log();
    },
  },
};
