import {
  type AgentEngineDeps,
  runAgentTurn as runInferenceAgentTurn,
} from '@happyvertical/smrt-inference/server';
import type { TurnEvent, TurnStop } from '../../assistant/events.ts';
import {
  reportLink,
  reportPresentation,
  toolSummary,
} from '../../assistant/tool-summary.ts';
import type { AssistantThread } from '../../objects/AssistantThread.ts';
import type { AgentTool } from '../agent-cli/tools.ts';
import { getApprovalView } from '../approvals.ts';
import { subscribe } from '../events.ts';
import type { Principal } from '../owner.ts';
import { assistantAnswer, MAX_ANSWER_CHARS } from './answer-boundary.ts';
import { BLANK_SETUP_CONTEXT, systemPrompt, turnInput } from './guidance.ts';
import {
  assistantMode,
  LIVE_MODE,
  type ModeContext,
  STRUCTURAL_TOOLS,
} from './scope.ts';
import { appendMessage, isFirstSetupTurn, lastCliSession } from './threads.ts';
import { ASSISTANT_DENIED_TOOLS } from './turn.ts';

export {
  type AgentEngineDeps,
  type AgentTurnLimits,
  DEFAULT_AGENT_LIMITS,
  tokenFailureMessage,
} from '@happyvertical/smrt-inference/server';

const ADDENDUM = `
## How you are connected

You run as a headless helper inside the person's app. Your only tools are the
app's own tools (the app builder and the app's records). You have no shell, no
files and no web. If a tool answers \`pending_approval\`, the change is waiting
for the person's Approve or Deny card: say in one sentence what is waiting, then
stop. Do not call it again and do not look for another way to apply it.`;

export function agentSystemPrompt(mode: ModeContext = LIVE_MODE): string {
  return `${systemPrompt(mode)}\n${ADDENDUM}`;
}

export interface AgentTurnOptions {
  principal: Principal;
  thread: AssistantThread;
  text: string;
  tool: AgentTool;
  mcpUrl: string;
  signal: AbortSignal;
  emit(event: TurnEvent): void;
  deps: AgentEngineDeps;
}

/** Shell persistence, draft targeting and approval presentation for the shared engine. */
export async function runAgentTurn(
  options: AgentTurnOptions,
): Promise<TurnStop> {
  const setup = await isFirstSetupTurn(options.principal, options.thread);
  let changedIn: ModeContext | null = null;
  let showBlock = false;
  let pendingAnswer = '';
  let answerOverflow = false;
  const stop = await runInferenceAgentTurn({
    ...options,
    emit(event) {
      if (event.type === 'text') {
        if (!answerOverflow) {
          if (pendingAnswer.length + event.delta.length > MAX_ANSWER_CHARS)
            answerOverflow = true;
          else pendingAnswer += event.delta;
        }
        return;
      }
      if (
        event.type === 'done' &&
        event.stop === 'complete' &&
        !answerOverflow
      ) {
        const delta = assistantAnswer(pendingAnswer, 'legacy');
        if (delta) options.emit({ type: 'text', delta });
      }
      if (event.type === 'done' && changedIn) {
        // The reply ends in the "N changes waiting" block (see turn.ts).
        changedIn = null;
        showBlock = true;
        options.emit({ type: 'changes_block' });
      }
      if (event.type === 'tool_result') {
        const { details, ...rest } = event;
        const copy = details?.copy;
        options.emit({
          ...rest,
          ...(details?.report
            ? {
                report: details.report as NonNullable<
                  Extract<TurnEvent, { type: 'tool_result' }>['report']
                >,
              }
            : {}),
          ...(details?.cliReportFailure === true
            ? { cliReportFailure: true as const }
            : {}),
          ...(copy === 'live' || copy === 'draft' ? { copy } : {}),
        });
      } else options.emit(event);
    },
    host: {
      appendMessage: (message) => {
        if (
          message.role === 'tool' &&
          message.meta &&
          'name' in message.meta &&
          message.meta.name === 'app_runreport'
        ) {
          const { report: _report, ...meta } =
            message.meta as typeof message.meta & { report?: unknown };
          return appendMessage(options.thread, {
            ...message,
            content: meta.summary,
            meta,
          });
        }
        return appendMessage(options.thread, message);
      },
      lastSession: () =>
        lastCliSession(options.thread.id as string, options.tool),
      async guidance() {
        const mode = await assistantMode(options.principal);
        return {
          systemPrompt: setup
            ? `${agentSystemPrompt(mode)}\n\n${BLANK_SETUP_CONTEXT}`
            : agentSystemPrompt(mode),
          prompt: turnInput(options.text, mode),
        };
      },
      allowTool: (name) => !ASSISTANT_DENIED_TOOLS.has(name),
      approvals: {
        subscribe: (listener) =>
          subscribe((event) => {
            // `unknown` (#5486) is not a decision: the hold keeps waiting.
            if (event.type === 'approval' && event.status !== 'unknown')
              listener({ ...event, status: event.status });
          }),
        get: getApprovalView,
      },
      async describeResult({ name, text, ok, approvalId }) {
        const summary = approvalId
          ? 'Waiting for your decision'
          : toolSummary(name, text, ok);
        const mode = approvalId ? null : await assistantMode(options.principal);
        const structural = STRUCTURAL_TOOLS.has(name);
        const copy: undefined = undefined;
        if (mode && structural && ok) changedIn = mode;
        const report = reportPresentation(name, text, ok);
        return {
          summary,
          details: {
            ...(name === 'app_runreport' && !ok
              ? { cliReportFailure: true }
              : {}),
            ...(copy ? { copy } : {}),
            ...(report
              ? {
                  report,
                  ...(reportLink(report.href)
                    ? { reportHref: report.href }
                    : {}),
                }
              : {}),
          },
        };
      },
      async completionNote() {
        return null;
      },
    },
  });
  // After the engine's own messages, so the stored order matches the screen.
  if (showBlock)
    await appendMessage(options.thread, {
      role: 'assistant',
      content: '',
      meta: { block: 'changes' },
    });
  return stop;
}
