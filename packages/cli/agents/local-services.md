# Backup and phone access of the app shell (`./local-services`)

The services behind Settings, Backup and Settings, Phone access. The app shell
calls them and keeps no copy. The screens are
`BackupSettings` and `PhoneAccessSettings` in `@happyvertical/smrt-svelte/settings`;
the state they show is typed in `@happyvertical/smrt-types` (`local-services.ts`).

| File | Owns |
|---|---|
| `backup.ts` | The owner's choice, schedule, code step, Connect step, shared operations and MCP tools |
| `backup-restore.ts` | Preparing a restore while the app runs, and putting it in place at the next start |
| `backup-store.ts`, `backup-vault.ts`, `vault-follow.ts` | Settings file, vault account records, the writer the runtime follows |
| `service-account.ts` | One hosted-service client per process, from `SMRT_APP_SHELL_SERVICE_ACCOUNT` |
| `phone-access.ts`, `phone-sessions.ts` | The listener's lifetime, pairing, and a phone's session |

## What a host does

- Call `settlePendingRestore` before anything opens the data. A start can die at
  any point of it. `restore-request.json` in the state root names the data root
  and, from just before the swap is final, what was put in place (`installed`).
  The next start finishes from there or puts the old data back. The request stays
  until this location has custody of the data in place: without it a desktop
  shell would refuse to start the host (`interruptedRestoreOf`).
  `restore-start.test.ts` cuts the start off at every change it makes.
- Give the runtime the vault writer connection, so its gate covers writes.
- Start and stop both services with the app. Start must never fail the app.
- Serve the routes to the owner's own session only.
- Give `bindPhoneAccess` the pages a phone may open (`pages`), and `place`, so
  that this computer is registered before a pairing ticket while the relay is on.
- An adapter-node app with its own desktop entry can call
  `publishPhoneAccessBinding(appId, binding)` in SvelteKit's server `init`.
  After importing the built `handler.js`, the desktop entry passes that
  handler to `serveBoundPhoneAccess(appId, handler)` in the same process.
  Use the same stable app identifier in both calls. Bundled mobile hosts
  supply `bundledRoutes` as exact API paths to `bindPhoneAccess`.
- Call `presentPhoneSession` around the session step only and undo it before any
  route runs. Then refuse `isPhoneSessionCookie`. Refuse a restore approval when
  `isPhoneRequest`.

## Rules

- Off by default. Nothing listens, connects out or prompts before the owner acts.
  With a hosted service configured, nothing is sent before a code is entered.
- A recovery code, a one-time code and a pairing ticket are credentials: a page
  only, never an MCP tool, log or approval.
- `mayBeHeld` after a disconnect is a notice, not a failure: the service may
  still hold this computer for the old account.
- `disconnect` keeps the chosen target. Backups then say that sign-in is needed.
- Two computers can set up or join one vault at once. The one that loses joins
  with the recovery code; `backup.test.ts` ("the hosted service") pins this.
- A lost recovery code cannot be replaced on the same account. The way on is a
  new account: disconnect, connect with its code, create a new recovery code.
- A snapshot of another kind of app is refused and changes nothing.

A third service goes beside these: a module here, a panel in smrt-svelte
`settings`, and its routes and start in the app shell.
