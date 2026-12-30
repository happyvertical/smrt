import {
  PROGRESSION_MAPPING_COVERAGES,
  type ProgressionContent,
  ProgressionEditorialValidationError,
  type ProgressionMappingContent,
  type ProgressionMappingSelector,
  type ProgressionSkill,
} from './progression-editorial-contracts.js';

const MAX_RECORDS = 20_000;
const KEY = /^[A-Za-z0-9._:@/-]{1,200}$/;

function invalid(message: string): never {
  throw new ProgressionEditorialValidationError(message);
}

export function editorialKey(value: string, label: string): string {
  if (typeof value !== 'string' || !KEY.test(value))
    invalid(`Invalid ${label}`);
  return value;
}

export function editorialRevision(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 1) invalid(`Invalid ${label}`);
  return value;
}

function text(value: string, label: string, max: number): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: reject non-whitespace control characters in editorial text.
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)
  )
    invalid(`Invalid ${label}`);
  return value;
}

function identityText(value: string, label: string): string {
  text(value, label, 150);
  if (value !== value.trim() || /[\t\r\n]/.test(value))
    invalid(`Invalid ${label}`);
  return value;
}

export function mappingSelector(input: ProgressionMappingSelector) {
  const { mappingRevision, editionKey, editionRevision } = input;
  if ((editionKey === undefined) !== (editionRevision === undefined))
    invalid('Mapping edition key and revision must be provided together');
  return {
    progressionKey: editorialKey(input.progressionKey, 'progression key'),
    revision: editorialRevision(input.revision, 'progression revision'),
    jurisdiction: identityText(input.jurisdiction, 'jurisdiction'),
    source: identityText(input.source, 'source'),
    effectivePeriod: identityText(input.effectivePeriod, 'effective period'),
    ...(editionKey === undefined || editionRevision === undefined
      ? {}
      : {
          editionKey: editorialKey(editionKey, 'edition key'),
          editionRevision: editorialRevision(
            editionRevision,
            'edition revision',
          ),
        }),
    ...(mappingRevision === undefined
      ? {}
      : {
          mappingRevision: editorialRevision(
            mappingRevision,
            'mapping revision',
          ),
        }),
  };
}

function list<T, R>(
  items: readonly T[],
  label: string,
  parse: (item: T) => R,
): R[] {
  if (!Array.isArray(items) || items.length > MAX_RECORDS)
    invalid(`Invalid ${label}`);
  return Array.from(items as readonly T[], (item) => {
    if (item === null || item === undefined) invalid(`Invalid ${label}`);
    return parse(item);
  });
}

function index<T>(
  items: readonly T[],
  key: (item: T) => string,
  label: string,
) {
  const result = new Map<string, T>();
  for (const item of items) {
    const id = key(item);
    if (result.has(id)) invalid(`Duplicate ${label}`);
    result.set(id, item);
  }
  return result;
}

function keys(values: readonly string[], label: string) {
  const parsed = list(values, label, (value) => editorialKey(value, label));
  if (new Set(parsed).size !== parsed.length) invalid(`Duplicate ${label}`);
  return parsed;
}

function consumePrerequisites(skills: readonly ProgressionSkill[]) {
  const dependencies = new Map<string, number>();
  const dependents = new Map(
    skills.map((skill) => [skill.skillKey, [] as string[]]),
  );
  for (const skill of skills) {
    dependencies.set(skill.skillKey, skill.prerequisiteSkillKeys.length);
    for (const prerequisite of skill.prerequisiteSkillKeys) {
      const refs = dependents.get(prerequisite);
      if (!refs) invalid('Unknown prerequisite skill');
      refs.push(skill.skillKey);
    }
  }
  const ready = skills
    .filter((skill) => !dependencies.get(skill.skillKey))
    .map((skill) => skill.skillKey);
  for (let i = 0; i < ready.length; i += 1) {
    for (const dependent of dependents.get(ready[i]) ?? []) {
      const remaining = (dependencies.get(dependent) ?? 0) - 1;
      dependencies.set(dependent, remaining);
      if (remaining === 0) ready.push(dependent);
    }
  }
  if (ready.length !== skills.length)
    invalid('Skill prerequisites contain a cycle');
}

function pair(key: string, rev: number | string) {
  return JSON.stringify([key, rev]);
}

