import { AGENT_TOOL_INFO, isAgentTool } from './agent-cli/tools.js';
import {
  type InferenceTranslate,
  knownInferenceText,
} from './i18n/presentation.js';

/** Browser-safe engine identity shared by settings and execution adapters. */
export type InferenceEngineId = 'api' | 'chatgpt' | 'claude-code' | 'codex';

/** Plain product names shared by browser settings and server status. */
export function engineLabel(
  engine: InferenceEngineId,
  translate?: InferenceTranslate,
): string {
  if (engine === 'chatgpt') return 'ChatGPT';
  return isAgentTool(engine)
    ? AGENT_TOOL_INFO[engine].label
    : knownInferenceText('your API key', translate);
}
