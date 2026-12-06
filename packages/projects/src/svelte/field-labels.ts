import type { ProjectItem } from '@happyvertical/projects';
import type { PreviewApproval } from '../models/delivery-control-plane.js';
import type {
  DeliveryEventType,
  DevelopmentRequestStatus,
  DevelopmentRequestVisibility,
} from '../types.js';
import { M } from './i18n.js';
import { L } from './strings.js';

const fieldLabels = {
  previewStatus: {
    pending: L['projects.ui.value_pending'],
    approved: L['projects.ui.value_approved'],
    rejected: L['projects.ui.value_rejected'],
    stale: M['projects.preview.status_stale'],
  } satisfies Record<PreviewApproval['status'], string>,
  boardItemKind: {
    Issue: M['projects.project_board.item_issue'],
    DraftIssue: M['projects.project_board.item_draft_issue'],
    PullRequest: M['projects.project_board.item_pull_request'],
  } satisfies Record<ProjectItem['type'], string>,
  requestStatus: {
    submitted: L['projects.ui.value_submitted'],
    triaged: L['projects.ui.value_triaged'],
    planned: L['projects.ui.value_planned'],
    in_progress: L['projects.ui.value_in_progress'],
    completed: L['projects.ui.value_completed'],
    declined: L['projects.ui.value_declined'],
    withdrawn: L['projects.ui.value_withdrawn'],
  } satisfies Record<DevelopmentRequestStatus, string>,
  requestVisibility: {
    requester: L['projects.ui.value_requester'],
    workspace: L['projects.ui.value_workspace'],
    public: L['projects.ui.value_public'],
    project_team: L['projects.ui.value_project_team'],
    internal: L['projects.ui.value_internal'],
  } satisfies Record<DevelopmentRequestVisibility, string>,
  requestType: {
    bug: L['projects.ui.value_bug'],
    feature: L['projects.ui.value_feature'],
    task: L['projects.ui.value_task'],
    support: L['projects.ui.value_support'],
  },
  requestOrigin: {
    'managed-app': L['projects.ui.value_managed-app'],
  },
  deliveryEventType: {
    work_linked: L['projects.ui.value_work_linked'],
    branch: L['projects.ui.value_branch'],
    pull_request: L['projects.ui.value_pull_request'],
    ci: L['projects.ui.value_ci'],
    preview: L['projects.ui.value_preview'],
    approval: L['projects.ui.value_approval'],
    deployment: L['projects.ui.value_deployment'],
    completed: L['projects.ui.value_completed'],
    rejected: L['projects.ui.value_rejected'],
  } satisfies Record<DeliveryEventType, string>,
} as const;

/** Match only the owning vocabulary of the value being displayed. */
export function fieldEnumLabel(
  t: (key: string) => string,
  field: keyof typeof fieldLabels,
  value: string,
  preserveUnknown = false,
): string {
  const keys: Readonly<Record<string, string>> = fieldLabels[field];
  if (Object.hasOwn(keys, value)) return t(keys[value]);
  return preserveUnknown && value ? value : t(L['projects.ui.value_other']);
}