export function progressionContent(
  input: ProgressionContent,
): Required<ProgressionContent> {
  const stages = list(input.stages, 'stages', (item) => ({
    stageKey: editorialKey(item.stageKey, 'stage key'),
    title: text(item.title, 'stage title', 500),
  }));
  const stageByKey = index(stages, (item) => item.stageKey, 'stage key');
  const skills = list(input.skills, 'skills', (item) => {
    const stageKeys = keys(item.stageKeys, 'skill stage key').sort();
    if (!stageKeys.length || stageKeys.some((key) => !stageByKey.has(key)))
      invalid('Skill requires known evidence stages');
    return {
      skillKey: editorialKey(item.skillKey, 'skill key'),
      skillRevision: editorialKey(item.skillRevision, 'skill revision'),
      title: text(item.title, 'skill title', 500),
      stageKeys,
      prerequisiteSkillKeys: keys(
        item.prerequisiteSkillKeys,
        'prerequisite key',
      ).sort(),
    };
  });
  const skillByKey = index(skills, (skill) => skill.skillKey, 'skill key');
  consumePrerequisites(skills);

  const lessons = list(
    input.lessons === undefined ? [] : input.lessons,
    'lessons',
    (item) => {
      const skillKeys = keys(item.skillKeys, 'lesson skill key');
      if (skillKeys.some((key) => !skillByKey.has(key)))
        invalid('Unknown lesson skill');
      return {
        lessonKey: editorialKey(item.lessonKey, 'lesson key'),
        title: text(item.title, 'lesson title', 500),
        skillKeys,
      };
    },
  );
  index(lessons, (item) => item.lessonKey, 'lesson key');

  const items = list(
    input.items === undefined ? [] : input.items,
    'items',
    (item) => {
      const skillRefs = list(
        item.skillRefs === undefined ? [] : item.skillRefs,
        'item skill references',
        (ref) => {
          const skill = skillByKey.get(ref.skillKey);
          if (
            !skill ||
            ref.skillRevision !== skill.skillRevision ||
            !skill.stageKeys.includes(ref.stageKey)
          )
            invalid('Unknown item skill revision or evidence stage');
          return {
            skillKey: ref.skillKey,
            skillRevision: ref.skillRevision,
            stageKey: ref.stageKey,
          };
        },
      );
      index(
        skillRefs,
        (ref) => pair(ref.skillKey, ref.stageKey),
        'item skill reference',
      );
      return {
        itemKey: editorialKey(item.itemKey, 'item key'),
        itemRevision: editorialRevision(item.itemRevision, 'item revision'),
        evidenceKey: editorialKey(item.evidenceKey, 'item evidence key'),
        ...(skillRefs.length ? { skillRefs } : {}),
      };
    },
  );
  const itemByRef = index(
    items,
    (item) => pair(item.itemKey, item.itemRevision),
    'item reference',
  );
  const editions = list(
    input.editions === undefined ? [] : input.editions,
    'editions',
    (item) => {
      const itemRefs = list(item.itemRefs, 'edition item references', (ref) => {
        const itemKey = editorialKey(ref.itemKey, 'item key');
        const itemRevision = editorialRevision(
          ref.itemRevision,
          'item revision',
        );
        if (!itemByRef.has(pair(itemKey, itemRevision)))
          invalid('Unknown edition item reference');
        return { itemKey, itemRevision };
      });
      return {
        editionKey: editorialKey(item.editionKey, 'edition key'),
        editionRevision: editorialRevision(
          item.editionRevision,
          'edition revision',
        ),
        itemRefs,
      };
    },
  );
  index(
    editions,
    (item) => pair(item.editionKey, item.editionRevision),
    'edition reference',
  );
  return {
    title: text(input.title, 'progression title', 500),
    stages,
    skills,
    lessons,
    items,
    editions,
  };
}

/** Compare pinned records shared with a previously committed snapshot. */
export function checkPinnedContent(
  current: Required<ProgressionContent>,
  prior: Required<ProgressionContent>,
) {
  const compare = <T>(
    entries: readonly T[],
    previous: readonly T[],
    identify: (entry: T) => string,
    label: string,
  ) => {
    const priorByRef = new Map(
      previous.map((item) => [identify(item), JSON.stringify(item)]),
    );
    for (const item of entries) {
      const pinned = priorByRef.get(identify(item));
      if (pinned !== undefined && pinned !== JSON.stringify(item))
        invalid(`Published ${label} changed; use a distinct revision`);
    }
  };
  compare(
    current.skills,
    prior.skills,
    (skill) => pair(skill.skillKey, skill.skillRevision),
    'skill revision',
  );
  compare(
    current.items,
    prior.items,
    (item) => pair(item.itemKey, item.itemRevision),
    'item revision',
  );
  compare(
    current.editions,
    prior.editions,
    (edition) => pair(edition.editionKey, edition.editionRevision),
    'edition revision',
  );
}

