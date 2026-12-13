// The packaged system prompt. Bundled as a string (Vite `?raw`), so a built
// server needs no file beside it.
import {
  definePrompt,
  type ResolvedPrompt,
  type ResolvePromptOptions,
  resolvePrompt,
} from '@happyvertical/smrt-prompts';
import guidance from '../../assistant/guidance/system.md?raw';
import { manualInstruction } from '../manual.ts';
import { LIVE_MODE, type ModeContext } from './scope.ts';

/** The registered key of the assistant's system prompt (#5005). */
export const ASSISTANT_PROMPT_KEY = 'app-shell.assistant.system';

/** The run definition key of one assistant turn (#5005). */
export const ASSISTANT_TURN_DEFINITION_KEY = 'app-shell.assistant.turn';

/**
 * The assistant's system guidance, registered so an app or tenant can layer
 * an override over the packaged text. The mode line is not part of it: it
 * changes with the turn and is appended by {@link composeSystemPrompt}. The
 * prompt declares the tier the assistant asks for (`good`); the owner's
 * `SMRT_APP_SHELL_ASSISTANT_TIER` setting overrides it where the model is built.
 */
export const assistantSystemPrompt = definePrompt({
  key: ASSISTANT_PROMPT_KEY,
  template: guidance.trim(),
  ai: { profile: 'good' },
  editable: { template: true, profile: false, model: false, params: false },
});

/** The one line that tells the model where its structural changes go right now. */
export function modeLine(mode: ModeContext): string {
  const head =
    'Mode: structural changes you make (models, fields, reports, loads, merges) are collected as changes waiting; the owner reviews and applies them, and you cannot apply. The live app is unchanged until they do. Records you list, create or change are the real ones and take effect at once.';
  const card = mode.scope.reviseCardId;
  if (card)
    return `${head} This turn is about ONE waiting change (id ${card}), which the owner commented on. If they ask for something different, replace that change with change_revise; you cannot apply it, add other changes or touch other cards. Answer in one or two plain sentences.`;
  if (!mode.waiting) return head;
  return `${head} ${mode.waiting} change${mode.waiting === 1 ? ' is' : 's are'} already waiting; what you describe includes them.`;
}

/** The packaged guidance text, before any layer is applied. */
export function packagedGuidance(): string {
  return guidance;
}

/** `guidance` with the mode line for `mode`: what the model is told. */
export function composeSystemPrompt(
  text: string,
  mode: ModeContext = LIVE_MODE,
): string {
  // A product that ships Help also gives the assistant its `manual_search`.
  const help = manualInstruction();
  return `${text.trim()}\n\n## Where you are working right now\n\n${modeLine(mode)}${
    help ? `\n\n## Help\n\n${help}` : ''
  }`;
}

/** The system prompt every assistant turn starts from, with the mode line for `mode`. */
export function systemPrompt(mode: ModeContext = LIVE_MODE): string {
  return composeSystemPrompt(guidance, mode);
}

/**
 * The assistant prompt as this tenant sees it: the packaged text, config and
 * stored app and tenant overrides, resolved through `resolvePrompt`. A
 * database that cannot hold overrides resolves the layers that need none.
 */
export async function resolveAssistantPrompt(
  options: Pick<ResolvePromptOptions, 'db' | 'tenantId'> = {},
): Promise<ResolvedPrompt> {
  try {
    return await resolvePrompt(ASSISTANT_PROMPT_KEY, options);
  } catch (error) {
    if (!options.db) throw error;
    return resolvePrompt(ASSISTANT_PROMPT_KEY, {
      ...(options.tenantId !== undefined ? { tenantId: options.tenantId } : {}),
    });
  }
}

/** Product-owned context for the first real reply to the setup greeting. */
export const BLANK_SETUP_CONTEXT =
  'Setup context: the owner chose to start with a blank app. The app asked what they would like to build. Treat their message as the start of setting up their app.';

/** Current app state travels on every turn, including resumed CLI sessions.
 * Keep this transient: the stored conversation remains the person's words.
 */
export function turnInput(text: string, mode: ModeContext): string {
  return `${text}\n\n<app-context>\n${modeLine(mode)}\n</app-context>`;
}
