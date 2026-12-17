import type { AppExperienceTask } from '../../engine/definition.ts';
import { can } from './access.ts';
import { modelHref } from './menu.ts';
import type { Description } from './types.ts';

type TaskAccess = Pick<
  Description,
  'models' | 'staff' | 'access' | 'mode' | 'salePosting'
>;

/** The layout describes only readable models. Write tasks also need create access. */
export function canOpenTask(
  description: TaskAccess,
  task: AppExperienceTask,
): boolean {
  if (!Object.hasOwn(description.models, task.model)) return false;
  if (task.kind === 'browse') return true;
  if (!can(description, task.model, 'create')) return false;
  if (
    description.salePosting?.sale.model === task.model &&
    (description.staff || description.mode !== 'live')
  )
    return false;
  return (
    task.kind !== 'related' ||
    Object.hasOwn(description.models, task.parentModel)
  );
}

export function taskHref(task: AppExperienceTask): string {
  switch (task.kind) {
    case 'browse':
      return modelHref(task.model);
    case 'create':
      return `${modelHref(task.model)}/new`;
    case 'related':
      return `${modelHref(task.parentModel)}?task=${encodeURIComponent(task.id)}`;
  }
}

export function parentPickerTask(
  description: Description,
  model: string,
  id: string | null,
) {
  if (!id) return null;
  return (
    description.experience?.tasks.find(
      (task): task is Extract<AppExperienceTask, { kind: 'related' }> =>
        task.kind === 'related' &&
        task.id === id &&
        task.parentModel === model &&
        canOpenTask(description, task),
    ) ?? null
  );
}
