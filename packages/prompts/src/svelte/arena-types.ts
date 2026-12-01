/** Browser-only presentation shapes. Structurally match the server service. */
export type PromptArenaJsonInput =
  | null
  | boolean
  | number
  | string
  | PromptArenaJsonInput[]
  | { [key: string]: PromptArenaJsonInput };
export interface PromptArenaRunnerView {
  key: string;
  template: string;
  fixtures: Array<{ id: string; label: string }>;
}
export interface PromptArenaView {
  id: string;
  key: string;
  pairs: Array<{
    id: string;
    input: PromptArenaJsonInput;
    status: 'complete' | 'failed';
    outputs: Array<{ side: 'A' | 'B'; text?: string; failed: boolean }>;
    decision?: 'A' | 'B' | 'tie';
    variants?: Array<{
      side: 'A' | 'B';
      variant: 'current' | 'draft';
      runId: string;
      usageIds: string[];
    }>;
  }>;
}
export interface PromptArenaScoreView {
  variant: 'current' | 'draft';
  wins: number;
  judgedPairs: number;
  winRate: number | null;
  tokens: number;
  cost: number;
  uncostedCalls: number;
  latencyMs: number;
}
export interface PromptArenaRunRequest {
  key: string;
  draft: string;
  inputs: Array<{ fixtureId: string } | { input: PromptArenaJsonInput }>;
}
