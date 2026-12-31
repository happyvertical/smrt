const { writeFileSync } = require('node:fs');
const { join } = require('node:path');

import('./diagnostic.mjs').catch(() => {
  writeFileSync(join(process.argv[2], 'failed'), `${process.pid}\nUnexpected embedded-runtime result.\n`, { mode: 0o600 });
  process.exitCode = 1;
});
