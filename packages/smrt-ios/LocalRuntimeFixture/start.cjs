const { writeFileSync } = require('node:fs');
const { join } = require('node:path');

// Set only the embedded Node environment. The trusted path is supplied by Swift.
const root = process.argv[2];
process.env.SMRT_APP_PRIVATE_ROOT = root;
process.env.XDG_STATE_HOME = join(root, 'state');
process.env.XDG_DATA_HOME = join(root, 'data');
process.env.SMRT_DATA_DIR = join(root, 'data', 'runtime');

import('./diagnostic.mjs').catch(() => {
  writeFileSync(join(process.argv[2], 'failed'), `${process.pid}\nUnexpected embedded-runtime result.\n`, { mode: 0o600 });
  process.exitCode = 1;
});
