#!/usr/bin/env node
/**
 * CLI for @happyvertical/smrt-capacitor-app (#6569).
 *
 * Commands:
 *   bundle   --source <dir> --target <dir> [--base-path /app]
 *   validate --project <dir> --app-id <id> [--env production|staging|development]
 *            [--allow-plugin <name>]... [--allow-permission <name>]...
 *            [--no-require-release-signing]
 *   manifest --apk <path> --app-id <id> --version <ver> --build <n>
 *            --out <manifest.json> [--checksum-out <apk.sha256>]
 *            [--url https://...] [--signer-sha256 <hex>]
 *            [--min-supported-build <n>]
 *   sign-apk --in <unsigned.apk> --out <signed.apk> [--checksum-out <apk.sha256>]
 */

import { parseArgs } from 'node:util';
import { bundleWebApp } from './bundle.js';
import type { BundledAppEnvironment } from './config.js';
import { signApk, writeApkReleaseArtifacts } from './release.js';
import { validateBundledApp } from './validate.js';

function writeOut(line: string): void {
  process.stdout.write(`${line}\n`);
}

function writeErr(line: string): void {
  process.stderr.write(`${line}\n`);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'bundle') {
    const { values } = parseArgs({
      args: rest,
      options: {
        source: { type: 'string' },
        target: { type: 'string' },
        'base-path': { type: 'string' },
      },
    });
    if (!values.source || !values.target) {
      writeErr(
        'Usage: smrt-capacitor-app bundle --source <dir> --target <dir> [--base-path /app]',
      );
      process.exitCode = 2;
      return;
    }
    const result = await bundleWebApp({
      sourceDir: values.source,
      targetDir: values.target,
      basePath: values['base-path'],
    });
    writeOut(
      `Bundled ${result.fileCount} file(s) from ${result.sourceDir} -> ${result.appDir}`,
    );
    return;
  }

  if (command === 'validate') {
    const { values } = parseArgs({
      args: rest,
      options: {
        project: { type: 'string' },
        'app-id': { type: 'string' },
        env: { type: 'string' },
        'allow-plugin': { type: 'string', multiple: true },
        'allow-permission': { type: 'string', multiple: true },
        'no-require-release-signing': { type: 'boolean' },
      },
    });
    if (!values.project || !values['app-id']) {
      writeErr(
        'Usage: smrt-capacitor-app validate --project <dir> --app-id <id> [--env production]',
      );
      process.exitCode = 2;
      return;
    }
    const result = validateBundledApp({
      projectDir: values.project,
      expectedAppId: values['app-id'],
      environment: (values.env ?? 'production') as BundledAppEnvironment,
      ...(values['allow-plugin']
        ? { allowedPlugins: values['allow-plugin'] }
        : {}),
      ...(values['allow-permission']
        ? { allowedPermissions: values['allow-permission'] }
        : {}),
      ...(values['no-require-release-signing']
        ? { requireReleaseSigning: false }
        : {}),
    });
    if (!result.ok) {
      for (const issue of result.errors) {
        writeErr(
          `[${issue.code}] ${issue.file ? `${issue.file}: ` : ''}${issue.message}`,
        );
      }
      process.exitCode = 1;
      return;
    }
    writeOut(`smrt-capacitor-app validate: ok (${values['app-id']})`);
    return;
  }

  if (command === 'manifest') {
    const { values } = parseArgs({
      args: rest,
      options: {
        apk: { type: 'string' },
        'app-id': { type: 'string' },
        version: { type: 'string' },
        build: { type: 'string' },
        out: { type: 'string' },
        'checksum-out': { type: 'string' },
        url: { type: 'string' },
        'signer-sha256': { type: 'string' },
        'min-supported-build': { type: 'string' },
      },
    });
    if (
      !values.apk ||
      !values['app-id'] ||
      !values.version ||
      !values.build ||
      !values.out
    ) {
      writeErr(
        'Usage: smrt-capacitor-app manifest --apk <path> --app-id <id> --version <ver> --build <n> --out <manifest.json>',
      );
      process.exitCode = 2;
      return;
    }
    const manifest = await writeApkReleaseArtifacts({
      apkPath: values.apk,
      appId: values['app-id'],
      versionName: values.version,
      build: Number(values.build),
      manifestPath: values.out,
      ...(values['checksum-out']
        ? { checksumPath: values['checksum-out'] }
        : {}),
      ...(values.url ? { url: values.url } : {}),
      ...(values['signer-sha256']
        ? { signerSha256: values['signer-sha256'] }
        : {}),
      ...(values['min-supported-build']
        ? { minSupportedBuild: Number(values['min-supported-build']) }
        : {}),
    });
    writeOut(
      `Wrote release manifest for ${manifest.appId} build ${manifest.build} (${manifest.sha256})`,
    );
    return;
  }

  if (command === 'sign-apk') {
    const { values } = parseArgs({
      args: rest,
      options: {
        in: { type: 'string' },
        out: { type: 'string' },
        'checksum-out': { type: 'string' },
      },
    });
    if (!values.in || !values.out) {
      writeErr(
        'Usage: smrt-capacitor-app sign-apk --in <unsigned.apk> --out <signed.apk> [--checksum-out <apk.sha256>]',
      );
      process.exitCode = 2;
      return;
    }
    const output = signApk({
      unsignedApkPath: values.in,
      signedApkPath: values.out,
      ...(values['checksum-out']
        ? { checksumPath: values['checksum-out'] }
        : {}),
    });
    writeOut(output);
    return;
  }

  writeErr(
    'Usage: smrt-capacitor-app <bundle|validate|manifest|sign-apk> [options]',
  );
  process.exitCode = 2;
}

main().catch((error: unknown) => {
  writeErr(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