function sourceUrl(value: string): string {
  text(value, 'mapping source URL', 3000);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return invalid('Invalid mapping source URL');
  }
  if (
    value !== value.trim() ||
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username ||
    url.password
  )
    invalid('Invalid mapping source URL');
  return value;
}

function reviewDate(value: string | undefined): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    invalid('Invalid mapping review date');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  )
    invalid('Invalid mapping review date');
  return value;
}

export function mappingContent(
  input: ProgressionMappingContent,
  progression: Required<ProgressionContent>,
): ProgressionMappingContent {
  const { reviewStatus } = input;
  if (reviewStatus !== 'draft' && reviewStatus !== 'reviewed')
    invalid('Invalid mapping review status');
  let reviewedOn: string | undefined;
  if (reviewStatus === 'reviewed') reviewedOn = reviewDate(input.reviewedOn);
  else if (input.reviewedOn !== undefined)
    invalid('Draft mappings do not have a review date');

  const outcomes = list(input.outcomes, 'mapping outcomes', (outcome) => {
    if (
      outcome.localAddition !== undefined &&
      typeof outcome.localAddition !== 'boolean'
    )
      invalid('Invalid local addition flag');
    return {
      outcomeKey: editorialKey(outcome.outcomeKey, 'outcome key'),
      title: text(outcome.title, 'outcome title', 2000),
      ...(outcome.localAddition === undefined
        ? {}
        : { localAddition: outcome.localAddition }),
    };
  });
  const outcomeByKey = index(
    outcomes,
    (outcome) => outcome.outcomeKey,
    'outcome key',
  );
  const stagesBySkill = new Map(
    progression.skills.map((skill) => [
      skill.skillKey,
      new Set(skill.stageKeys),
    ]),
  );
  const decisions = list(input.decisions, 'mapping decisions', (decision) => {
    const { skillKey, stageKey, outcomeKey, coverage } = decision;
    if (!stagesBySkill.get(skillKey)?.has(stageKey))
      invalid('Unknown mapping skill or evidence stage');
    if (!PROGRESSION_MAPPING_COVERAGES.includes(coverage))
      invalid('Invalid mapping coverage');
    if (
      outcomeKey === null
        ? coverage !== 'absent'
        : !outcomeByKey.has(outcomeKey)
    )
      invalid('Mapping decision requires a known outcome or absent coverage');
    return {
      stageKey,
      skillKey,
      outcomeKey,
      coverage,
      ...(decision.note === undefined
        ? {}
        : { note: text(decision.note, 'decision note', 4000) }),
    };
  });
  index(
    decisions,
    (item) => JSON.stringify([item.skillKey, item.stageKey, item.outcomeKey]),
    'mapping decision',
  );
  const lessonOrder =
    input.lessonOrder === undefined
      ? undefined
      : keys(input.lessonOrder, 'lesson order key');
  const orderRationale =
    input.orderRationale === undefined
      ? undefined
      : text(input.orderRationale, 'lesson order rationale', 4000);
  if (lessonOrder) {
    const baseOrder = progression.lessons.map((lesson) => lesson.lessonKey);
    const lessonKeys = new Set(baseOrder);
    if (
      lessonOrder.length !== baseOrder.length ||
      lessonOrder.some((key) => !lessonKeys.has(key))
    )
      invalid('Local lesson order must contain every lesson exactly once');
    if (!orderRationale && lessonOrder.some((key, i) => key !== baseOrder[i]))
      invalid('Local lesson reorder requires a rationale');
  } else if (orderRationale !== undefined)
    invalid('Rationale requires local lesson order');

  return {
    reviewStatus,
    ...(reviewedOn === undefined ? {} : { reviewedOn }),
    ...(input.sourceUrl === undefined
      ? {}
      : { sourceUrl: sourceUrl(input.sourceUrl) }),
    outcomes,
    decisions,
    ...(lessonOrder === undefined ? {} : { lessonOrder }),
    ...(orderRationale === undefined ? {} : { orderRationale }),
  };
}
