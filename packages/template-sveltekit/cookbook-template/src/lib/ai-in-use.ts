import type { ConnectAiState } from '@happyvertical/smrt-svelte/connect-ai';

/** What the owner's saved choice is, and whether it can answer now. */
export interface AiInUse {
  /**
   * `local` a model this app runs, `built-in` the computer's own AI, `server` a
   * model server the owner set up, `api-key` an online service with their key.
   */
  kind:
    | 'none'
    | 'local'
    | 'built-in'
    | 'ollama'
    | 'server'
    | 'api-key'
    | 'chatgpt'
    | 'claude-code'
    | 'codex';
  ready: boolean;
}

/** The kinds whose details the AI settings form holds. */
const ON_THE_FORM: readonly AiInUse['kind'][] = ['ollama', 'server', 'api-key'];

/**
 * Read from Connect AI's own status only. Saved form details never decide it:
 * a key can stay saved while another AI is the one in use.
 */
export function aiInUse(
  info: ConnectAiState,
  savedMode: string | undefined,
): AiInUse {
  if (info.builtInModelActive !== undefined)
    return { kind: 'built-in', ready: info.builtInModelActive };
  if (info.managedModelActive !== undefined)
    return { kind: 'local', ready: info.managedModelActive };
  if (info.engine === 'api') {
    if (info.apiLocalProvider === 'ollama')
      return { kind: 'ollama', ready: info.apiReady };
    return {
      kind: savedMode === 'local' ? 'server' : 'api-key',
      ready: info.apiReady,
    };
  }
  if (info.engine === 'chatgpt')
    return { kind: 'chatgpt', ready: info.chatgpt.signedIn };
  if (info.engine) {
    const tool = info.tools.find((item) => item.tool === info.engine);
    return {
      kind: info.engine,
      ready: !!tool?.installed && tool.signedIn === true && tool.ready === true,
    };
  }
  // The chosen model on this computer has changed or gone: the host reports the
  // choice without an engine. What is saved on the form may be another service.
  return { kind: info.selection ? 'local' : 'none', ready: false };
}

/** The form's saved method when it is the one in use; `''` selects nothing. */
export function selectedMode(
  current: AiInUse | undefined,
  savedMode: string | undefined,
): string {
  if (!current || !savedMode) return '';
  if (current.kind === 'none') return savedMode === 'off' ? savedMode : '';
  return ON_THE_FORM.includes(current.kind) && savedMode !== 'off'
    ? savedMode
    : '';
}
