# Upgrading sessions, credentials, permissions and background jobs

The App Shell instructions on this page apply to installations using the
historical published package. The [application source migration guide](https://github.com/happyvertical/smrt/blob/main/packages/cli/agents/cookbook-apply.md#move-an-existing-hosted-app-to-source)
covers the retired bundled Cookbook host.

This release changes how sessions and credentials are stored, which permission a
generated read or MCP write needs, which methods may run in the background, and
how search text is matched. Everyone signs in again after it.

Do the code changes first, on a branch. Then follow the upgrade steps in order,
with the application stopped. Rehearse them on a copy of the database.

| You run | Follow |
| --- | --- |
| Self-hosted or cloud application | The code changes, then every step |
| `local` profile (`smrt app start`) | The code changes and [the owner check](#local-owner), then [Local application](#local-application) in place of the steps |
| App shell from the published package, hosted | Step 1, the backup of step 2 (the app shell reads no pepper) and step 9, with `smrt-app-shell migrate-schema` for step 3. It ends old sessions in the same run |
| App shell from the published package, local | [The owner check](#local-owner). Then stop it, back up, install the new version and start it; [sign the owner in](#sign-the-local-owner-in) if needed, then [check your keys](#give-app-shell-keys-the-assistant-permission) and [pair phones again](#pair-phones-again) |

The app shell's own screens and tools check who owns an app, not role grants, and
its package has no `.smrt/runtime/register.js`. Steps 4 to 8 therefore do not
apply to it and cannot be run there.

## Before the upgrade: change the code

### Sessions

`createSession()` returns `{ sessionId, token }`. Only `token` goes in a cookie
or an `Authorization` header; `sessionId` is a reference to the row and signs
nobody in.

| Before | Now |
| --- | --- |
| `createSession()` → id string | `createSession()` → `{ sessionId, token }` |
| `loadSessionContext(id)` | `loadSessionContextByToken(token)` for client input, `loadSessionContextById(id)` for `locals.sessionId` |
| `isSessionTenantRefused(id)` | `isSessionTenantRefusedByToken(token)` |
| `destroySession(cookie)` | `destroySessionByToken(cookie)` |
| `withSessionPermissionContext({ sessionId })` | `withSessionPermissionContext({ sessionToken })` |
| set the cookie from `result.sessionId` | set it from `result.sessionToken` (`SwitchTenantResult.token` after a tenant switch) |
| `replaceSessionId` on sign-in | `replaceSessionToken` |

A tablet or other client of the PIN endpoints must send the response's
`sessionToken` as its bearer, not `sessionId`. Ship that client change together
with the server.

### Peppers

Password and PIN sign-in fail with an error until a pepper is set. A hosted
application still starts without one, so test a sign-in. A `local` application
that sets a `passwordPolicy` without a pepper does not start
(`password_pepper_required`); one that sets no `passwordPolicy` does. Pass
`password: { pepper }` and `pin: { pepper }` where you create the services or
handlers, and the same password policy as app-runtime's `passwordPolicy`. To run
without one, say so with `allowUnpepperedPasswords` or `allowUnpepperedPins`.
See [Peppers](https://github.com/happyvertical/smrt/blob/main/packages/users/README.md#peppers) for builds that do not
have the secret. If you already use a pepper, keep its value.

New PINs need 6 to 8 digits. Shorter PINs that exist keep working. To keep
accepting 4 for new ones, set `pin.minLength: 4`; a `pin.maxLength` below 6
needs its own `minLength`.

### Permissions

- Generated reads need `<collection>.read`: list, get, count, GET custom
  actions, the collection's rows in `_changes` and `_events`, and MCP read
  tools. Models with `api: { public: true }` or `public: 'read'` are unchanged.
- MCP tools that write need the permission of the matching route:
  `<collection>.create`, `.update`, `.delete` or `.<action>`, also when started
  as a task. `requiredScopes` and `toolScopes` do not replace it.
- Publish the caller's permissions wherever you serve generated operations:
  `locals.permissions` (the session handler does this), `permissions` from REST
  `resolvePrincipal`, or `permissions` on an in-process `MCPGenerator` context.
- A caller who may write but not read gets back the `id` and the fields it sent.
  An assistant write answers with the same short receipt.
- A request create that matches a stored row answers 409 `CREATE_CONFLICT`
  unless the caller also holds that model's `.update` and the model opens
  `update` on that surface. Before, it replaced the row. Any other unique value
  that is taken answers 409 too, also when another tenant holds it. Clients that
  create to overwrite must update instead, or need both.
- Writing linked fields, such as a customer's name, needs the linked model's
  `.create` for a new record (otherwise 403) and `.update` for an existing one
  (otherwise 409), even if the values are unchanged. Refused `sync/apply` items
  answer `forbidden` or `id_conflict`.
- A subtype's row needs the subtype's own permission as well, for custom actions
  and `sync/apply` as for updates and deletes. Assistant reads leave out subtypes
  the caller may not read.
- The `/contents` routes of `@happyvertical/smrt-content` serve articles,
  documents and mirrors too. They have no permission names of their own:
  `contents.read`, `.update` and `.delete` cover them. A role that holds
  `contents.read` now sees these rows in its lists.
- A linked record's label in an MCP or assistant list needs `.read` on the
  linked model; without it the label is left out. Filtering or sorting by it
  answers 403.
- Reading, answering or cancelling an MCP task needs the permission of the
  action that the task runs, also for tasks that a workflow created. Without it
  the task is reported as unknown.
- `sync/apply` tells a caller without `.read` nothing about a stored row: a
  replayed create answers `id_conflict` and results have no `updatedAt`.
  Replayed sync items naming a field the caller cannot read answer `conflict`;
  refetch the row.
- Personas that change stored linked or matched rows need that model's `update`
  in `allowedTools`, such as `profiles.update` to rename a stored customer. The
  assistant write answers 409 `CREATE_CONFLICT` without it. A host that runs one
  tool at a time adds `linkedWritePermissions(model, action)` from
  `@happyvertical/smrt-core`.
- A model with a two-word name now has one permission name, the one its routes
  use: `workorders.*`. Earlier builds could catalogue it as `work_orders.*`.
  Change code that uses such a name. The stock-level lookup of
  `@happyvertical/smrt-inventory` asks for `stocklevels.read` and
  `inventorylocations.read`. An app made from the stock template has its own copy
  of `src/lib/server/native-recipes.ts`: under `references`, change
  `inventory_locations.read`, `contract_line_items.read`, `stock_levels.read` and
  `stock_movements.read` to the names without underscores.
- Checking a workbook on the import page of the stock template compares its rows
  with the products and stock in the application. The owner's role needs
  `products.read`, `skus.read`, `inventorylocations.read` and `stocklevels.read`
  for that. Without one of them the page asks to review the stock settings, and
  the import cannot be saved.
  An application made with 0.80.13 or earlier also needs the current
  `src/lib/server/native-recipes.ts`; without it the check answers 500. After
  installing the new packages, replace the file with
  `node_modules/@happyvertical/smrt-template-sveltekit/cookbook-template/src/lib/server/native-recipes.ts`,
  put your own changes back and rebuild. This includes the permission names
  above. Copying only the `records` function under `workbook` is not enough: it
  uses other new parts of the file.
- In the stock template, whether a product is hidden is read from its stock
  items. A person with `products.read` but not `skus.read` sees every product in
  the product list, the hidden ones included, and an empty list of hidden
  products. Add `skus.read` to a role that lists products if hidden ones should
  stay out of its list.
- An application on the cookbook template host: `/mcp` answers 403 `not_allowed`
  to a signed-in person who does not have the `owner` role in the workspace they
  use, such as a member. Give those people the application itself, or the
  `/api/...` routes their role permits.
- A `deviceCeiling` for PIN sign-in must list the reads the device needs, not
  only the writes. A ceiling without `.read` leaves the person unable to list
  anything.
- `TenantService.createTenantWithOwnership()` now throws when a tenant with the
  `slug` you pass exists. Before, it made the caller an owner of that tenant.

### Local owner

The upgrade ends the owner's session too. A desktop application with the owner
link in `autoClaim` mode signs its owner in on the next launch, and an owner with
a password uses that. Any other owner signs in with
[a recovery link](#sign-the-local-owner-in) after the upgrade. The app shell and
new applications have the route it needs. In an older application add it at
`src/routes/api/_runtime/owner-link/+server.ts`:

```ts
import { createOwnerLinkHandler } from '@happyvertical/smrt-app-runtime/sveltekit';
import { runtime } from '#lib/server/smrt.js';

export const GET = createOwnerLinkHandler(runtime);
```

Keep a route that is already there, whatever its options.

**Check who the owners are before you upgrade.** An owner of the installation is
now a person who holds the permission `installation.owner` in its main
workspace. The upgrade gives it to everybody with the built-in `owner` role
there. Owning another workspace no longer counts. With the application stopped,
run this on `application.sqlite` in the data folder:

```sql
SELECT u.id, u.email, t.slug, t.id AS tenant_id, u.created_at
  FROM memberships m
  JOIN roles r ON r.id = m.role_id
  JOIN users u ON u.id = m.user_id
  JOIN tenants t ON t.id = m.tenant_id
  WHERE r.slug = 'owner' AND r.tenant_id IS NULL
    AND m.status = 'active' AND u.status = 'active'
    AND t.status = 'active' AND t.parent_tenant_id IS NULL
  ORDER BY t.slug, u.created_at;
```

Look at the rows of the main workspace: its slug is `default`, or the
`ownerTenant.slug` your application sets.

- One row: that person is the owner.
- Several rows: all of them are, with their own desktop keys and phones. The link
  and `autoClaim` sign in the one who set the application up; when that person is
  not among them, `smrt app recover --user-id <id>` signs in the one you name.
  Take the `owner` role from anybody who should not run the installation.
- No row: nobody can be signed in. Make that person's user and membership active
  and give them the `owner` role there first. If the application was set up with
  another slug than it uses now, set `ownerTenant.slug` to the old one.

A desktop key, a phone or an assistant turn now acts as the person it was made
for and stops when that person is no longer an owner. A session with a
`permissionCeiling` passes `hasApplicationPermission()` only when the ceiling
also lists `installation.owner`.

### Background methods

Only marked methods run as jobs, schedules or MCP tasks. List what is in use:

```sql
SELECT DISTINCT object_type, method FROM _smrt_jobs
  WHERE object_type NOT LIKE 'handler:%';
SELECT DISTINCT agent_type, COALESCE(method, 'run') FROM _smrt_agent_schedules;
```

Also search the code for `.bg(`, `.background(`, `enqueueJob(`, `createTask(`,
`jobTarget`, schedule definitions and `mcp: { tasks: [...] }`. Mark each method
that should stay available:

```ts
import { backgroundEligible } from '@happyvertical/smrt-jobs';

class Report extends SmrtObject {
  @backgroundEligible()
  async refresh() {}
}
```

A listed MCP task whose method has no mark is not offered as a task: the call
runs at once instead, and the server log names the method. In a build with
standard decorators and no decorator metadata, declare
`static backgroundEligibleMethods = ['refresh']` in place of the decorator.

Named job handlers and `Agent.run()` need no mark. See
[Background methods are default-deny](https://github.com/happyvertical/smrt/blob/main/packages/jobs/README.md#background-methods-are-default-deny).

### Search text

In chat, assistant and content search `%`, `_` and `\` are ordinary characters.
Callers that sent `%council%` must send `council`. Report filters and the
generated REST `[like]` operator still take wildcards.

### Regenerate

Build the application again so its SvelteKit routes are regenerated; older
`_changes` and `_events` routes answer 403 until then. Regenerate emitted MCP
servers with `smrt generate-mcp`.

## Upgrade steps

1. **Stop every old process**: web, workers, schedulers and MCP servers. An old
   process left running cannot check a password or PIN that a new one has
   re-hashed, and it creates sessions the new version refuses.

2. **Back up the database, then set the secrets.** Generate each pepper once and
   give every process the same value:

   ```bash
   openssl rand -base64 32   # SMRT_PASSWORD_PEPPER
   openssl rand -base64 32   # SMRT_PIN_PEPPER
   ```

   Keep them with your other permanent secrets, outside the database. The
   variables only take effect where your code reads them, except that
   `smrt users:provision-owner` reads `SMRT_PASSWORD_PEPPER` itself (or takes
   `--allow-unpeppered-password`).

3. **Migrate the schema** with the new build. This and the next steps use the
   application's compiled registration, so run them in its directory:

   ```bash
   alias smrt-app='node --import ./.smrt/runtime/register.js node_modules/@happyvertical/smrt-cli/bin/smrt.js'
   smrt-app db:migrate
   ```

4. **End old sessions:**

   ```bash
   smrt-app users:expire-unhashed-sessions
   ```

   It ends every session created before this release and withdraws terminal
   sign-ins that were approved but not collected. It runs once per database; a
   repeat changes nothing.

   If you put row-level security of your own on `sessions` or
   `users_cli_auth_requests`, the command stops unless its database role is
   exempt from it. The generated policies do not cover those tables.

5. **Seed the permissions of the built-in roles.** Export `SMRT_RUNTIME_PROFILE`,
   `DATABASE_TYPE` and `DATABASE_URL` as the deployment has them. Save this as
   `upgrade-permissions.mjs` in the application and run
   `node --import ./.smrt/runtime/register.js upgrade-permissions.mjs`:

   ```js
   import {
     acquireWriterLease,
     prepareApplicationStateRoot,
     resolveApplicationId,
     resolveLocalRuntimePaths,
   } from '@happyvertical/smrt-app-runtime';
   import {
     loadConfig,
     resolveEffectiveApplicationRuntime,
   } from '@happyvertical/smrt-config';
   import { RolePermissionCollection } from '@happyvertical/smrt-users';
   import { getDatabase } from '@happyvertical/sql';

   // The database `smrt app` would use. Nothing else is assumed.
   const { profile } = resolveEffectiveApplicationRuntime(await loadConfig());
   let { DATABASE_TYPE: type, DATABASE_URL: url } = process.env;
   let lease;
   if (profile === 'local') {
     const app = {
       appId: resolveApplicationId({ explicitId: process.env.SMRT_APP_ID }),
       dataDirectory: process.env.SMRT_DATA_DIR,
       sourceRoot: process.cwd(),
     };
     const file = resolveLocalRuntimePaths(app).database;
     if (url && url !== file) {
       throw new Error(
         `The profile is local, whose database is ${file}, but DATABASE_URL names another. ` +
           'For the local application unset DATABASE_URL; for a hosted one set SMRT_RUNTIME_PROFILE.',
       );
     }
     // Refuses while the application is running.
     lease = acquireWriterLease(prepareApplicationStateRoot(app));
     [type, url] = ['sqlite', file];
   } else if (!type || !url) {
     throw new Error('Set DATABASE_TYPE and DATABASE_URL to the database to change.');
   }
   console.log(`profile ${profile}, ${type}${lease ? ` ${url}` : ''}`);

   try {
     const db = await getDatabase({ type, url });
     const grants = await RolePermissionCollection.create({ db });
     // This order matters: the second call catalogues every slug, after which
     // the first finds nothing new to give the owner.
     console.log('new:', await grants.seedNewCatalogPermissions());
     const { added } = await grants.seedDefaultRoleReadPermissions();
     console.log('reads added:', added);
     await db.close?.();
   } finally {
     lease?.release();
   }
   ```

   The first call gives `owner` everything new, and `admin`, `member` and
   `viewer` the new reads. The second gives those four roles every `.read` they
   lack, **including one you removed on purpose**; remove it again afterwards.
   Run this before anything else calls `syncPermissionCatalog()`. If it is
   interrupted, run it again: it makes the grants that are missing.

   The new names of [models with a two-word name](#permissions) appear in the
   `new:` list. The old rows stay and do nothing, and no grant or denial made on
   them is carried over: see step 6.

6. **Grant what the seed does not.** Nothing changes these for you:

   - custom and tenant-owned roles: the `.read` of every list they show and of
     each linked model named in those lists, and the write permissions of any MCP
     tool they use
   - roles whose clients sync: the `.read` of each model they write. An offline
     client cannot settle a replayed create without it
   - custom roles and tokens that write customers: `profiles.create` and
     `profiles.update`
   - roles that act on a subtype's rows: the subtype's permissions too
   - roles whose clients create over existing rows: `.update`
   - `admin` and `member`, for writes on models that are new to the catalog
   - MCP tokens limited by scopes: mint them again with
     `smrt app token --scopes ...`, listing reads and writes, and the action of
     every task they follow (`<collection>.<action>`), workflow tasks included
   - hosted OAuth: advertise the slugs in `SMRT_MCP_SCOPES` and authorize again
   - emitted MCP servers that set `SMRT_MCP_PERMISSIONS`: list reads and writes.
     Unset, a server checks no permission and prints one warning

   `smrt-app doctor --db` lists the roles that lack a `.read`. Run it after
   step 5. It also lists every role grant, and every tenant or membership
   override, on an earlier name whose current name has none:

   - *is granted* `work_orders.update`: grant `workorders.update` if the role
     still needs it, or remove the old grant to clear the warning. `admin` and
     `member` appear here because an earlier seed gave them writes under the old
     name. Routes never honoured those, so leaving them out changes nothing for
     routes; the generated row-level security policies did use them.
   - *denies* `work_orders.read`: add the same denial on `workorders.read`.
     Otherwise the person now gets whatever their role holds.

   It changes nothing. A model with its own table name can differ by more than
   underscores; compare the `new:` list with the old names of that model. Change
   token scopes and handwritten policies that use an old name too.

   ```js
   // roleId: the role to extend
   const permissions = await PermissionCollection.create({ db });
   const [permission] = await permissions.list({
     where: { slug: 'workorders.read' },
   });
   await grants.addPermission(roleId, permission.id);
   ```

   Schedules are now created by admins by default, and so are tenant agent
   bindings: the seed no longer gives `member` `agentschedules.create` or
   `tenantagents.create`. A database seeded earlier keeps those grants, because
   seeding only adds. To remove them, run this once inside the script of step 5,
   before `db.close`. Import `RoleCollection` and `PermissionCollection` from
   `@happyvertical/smrt-users` as well.
   Do not use `prune: true` for this: it also removes every other grant the
   default patterns do not select, including ones you added.

   ```js
   const roles = await RoleCollection.create({ db });
   const member = await roles.findSystemRoleBySlug('member');
   const permissions = await PermissionCollection.create({ db });
   const slugs = ['agentschedules', 'agent_schedules', 'tenantagents', 'tenant_agents'];
   for (const slug of slugs.map((name) => `${name}.create`)) {
     const [permission] = await permissions.list({ where: { slug } });
     if (permission) {
       console.log(slug, await grants.removePermission(member.id, permission.id));
     }
   }
   ```

   Custom and tenant-owned roles are not changed; review any that hold these.

7. **Lists made by owners** (applications on the cookbook template host only):
   run the script in
   [Lists published before this rule](https://github.com/happyvertical/smrt/blob/3e92afc9544d71f9ec20bfadbbdebbb449facf05/packages/template-sveltekit/agents/cookbook-host.md#lists-published-before-this-rule)
   once for each list published before the upgrade. Until then only `owner` can
   write to it.

8. **PostgreSQL row-level security**, if you apply the generated policies: run
   `applyPostgresPermissionPolicies()` again, with the new build loaded. Do it
   after steps 5 to 7 and before step 9: the old policies still check the old
   names, so until then the database and the routes disagree.

9. **Start** the new web processes, workers and schedulers, and release the new
   PIN client. Enrolled devices enrol again before anyone can use a PIN on them.

### Local application

`local` profile only, in the application's directory. Set the peppers first if
you use passwords or PINs. `app:setup` migrates the database, ends old sessions
and gives `owner` every new permission and the other built-in roles the new reads.

```bash
pnpm app:stop
pnpm app:backup
pnpm install && pnpm build
pnpm app:setup
pnpm app:start
```

If anyone but the owner uses the application, or it has MCP tokens limited by
scopes, do this before `app:start`:

1. Save the script of step 5 and run it, with `DATABASE_URL` unset. It finds the
   database in the data folder, prints its path and refuses while the application
   runs. `new:` is empty, because `app:setup` has granted those.
2. List what is still missing, with that path:

   ```bash
   DATABASE_TYPE=sqlite DATABASE_URL="<printed path>" smrt-app doctor --db
   ```

   `smrt-app` is the alias from step 3. Then do step 6, and step 7 if it applies.

Steps 4 and 8 do not apply. Then [sign the owner in](#sign-the-local-owner-in),
and in a desktop application with phone access [pair phones
again](#pair-phones-again).

### Sign the local owner in

`local` profile only. In a terminal on the machine that holds the data folder:

```bash
pnpm app:stop
pnpm app:recover
pnpm app:start
```

For the app shell from the published package, stop the server and run this in the
directory you start it from, with the same `SMRT_*`, `PORT` and `ORIGIN`
variables. Then start it as usual:

```bash
npx --package @happyvertical/smrt-cli smrt app recover
```

Leave `NODE_ENV` unset for this command. The directory needs a `package.json`.
If you start the server with `SMRT_APP_ID` and have none, create one that
contains `{}`.

`app:recover` shows a link on that terminal and nowhere else. Open it on the same
machine once the application has started. It signs the existing owner in, in the
workspace the application was set up with, works once and expires after ten
minutes; run the command again for a new one. It never creates or replaces an
owner. The same steps help an owner who signs out later.

It refuses when nobody is [an owner of the installation](#local-owner), or when
several people are and the one who set the application up is not among them. It
then lists their ids; run it again with the person to sign in:

```bash
pnpm app:recover --user-id <id>
```

If nobody is, make the owner's user and membership active again, or give the
permission to an active member of the main workspace. The refusal prints that
workspace's id. Start the application once after the upgrade before you do this,
stop it, and run:

```bash
NODE_ENV=development DATABASE_TYPE=sqlite \
  DATABASE_URL="<data folder>/application.sqlite" \
  npx --package @happyvertical/smrt-cli smrt users:grant-installation-owner \
  --user-id <id> --main-tenant-id <id>
```

`NODE_ENV=development` is for this one command: in production mode the CLI refuses
a database whose build it cannot identify.

### Give app shell keys the assistant permission

**Breaking**, app shell on a computer only. A key made with `smrt app token` now
reaches only the tools its permissions cover. Before, any key could use the
builder, approval, transcript, Help and record tools. Those now need
`assistant.use`. Appearance, on-device model, phone and backup tools still need
`assistant.customize`, `inference.customize`, `phone-access.customize` and
`backup.customize`.

A connection you made without `assistant.use` lists fewer tools or none. Make a
new key, put it in that MCP client, then revoke the old one. Run this in the directory
you start the app from, with the same variables and `NODE_ENV` unset, as for
[the recovery link](#sign-the-local-owner-in):

```bash
npx --package @happyvertical/smrt-cli smrt app token --scopes assistant.use --label "Claude Desktop"
npx --package @happyvertical/smrt-cli smrt app token list
npx --package @happyvertical/smrt-cli smrt app token revoke <id>
```

To cover more, list the permissions together, such as
`--scopes assistant.use,backup.customize`. A key can only carry permissions its
owner holds. The `owner` and `admin` roles include all of these. A person who has
`installation.owner` on another role, such as `member`, needs them as well:
without them `smrt app token` answers `invalid_scope`.

The Claude and Codex engines in the assistant, and workbook import, make their
own keys with `assistant.use`, so the owner needs that permission and nothing
else changes. A desktop product that starts the MCP bridge itself with
`runLauncher` for an app shell passes `assistant.use` in its `scopes`.

### Pair phones again

Desktop applications with phone access only. Do this last, with the owner signed
in. A phone now acts only for the person who showed its pairing code, and only
while they own the installation. Phones paired before the upgrade have no such
person and get 503 `app_not_ready`. In **Settings → Phone access**, revoke each
one and pair it again. Do the same whenever a different person becomes the owner.

### Mail deletions table

For every application that uses `@happyvertical/smrt-messages`, also one that
followed the steps above for an earlier version. The change feed check of that
package keeps its records in a new table, `mail_deletions`. Create it **before
the new version serves requests**: stop the old processes, run `db:migrate` with
the new build (step 3), then start. Until the table exists:

- deleting a message, folder, attachment or mail account is refused, with an
  error that names the table and the command
- a `_changes` page that covers such a delete answers 500 for every caller, and
  `_events` closes at that point

Both work as soon as the table exists; clients go on from the cursor they have.
A delete made by a process of the previous version leaves no record, so its
entry is not served.

## Checks

- A cookie or bearer from before the upgrade is refused with 401.
- Someone signs in with an existing password, and with an existing PIN on a
  newly enrolled device. The first sign-in re-hashes the stored value.
- Each role can open the lists it should, and gets 403 on the others.
- One permitted and one refused write, through the application and through MCP.
- `SELECT object_type, method, last_error FROM _smrt_jobs WHERE status = 'failed'`
  shows no `Method not background-eligible`. A queued job with an unmarked method
  fails once, without a retry, and a due schedule moves to `status = 'error'`.
  Mark the method, deploy it to producers and workers, then call `retry()` on the
  job and `enable()` on the schedule.
- A search for text that contains `%` or `_` finds only that text.

## What cannot be undone

- **Schema.** In a self-hosted or cloud application, app shell included, the
  previous build refuses to start on the migrated database. Do not run its
  `db:migrate` or `migrate-schema` there: that lets it start again and stops the
  new build. In the `local` profile every start migrates, so a previous build
  still opens the data folder; replace every copy of it.
- **Sessions.** Ended sessions stay ended.
- **Passwords and PINs.** One used after the upgrade is re-hashed with the
  pepper and can only be checked with that same pepper. Lose or change it and
  each person needs a reset.
- **Permissions.** The seed does not record what it added, other than in its
  output. Keep that output; removing the grants again is manual.

To return to the previous version, restore the backup from step 2. Work done
since then is lost, so check the upgrade before you let people in.
