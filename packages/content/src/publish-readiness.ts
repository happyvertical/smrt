import { contentTokenText } from './svelte/interface-text.js';

export interface PublishReadinessRequirement {
  label: string;
  blocking: boolean;
  missing: boolean;
  stale?: boolean;
  satisfied: boolean;
  latestStatus: string | null;
}

export interface PublishReadinessProfile {
  profileKey: string;
  ready: boolean;
  complete: boolean;
  requirements: PublishReadinessRequirement[];
}

export interface ContentPublishReadinessState {
  level: 'ready' | 'advisory' | 'blocked';
  title: string;
  message: string;
  details: string[];
  disableSave: boolean;
}

export interface EvaluateContentPublishReadinessOptions {
  /** Request-local presentation only; readiness policy and save gating are unaffected. */
  translate?: (key: string, variables?: Record<string, unknown>) => string;
  status?: string | null;
  contentId?: string | null;
  reviewProfileKey: string;
  reviewProfiles?: PublishReadinessProfile[] | null;
  enforce?: boolean;
}

function describeRequirement(
  requirement: PublishReadinessRequirement,
  translate?: EvaluateContentPublishReadinessOptions['translate'],
): string {
  if (requirement.missing) {
    return readinessText(
      'content.readiness.missing',
      '{label}: not run yet',
      { label: requirement.label, status: requirement.latestStatus },
      translate,
    );
  }

  if (requirement.stale) {
    return readinessText(
      'content.readiness.stale',
      '{label}: stale, rerun required',
      { label: requirement.label, status: requirement.latestStatus },
      translate,
    );
  }

  if (requirement.latestStatus) {
    return readinessText(
      'content.readiness.status',
      '{label}: {status}',
      {
        label: requirement.label,
        status: contentTokenText(
          requirement.latestStatus,
          (key) => translate?.(key) ?? key,
        ),
      },
      translate,
    );
  }

  return readinessText(
    'content.readiness.unsatisfied',
    '{label}: not satisfied',
    { label: requirement.label, status: requirement.latestStatus },
    translate,
  );
}

export function evaluateContentPublishReadiness(
  options: EvaluateContentPublishReadinessOptions,
): ContentPublishReadinessState | null {
  if (options.status !== 'published') {
    return null;
  }

  const enforce = options.enforce === true;

  if (!options.contentId || options.contentId === 'new') {
    return {
      level: enforce ? 'blocked' : 'advisory',
      title: readinessText(
        'content.readiness.copy_1',
        'Publication Needs A Saved Draft',
        undefined,
        options.translate,
      ),
      message: readinessText(
        'content.readiness.copy_2',
        'Save this governed content first so reviews can run before publication.',
        undefined,
        options.translate,
      ),
      details: [],
      disableSave: enforce,
    };
  }

  const profile = (options.reviewProfiles || []).find(
    (candidate) => candidate.profileKey === options.reviewProfileKey,
  );

  if (!profile) {
    return {
      level: 'ready',
      title: readinessText(
        'content.readiness.copy_3',
        'No Publish Profile Configured',
        undefined,
        options.translate,
      ),
      message: readinessText(
        'content.readiness.copy_4',
        'No publication review profile is configured, so publish readiness is not being enforced here.',
        undefined,
        options.translate,
      ),
      details: [],
      disableSave: false,
    };
  }

  const unsatisfiedBlocking = profile.requirements.filter(
    (requirement) => requirement.blocking && !requirement.satisfied,
  );
  if (unsatisfiedBlocking.length > 0) {
    return {
      level: enforce ? 'blocked' : 'advisory',
      title: enforce
        ? readinessText(
            'content.readiness.copy_5',
            'Blocking Reviews Must Pass',
            undefined,
            options.translate,
          )
        : readinessText(
            'content.readiness.copy_6',
            'Blocking Reviews Are Not Satisfied',
            undefined,
            options.translate,
          ),
      message: enforce
        ? readinessText(
            'content.readiness.copy_7',
            'Resolve the blocking review requirements before publishing this content.',
            undefined,
            options.translate,
          )
        : readinessText(
            'content.readiness.copy_8',
            'This content can still be published, but blocking review requirements are not yet satisfied.',
            undefined,
            options.translate,
          ),
      details: unsatisfiedBlocking.map((requirement) =>
        describeRequirement(requirement, options.translate),
      ),
      disableSave: enforce,
    };
  }

  const incompleteRequirements = profile.requirements.filter(
    (requirement) => !requirement.satisfied,
  );
  if (incompleteRequirements.length > 0 || !profile.complete) {
    return {
      level: 'advisory',
      title: readinessText(
        'content.readiness.copy_9',
        'Some Reviews Are Still Pending',
        undefined,
        options.translate,
      ),
      message: readinessText(
        'content.readiness.copy_10',
        'Blocking requirements are satisfied, but some advisory reviews are still missing or need follow-up.',
        undefined,
        options.translate,
      ),
      details: incompleteRequirements.map((requirement) =>
        describeRequirement(requirement, options.translate),
      ),
      disableSave: false,
    };
  }

  return {
    level: 'ready',
    title: readinessText(
      'content.readiness.copy_11',
      'Ready To Publish',
      undefined,
      options.translate,
    ),
    message: readinessText(
      'content.readiness.copy_12',
      'All configured review requirements for this publication profile are satisfied.',
      undefined,
      options.translate,
    ),
    details: [],
    disableSave: false,
  };
}

function readinessText(
  key: string,
  fallback: string,
  variables: Record<string, unknown> | undefined,
  translate?: EvaluateContentPublishReadinessOptions['translate'],
): string {
  const text = translate?.(key, variables);
  return text && text !== key
    ? text
    : fallback.replace(/\{(\w+)\}/g, (_, name: string) =>
        String(variables?.[name] ?? ''),
      );
}
