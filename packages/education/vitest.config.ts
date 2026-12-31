import { defineConfig } from 'vitest/config';
import { smrtVitestPlugin } from '../vitest/src/index.ts';
export default defineConfig({ plugins: [smrtVitestPlugin({ verbose: true })], test: { globals: true, environment: 'node', include: ['src/**/*.test.ts', 'src/**/*.spec.ts'], testTimeout: 30000, hookTimeout: 30000, fileParallelism: false, pool: 'forks', coverage: { provider: 'v8', reporter: ['text', 'json', 'html'], exclude: ['**/*.test.ts', '**/*.spec.ts', '**/node_modules/**'] } } });
