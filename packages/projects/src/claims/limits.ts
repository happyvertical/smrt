/** Longest accepted value of each optional claim attribution field. */
export const WORK_ITEM_CLAIM_ATTRIBUTION_LIMITS = {
  runtime: 128,
  session: 256,
  branch: 256,
  worktree: 1024,
  reason: 1024,
  handoff: 8192,
} as const;
