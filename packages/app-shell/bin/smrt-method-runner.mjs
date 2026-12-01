#!/usr/bin/env -S node --disable-sigusr1 --no-addons --disable-proto=throw --disallow-code-generation-from-strings --max-old-space-size=96
// Start the method runner (#5781, agents/method-runner.md). Its Node flags are
// part of it: the supervisor refuses to start without exactly these, so when
// this file is not executed directly, pass them to `node` yourself.
import '../dist/method-runner/supervisor.mjs';
