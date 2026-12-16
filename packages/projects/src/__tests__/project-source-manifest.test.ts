import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getTestManifestPath } from '@happyvertical/smrt-vitest';
import { describe, expect, it } from 'vitest';

describe('project source runtime contract', () => {
  it('generates only the two claim models and their collections', () => {
    const manifest = JSON.parse(readFileSync(getTestManifestPath(), 'utf8'));
    const objects: Record<string, { filePath?: string }> = manifest.objects;
    const claims = Object.entries(objects)
      .filter(([, object]) => object.filePath?.endsWith('/claims/models.ts'))
      .map(([key]) => key)
      .sort();

    expect(claims).toEqual([
      '@happyvertical/smrt-projects:WorkItemAssignment',
      '@happyvertical/smrt-projects:WorkItemAssignmentCollection',
      '@happyvertical/smrt-projects:WorkItemClaim',
      '@happyvertical/smrt-projects:WorkItemClaimCollection',
    ]);
  });

  it('retains managed timestamp projections on the issues and pull request models', () => {
    const checkedInManifest = new URL(
      '../manifest/manifest.json',
      import.meta.url,
    );
    for (const path of [checkedInManifest, getTestManifestPath()]) {
      const { objects } = JSON.parse(readFileSync(path, 'utf8'));
      const base = objects['@happyvertical/smrt-projects:RepositoryDiscussion'];
      expect(base.schema).toBeUndefined();
      expect(base.decoratorConfig.api).toBe(false);

      const workItem = objects['@happyvertical/smrt-projects:WorkItem'];
      expect(workItem.collection).toBe('issues');
      expect(workItem.decoratorConfig.api).toEqual({
        path: 'issues',
        include: ['list', 'get'],
      });
      for (const name of ['WorkItem', 'PullRequest']) {
        const model = objects['@happyvertical/smrt-projects:' + name];
        for (const key of ['created_at', 'updated_at']) {
          expect(model.fields[key]).toMatchObject({
            type: 'datetime',
            required: false,
          });
          expect(model.schema.columns[key]).toMatchObject({
            type: 'TIMESTAMP',
            notNull: true,
            default: 'current_timestamp',
          });
        }
        expect(model.fields).not.toHaveProperty('createdAt');
        expect(model.fields).not.toHaveProperty('updatedAt');
      }
    }
  });

  it('registers governance fields without a Vite or Vitest transform', () => {
    const env = { ...process.env };
    delete env.VITEST;
    delete env.__SMRT_VITEST_SETUP_OPTIONS__;
    const output = execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        `
      import { ObjectRegistry } from './packages/core/dist/index.js';
      await import('./packages/projects/src/index.ts');
      for (const [name, required] of Object.entries({
        Project: ['kind', 'projectTypeKey', 'capabilityOverrides', 'externalProjectRef'],
        ProjectQuestion: ['prompt', 'ownerId', 'revision', 'externalProjectRef'],
        ProjectDecision: ['decisionOptions', 'outcome', 'rationale'],
        ProjectGovernanceEvent: ['actorId', 'fromOwnerId', 'toOwnerId'],
        ProjectSpecification: ['cookbook', 'revision'],
        Workflow: ['name', 'tenantId'],
        Lane: ['workflowId', 'wipLimit', 'allowedTransitions', 'everUsed'],
        WorkItemType: ['name', 'tenantId'],
        WorkItemWorkflowDefault: ['scopeKey', 'workflowId', 'workItemTypeId'],
        WorkItemWorkflowPlacement: ['workflowId', 'laneId', 'workItemId'],
        DevelopmentRequest: ['title', 'intakeFingerprint'],
        WorkItemAssignment: ['tenantId', 'workItemId', 'profileId', 'groupId'],
        WorkItemRequest: ['tenantId', 'requestScope', 'digest', 'result'],
        WorkItemClaim: ['tenantId', 'workItemId', 'holderUserId', 'holderProfileId', 'generation', 'version', 'expiresAtMs'],
      })) {
        const fields = ObjectRegistry.getFields('@happyvertical/smrt-projects:' + name);
        for (const field of required) if (!fields.has(field)) throw new Error(name + ' missing ' + field);
      }
      console.log('source runtime fields registered');
    `,
      ],
      {
        cwd: fileURLToPath(new URL('../../../../', import.meta.url)),
        env,
        encoding: 'utf8',
      },
    );
    expect(output).toContain('source runtime fields registered');
  });

  it('registers board storage alongside the tracker recipe and keeps Project fields canonical', () => {
    const manifest = JSON.parse(
      readFileSync(
        new URL('../manifest/manifest.json', import.meta.url),
        'utf8',
      ),
    );
    const project = manifest.objects['@happyvertical/smrt-projects:Project'];
    const collection =
      manifest.objects['@happyvertical/smrt-projects:ProjectCollection'];
    const board = manifest.objects['@happyvertical/smrt-projects:ProjectBoard'];
    expect(collection.schema).toEqual(project.schema);
    expect(project.fields).not.toHaveProperty('projectId');
    expect(project.fields).not.toHaveProperty('statuses');
    expect(project.schema.columns.project_type_key).toMatchObject({
      type: 'TEXT',
      notNull: false,
    });
    expect(project.schema.columns.capability_overrides).toMatchObject({
      type: 'TEXT',
      notNull: false,
    });
    expect(project.schema.columns.external_project_ref).toMatchObject({
      type: 'JSON',
      notNull: false,
    });
    expect(
      manifest.objects['@happyvertical/smrt-projects:ProjectQuestion'].schema
        .columns.external_project_ref,
    ).toMatchObject({ type: 'TEXT', notNull: false });
    expect(board.schema.columns.project_id.type).toBe('UUID');
    expect(board.schema.columns.provider_project_id.type).toBe('TEXT');
    expect(
      manifest.objects['@happyvertical/smrt-projects:Repository'].fields
        .providerType.enum,
    ).toContain('forgejo');
    expect(board.fields.providerType.enum).toContain('forgejo');
    const recipe = manifest.recipes.find(
      ({ id }: { id: string }) => id === 'projects.tracker',
    );
    expect(recipe.models).toContain(
      '@happyvertical/smrt-projects:ProjectBoard',
    );
  });

  it('registers durable Work Item receipts as tenant scoped private storage', () => {
    const manifest = JSON.parse(
      readFileSync(
        new URL('../manifest/manifest.json', import.meta.url),
        'utf8',
      ),
    );
    const receipt =
      manifest.objects['@happyvertical/smrt-projects:WorkItemRequest'];
    expect(receipt.decoratorConfig).toMatchObject({
      tableName: 'work_item_requests',
      tenantScoped: { mode: 'required' },
      api: false,
      cli: false,
      mcp: false,
    });
    expect(receipt.schema.indexes).toContainEqual({
      name: 'work_item_requests_tenant_id_request_scope_idx',
      columns: ['tenant_id', 'request_scope'],
      unique: true,
    });
  });

  it('ships portable source schema with nullable participant integration and title', () => {
    const text = readFileSync(
      new URL('../manifest/manifest.json', import.meta.url),
      'utf8',
    );
    const manifest = JSON.parse(text);
    const request =
      manifest.objects['@happyvertical/smrt-projects:DevelopmentRequest'];
    expect(request.fields.integrationId.required).toBe(false);
    expect(request.schema.columns.integration_id).toMatchObject({
      type: 'UUID',
      notNull: false,
    });
    expect(request.schema.columns.title).toMatchObject({
      type: 'TEXT',
      notNull: false,
    });
    expect(request.schema.columns.intake_fingerprint).toMatchObject({
      type: 'TEXT',
      notNull: false,
    });
    expect(request.fields.status.enum).toContain('withdrawn');
    expect(text).not.toContain('/Users/');
    for (const name of [
      'ProjectQuestion',
      'ProjectDecision',
      'ProjectGovernanceEvent',
      'ProjectSpecification',
    ]) {
      expect(
        manifest.objects['@happyvertical/smrt-projects:' + name].schema
          .tableName,
      ).toBeTruthy();
    }
  });
});
