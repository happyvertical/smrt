import {
  createOperationSurface,
  type HostOperationDefinition,
  OperationError,
  type OperationErrorCode,
  type RecipeSurfaceDefinition,
} from '@happyvertical/smrt-core/operation-surface';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  RuntimeReportHttpError,
  type RuntimeReportServerOptions,
  runRuntimeReportForPrincipal,
} from './runtime-server.js';

const READ = 'runtimereports.read';
const operations = [
  {
    name: 'run',
    tool: 'runtime_report_run',
    description: 'Run a saved report against the data you can read.',
    permission: READ,
    effect: 'read',
    idempotent: true,
    openWorld: false,
    http: { method: 'POST', path: '/runtime-reports/run' },
    cli: { command: ['runtime-reports', 'run'] },
    inputSchema: {
      type: 'object',
      properties: {
        reportId: { type: 'string', minLength: 1, maxLength: 100 },
      },
      required: ['reportId'],
      additionalProperties: false,
    },
  },
] as const satisfies readonly HostOperationDefinition[];

const errors: Partial<Record<number, OperationErrorCode>> = {
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  422: 'invalid',
};

/** Package-owned operations over saved, tenant-scoped runtime reports. */
export function runtimeReportsRecipeSurface(
  options?: RuntimeReportServerOptions,
): RecipeSurfaceDefinition {
  return {
    recipeId: 'reports.runtime',
    operations,
    permissions: [
      {
        slug: READ,
        name: 'Read saved reports',
        description: 'Run saved reports over permitted sources.',
        category: 'reports',
      },
    ],
    create: async (host, hooks) =>
      createOperationSurface<string>({
        operations,
        ...hooks,
        async run(_name, { tenantId, actor }, { reportId }) {
          const permissions = host.permissions?.();
          if (!permissions?.includes(READ)) {
            throw new OperationError('forbidden', 'Report access denied.');
          }
          try {
            const result = await runRuntimeReportForPrincipal(
              reportId as string,
              {
                db: (await host.database()) as DatabaseInterface,
                userId: actor.id,
                tenantId,
                permissions,
              },
              options,
            );
            return { ...result };
          } catch (error) {
            if (error instanceof RuntimeReportHttpError) {
              const code = errors[error.status];
              if (code)
                throw new OperationError(code, 'Unable to run this report.');
            }
            throw error;
          }
        },
      }),
  };
}
