export const INSPECT_MODEL_TOOL = 'app_inspect_assistant_model';
export const PROPOSE_MODEL_TOOL = 'app_propose_assistant_model';
export function isModelReviewTool(name: string): boolean {
  return name === INSPECT_MODEL_TOOL || name === PROPOSE_MODEL_TOOL;
}

export const INFERENCE_SETTINGS_HREF = '/settings/inference';
const PROPOSAL_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function modelReviewHref(id: unknown): string | undefined {
  return typeof id === 'string' && PROPOSAL_ID.test(id)
    ? `${INFERENCE_SETTINGS_HREF}?modelReview=${id}`
    : undefined;
}
