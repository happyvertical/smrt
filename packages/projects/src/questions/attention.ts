import {
  DURABLE_ATTENTION_MAX_ITEMS,
  type DurableAttentionUrgency,
  isDurableAttentionId,
} from '@happyvertical/smrt-attention';
import type { ExternalProjectRef } from '@happyvertical/smrt-types';
import {
  type ProjectQuestionsService,
  projectQuestionErrorCode,
} from './service.js';
import type {
  ProjectQuestionContext,
  ProjectQuestionRecord,
  ProjectQuestionTarget,
} from './types.js';

export interface ProjectQuestionsAttentionScope {
  readonly tenantId: string;
  readonly subject: string;
  readonly permissions: readonly string[];
}

export interface ProjectQuestionsAttentionRow {
  readonly id: string;
  readonly tenantId: string;
  readonly subject: string;
  readonly title: string;
  readonly projectId?: string;
  readonly projectName?: string;
  readonly externalProjectRef?: ExternalProjectRef;
  readonly kind: 'project-question';
  readonly raisedAt?: string;
  readonly urgency?: DurableAttentionUrgency;
}

export interface ProjectQuestionsAttentionSource {
  readonly id: 'project-questions';
  list(
    scope: ProjectQuestionsAttentionScope,
  ): Promise<readonly ProjectQuestionsAttentionRow[] | null>;
}

export interface ProjectQuestionsAttentionSourceOptions {
  service: ProjectQuestionsService;
  /**
   * Check the producer's local project ACL for this question target. Return
   * verified matching-tenant coordinates, true for a projectless item, or null
   * to withhold the item. Omit for exclusively projectless questions.
   */
  resolveProject?(input: {
    readonly scope: ProjectQuestionsAttentionScope;
    readonly target: ProjectQuestionTarget;
  }):
    | ProjectQuestionsAttentionProject
    | true
    | null
    | Promise<ProjectQuestionsAttentionProject | true | null>;
}

export interface ProjectQuestionsAttentionProject {
  readonly tenantId: string;
  readonly id: string;
  readonly name: string;
}

/** Publish pending questions assigned to the durable OAuth subject. */
export function createProjectQuestionsAttentionSource({
  service,
  resolveProject,
}: ProjectQuestionsAttentionSourceOptions): ProjectQuestionsAttentionSource {
  return {
    id: 'project-questions',
    async list(scope) {
      if (
        !isDurableAttentionId(scope?.tenantId) ||
        !isDurableAttentionId(scope?.subject)
      )
        return null;
      const { tenantId, subject } = scope;
      const context: ProjectQuestionContext = {
        tenantId,
        actor: { type: 'user', id: subject },
      };
      const rows = new Map<string, ProjectQuestionsAttentionRow>();
      const readPending = async (id: string) => {
        try {
          const question = await service.get(context, id);
          return isPendingFor(question, subject) ? question : null;
        } catch (error) {
          const code = projectQuestionErrorCode(error);
          if (code === 'forbidden' || code === 'not_found') return null;
          throw error;
        }
      };
      for (let offset = 0; offset < DURABLE_ATTENTION_MAX_ITEMS; ) {
        const limit = Math.min(200, DURABLE_ATTENTION_MAX_ITEMS - offset);
        let page: Awaited<ReturnType<ProjectQuestionsService['list']>>;
        try {
          page = await service.list(context, {
            owner: context.actor,
            status: 'pending',
            limit,
            offset,
          });
        } catch (error) {
          if (projectQuestionErrorCode(error) === 'forbidden') return null;
          throw error;
        }
        for (const candidate of page.items) {
          if (rows.has(candidate.id) || !isPendingFor(candidate, subject))
            continue;
          const question = await readPending(candidate.id);
          if (!question) continue;
          const project = resolveProject
            ? await resolveProject({ scope, target: question.target })
            : true;
          if (project !== true && project?.tenantId !== tenantId) continue;
          if (resolveProject) {
            const current = await readPending(question.id);
            if (current?.revision !== question.revision) continue;
          }
          const urgency = question.waiting?.urgency;
          rows.set(question.id, {
            id: `project-question-${question.id}`,
            tenantId,
            subject,
            title: question.waiting?.brief ?? question.prompt.slice(0, 1024),
            ...(project !== true &&
              project && { projectId: project.id, projectName: project.name }),
            ...(question.externalProjectRef && {
              externalProjectRef: question.externalProjectRef,
            }),
            kind: 'project-question',
            ...(question.askedAt && { raisedAt: question.askedAt }),
            ...(urgency && {
              urgency: urgency === 'urgent' ? 'critical' : urgency,
            }),
          });
        }
        offset += limit;
        if (offset >= page.total) break;
      }
      return [...rows.values()];
    },
  };
}

function isPendingFor(question: ProjectQuestionRecord, subject: string) {
  return (
    (question.status === 'open' || question.status === 'deferred') &&
    question.owner?.type === 'user' &&
    question.owner.id === subject
  );
}
