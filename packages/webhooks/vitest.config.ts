import { defineConfig } from 'vitest/config';
import { smrtVitestPlugin } from '../vitest/src/index.ts';
export default defineConfig({ plugins: [smrtVitestPlugin()], test: { include: ['src/**/*.test.ts', 'src/**/*.spec.ts'], testTimeout: 30000, hookTimeout: 30000, fileParallelism: false, pool: 'forks' } });
