#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { buildAndroid } from '../lib/build.mjs';

const USAGE = `Usage: smrt-android build [--config DIR] [--out DIR] [--bundle DIR] [--node VERSION] [--release]

Packages one smrt app as an Android APK (debug by default).

  --release       build an unsigned release APK with the configured application ID
  --config DIR    folder with smrt-android.json (default: .)
  --out DIR       output folder (default: <config>/dist)
  --bundle DIR    staged smrt server bundle (optional with client, omitted for cloud-only)
  --node VERSION  a pinned Android build of Node (requires --bundle)
`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: 'string', default: '.' },
      out: { type: 'string' },
      bundle: { type: 'string' },
      node: { type: 'string' },
      release: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || positionals.join(' ') !== 'build') {
    process.stdout.write(USAGE);
    process.exitCode = values.help ? 0 : 2;
  } else {
    const { apk, bytes } = await buildAndroid({
      configDir: values.config,
      outDir: values.out ?? `${values.config}/dist`,
      bundleDir: values.bundle,
      nodeVersion: values.node,
      release: values.release,
      log: (line) => process.stderr.write(`${line}\n`),
    });
    process.stdout.write(`${apk} (${Math.round(bytes / 1e6)} MB)\n`);
  }
} catch (error) {
  process.stderr.write(`smrt-android: ${error.message}\n`);
  // The bundler names the native files it refused beside its fixed message.
  for (const { path, reason } of error.failures ?? [])
    process.stderr.write(`  ${path} (${reason})\n`);
  process.exitCode = 1;
}
