// `build/migrate.js`, run by `smrt-app-shell migrate-schema` (#5767). Source of
// the file `tools/kit-config.ts` writes next to the adapter-node output.
//
// Migrates the hosted shell's complete schema and exits. It loads the server
// bundle (every model the shell uses, and this build's schema stamp) WITHOUT
// the startup gate, which refuses the unmigrated database this command exists to
// migrate: the flag below is how `hooks.server.ts` knows. Nothing listens, no
// background job runner starts (SMRT_APP_SHELL_OPERATOR), and nothing is
// written to disk.
process.env.SMRT_APP_SHELL_OPERATOR = '1';
process.env.BODY_SIZE_LIMIT ??= '__IMPORT_MAX_BYTES__';
globalThis[Symbol.for('@happyvertical/smrt-app-shell/migrate-only')] = true;

const argv = process.argv.slice(2);
let code = 1;
try {
  await import('./handler.js');
  const slot = globalThis[Symbol.for('@happyvertical/smrt-app-shell/embed')];
  if (!slot || typeof slot.operator?.run !== 'function') {
    throw new Error(
      'the shell did not publish its migrate command (is this a production build?)',
    );
  }
  code = await slot.operator.run(argv);
} catch (error) {
  // The class only: a startup error may carry connection details.
  const name = error instanceof Error ? error.name : 'Error';
  process.stderr.write(`smrt-app-shell: migrate-schema failed (${name})\n`);
}
process.exit(code);
