# Project types and capabilities

`Project.kind` categorizes work as client, product, or internal.
`Project.projectTypeKey` selects a host's project type preset, such as `job`.
Governance uses `projectType` for its qualified SMRT class discriminator,
such as `@happyvertical/smrt-projects:Project`.

Create one registry per host. A type references capability keys. A capability
declares permission requirements and optional tabs, cookbook recipe mounts,
and operations. Tab keys and recipe IDs are unique within the registry.
Operation names are unique within their capability, so two capabilities can
both have a `list` operation. Use stable lowercase identifiers such as
`field-service` and `jobs.files`.

```ts
import { createDefaultProjectTypeRegistry } from '@happyvertical/smrt-projects/project-types';

const registry = createDefaultProjectTypeRegistry({
  capabilities: [
    {
      key: 'job-files',
      permission: 'jobfiles.list',
      tabs: [{ key: 'job-files', label: 'Files', permission: 'jobfiles.list' }],
      recipes: [{ id: 'jobs.files', permission: 'jobfiles.list' }],
      operations: [{ name: 'publish', permission: 'jobfiles.publish' }],
    },
  ],
  types: [
    { key: 'field-service', label: 'Field service', capabilities: ['questions', 'job-files'] },
  ],
});
```

The default `job` preset includes questions, work orders, materials, supplier
RFQs, time, and job costing. It uses the existing `projects.questions` recipe
and operation permissions. Hosts choose which domain capabilities to support,
associate tab keys with their own routes, and resolve recipe IDs to the
cookbook recipes they have installed. Project-scoped mounts load records in
the current tenant and project. Use `createProjectTypeRegistry` for a
host-defined catalog.

## Configuration and hydration

Authorize the caller for project configuration in the host before binding its
registry around the server write. The binding uses `withProjectTypeRegistry(tenantId,
registry, run)` from `@happyvertical/smrt-projects` inside the active tenant
context. Pass `null` for a global project with no active tenant. To write a
built-in preset such as `job`, explicitly bind `createDefaultProjectTypeRegistry()`.

The model requires this binding when either configuration field changes and
validates the new selection against the bound registry. Generated CRUD with
ordinary project permissions can create a base project and edit the header
of an existing project with its configuration intact. A header-only create
disambiguates derived slugs. For an explicit key, use `update` or look up the
stored project with `getOrUpsert({ slug, ...headerFields })` to preserve its configuration.

```ts
const configuration = registry.validateSelection({
  projectTypeKey: 'field-service',
  capabilityOverrides: { disable: ['questions'] },
});
```

Assign the key to `project.projectTypeKey` and set override data with
`project.setCapabilityOverrides(configuration.capabilityOverrides)`. The
`capabilityOverrides` model field stores nullable JSON text for generated
CRUD. On existing projects, update only the fields the caller changed.
The override lists `enable` and `disable` accept registered capability keys.
They are independent of the project's `kind`. Duplicates, conflicting
overrides, and unregistered keys are rejected on writes. Reads keep displaying
the base project when persisted type or override data is unfamiliar or
malformed. Preserve the raw selection so a host that supports it can still
resolve it after a rolling deployment. A missing type with no overrides
exposes no extensions.

## Resolve the interface and enforce access on operations

Load the project through the host's project access policy first. Pass a
request-scoped authorizer to `registry.resolve(project.getProjectTypeSelection(), permit)`. The resolver
includes a capability only when `permit` returns `true` for its permission.
The host separately grants the permission of each tab, recipe, and operation
before the resolver advertises it. Use the returned tabs and recipes to
present navigation or mount an installed recipe for that project.

Every operation checks its permission again on the server. Work and cookbook
hosts can wire `permitOperation` into their shared
`@happyvertical/smrt-core/operation-surface` authorization hook. For a surface
bound to a project and one capability, the permit callback looks like this.

```ts
const surface = createOperationSurface({
  operations,
  run,
  permit: ({ operation, context }) =>
    registry.permitOperation(project.getProjectTypeSelection(), 'job-files', operation, ({ permission }) =>
      authorizeProjectOperation(context, project, permission),
    ),
});
```

Here `project` is server-loaded, `context` comes from the authenticated
principal, and `authorizeProjectOperation` checks both resource access and the
permission slug under the active tenant. HTTP, MCP, CLI, and WebMCP can use
the same operation surface. The browser tools run through the host's
authenticated HTTP client. When mounting the existing questions recipe,
keep its project or record-level authorization and tenant scope in
`ProjectQuestionsService`. Project-type selection adds eligibility checks to
the currently mounted service's authorization.
