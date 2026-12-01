// The id of the operation the current worker code runs in (the broker's
// transaction is named by it). Set by the worker entry around each call; read
// where an operation's work needs to name itself to the host.
import { AsyncLocalStorage } from 'node:async_hooks';

export const opIdScope = new AsyncLocalStorage<number>();
