// Assistant threads in shell.db. Every read and write is scoped to the owner's
// user id, so a thread id from another user is a 404, never a leak.
import { createHash } from 'node:crypto';
import type { AIMessage, AIToolCall } from '@happyvertical/ai';
import type { DatabaseInterface } from '@happyvertical/sql';
import { englishTranslate } from '../../../i18n/translate.js';
import type { ThreadMessage, ThreadSummary } from '../../assistant/events.ts';
import { shownSummary } from '../../assistant/tool-summary.ts';
import {
  type AssistantMessage,
  AssistantMessageCollection,
  type AssistantRole,
} from '../../objects/AssistantMessage.ts';
import {
  type AssistantThread,
  AssistantThreadCollection,
} from '../../objects/AssistantThread.ts';
import { getShellDb } from '../host.ts';
import type { Principal } from '../owner.ts';

/** Messages replayed to the model per turn (older ones stay stored). */
export const HISTORY_MESSAGES = 40;
/** A stored tool result is cut to this before it goes back to the model. */
export const HISTORY_TOOL_CHARS = 6_000;

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value ?? '');
}

async function threadsColl() {
  return AssistantThreadCollection.create({ db: await getShellDb() });
}
async function messagesColl() {
  return AssistantMessageCollection.create({ db: await getShellDb() });
}

export async function createThread(
  ownerId: string,
  title: string,
): Promise<AssistantThread> {
  const now = new Date().toISOString();
  const row = await (await threadsColl()).create({
    ownerId,
    title: title.slice(0, 80),
    createdAt: now,
    updatedAt: now,
  });
  await row.save();
  return row;
}

/** The owner's thread, or null (missing or someone else's). */
export async function getThread(
  ownerId: string,
  id: string,
): Promise<AssistantThread | null> {
  const row = await (await threadsColl()).get(id);
  return row && row.ownerId === ownerId ? row : null;
}

export async function listThreads(ownerId: string): Promise<ThreadSummary[]> {
  const rows = await (await threadsColl()).list({
    where: { ownerId },
    limit: 200,
  });
  return rows
    .map((r) => ({
      id: r.id as string,
      title: r.title,
      updatedAt: iso(r.updatedAt),
    }))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

export interface NewMessage {
  role: AssistantRole;
  content: string;
  toolCalls?: AIToolCall[];
  toolCallId?: string;
  /** A tool chip, or (assistant messages) `{ cliSession: { tool, id } }`. */
  meta?:
    | ThreadMessage['tool']
    | { cliSession: { tool: string; id: string } }
    | { block: 'changes' }
    | { source: 'blank-setup' };
}

export async function appendMessage(
  thread: AssistantThread,
  message: NewMessage,
): Promise<AssistantMessage> {
  const coll = await messagesColl();
  const last = (
    await coll.list({
      where: { threadId: thread.id as string },
      orderBy: 'seq DESC',
      limit: 1,
    })
  )[0];
  const row = await insertMessage(
    coll,
    thread.id as string,
    (last?.seq ?? 0) + 1,
    message,
  );
  thread.updatedAt = new Date().toISOString();
  await thread.save();
  return row;
}

async function insertMessage(
  coll: AssistantMessageCollection,
  threadId: string,
  seq: number,
  message: NewMessage,
): Promise<AssistantMessage> {
  const row = await coll.create({
    threadId,
    seq,
    role: message.role,
    content: message.content,
    toolCalls: message.toolCalls ? JSON.stringify(message.toolCalls) : '',
    toolCallId: message.toolCallId ?? '',
    meta: message.meta ? JSON.stringify(message.meta) : '',
    createdAt: new Date().toISOString(),
  });
  await row.save();
  return row;
}

const SETUP_LABEL = englishTranslate('app_shell.assistant_panel.setup.label');
const SETUP_GREETING = englishTranslate(
  'app_shell.assistant_panel.setup.question',
);

function setupThreadId({ id, tenantId }: Principal): string {
  const hash = createHash('sha256')
    .update(JSON.stringify(['app-shell:blank-setup', tenantId, id]))
    .digest('hex');
  // UUIDv8: application-defined payload, RFC version and variant bits.
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

/** The setup greeting only belongs in a new conversation. */
export async function hasAssistantThread(ownerId: string): Promise<boolean> {
  const threads = await (await threadsColl()).list({
    where: { ownerId },
    limit: 1,
  });
  return threads.length > 0;
}

export async function findSetupThread(
  owner: Principal,
): Promise<AssistantThread | null> {
  return getThread(owner.id, setupThreadId(owner));
}

/** A strict insert on the stable id makes the greeting durable and retry-safe. */
export async function createSetupThread(
  owner: Principal,
): Promise<AssistantThread | null> {
  const db = await getShellDb();
  if (typeof db.transaction !== 'function')
    throw new Error('the shell database cannot run transactions');
  const id = setupThreadId(owner);
  try {
    await db.transaction(async (tx) => {
      const txDb = tx as unknown as DatabaseInterface;
      const threads = await AssistantThreadCollection.create({ db: txDb });
      if (
        (await threads.list({ where: { ownerId: owner.id }, limit: 1 })).length
      )
        return;
      const now = new Date().toISOString();
      const thread = await threads.create({
        id,
        ownerId: owner.id,
        title: SETUP_LABEL,
        createdAt: now,
        updatedAt: now,
        _insertOnly: true,
      });
      await thread.save();
      const messages = await AssistantMessageCollection.create({ db: txDb });
      await insertMessage(messages, id, 1, {
        role: 'assistant',
        content: SETUP_GREETING,
        meta: { source: 'blank-setup' },
      });
    });
  } catch (error) {
    // A competing transaction may have claimed the same setup thread first.
    const existing = await findSetupThread(owner);
    if (existing) return existing;
    throw error;
  }
  return findSetupThread(owner);
}

function isSetupMessage(message: AssistantMessage): boolean {
  return (
    message.role === 'assistant' &&
    parse<{ source?: string }>(message.meta)?.source === 'blank-setup'
  );
}

/** Ground the first owner reply with trusted setup context. */
export async function isFirstSetupTurn(
  owner: Principal,
  thread: AssistantThread,
): Promise<boolean> {
  if (thread.id !== setupThreadId(owner)) return false;
  const messages = await (await messagesColl()).list({
    where: { threadId: thread.id },
    orderBy: 'seq ASC',
    limit: 2,
  });
  return messages.length === 1 && isSetupMessage(messages[0]);
}

async function rows(threadId: string): Promise<AssistantMessage[]> {
  const list = await (await messagesColl()).list({
    where: { threadId },
    limit: 100_000,
  });
  return list.sort((a, b) => a.seq - b.seq);
}

function parse<T>(text: string): T | undefined {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

/** The thread as the dock shows it (tool calls folded into their chips). */
export async function viewMessages(threadId: string): Promise<ThreadMessage[]> {
  const out: ThreadMessage[] = [];
  for (const m of await rows(threadId)) {
    if (
      m.role === 'assistant' &&
      !m.content &&
      parse<{ block?: string }>(m.meta)?.block === 'changes'
    ) {
      out.push({
        id: m.id as string,
        seq: m.seq,
        role: 'assistant',
        content: '',
        block: 'changes',
      });
      continue;
    }
    if (m.role === 'assistant' && !m.content) continue; // tool-call-only step
    const tool = parse<NonNullable<ThreadMessage['tool']>>(m.meta);
    out.push({
      id: m.id as string,
      seq: m.seq,
      role: m.role,
      content: m.role === 'tool' ? '' : m.content,
      ...(isSetupMessage(m) ? { source: 'blank-setup' } : {}),
      ...(m.role === 'tool' && tool
        ? {
            tool: {
              ...tool,
              summary:
                tool.cliReportFailure === true
                  ? tool.summary
                  : shownSummary(tool.name, tool.summary, tool.ok),
            },
          }
        : {}),
    });
  }
  return out;
}

/**
 * The conversation to replay: the last {@link HISTORY_MESSAGES} messages, kept
 * valid for a provider. A tool result must follow the assistant message that
 * asked for it (a window cut can strand one), and an assistant tool call with
 * no result (a turn cut short) is dropped to its text.
 */
export async function historyFor(threadId: string): Promise<AIMessage[]> {
  const all = (await rows(threadId)).slice(-HISTORY_MESSAGES);
  const answered = new Set(
    all.filter((m) => m.role === 'tool').map((m) => m.toolCallId),
  );
  const asked = new Set<string>();
  const out: AIMessage[] = [];
  for (const m of all) {
    if (isSetupMessage(m)) continue;
    if (m.role === 'user') out.push({ role: 'user', content: m.content });
    else if (m.role === 'assistant') {
      const calls = (parse<AIToolCall[]>(m.toolCalls) ?? []).filter((c) =>
        answered.has(c.id),
      );
      for (const c of calls) asked.add(c.id);
      if (!calls.length && !m.content) continue;
      out.push({
        role: 'assistant',
        content: m.content,
        ...(calls.length ? { tool_calls: calls } : {}),
      });
    } else if (asked.has(m.toolCallId)) {
      out.push({
        role: 'tool',
        tool_call_id: m.toolCallId,
        content:
          m.content.length > HISTORY_TOOL_CHARS
            ? `${m.content.slice(0, HISTORY_TOOL_CHARS)} [cut]`
            : m.content,
      });
    }
  }
  // The window may start mid-exchange: begin at the first user message.
  const first = out.findIndex((m) => m.role === 'user');
  return first <= 0 ? out : out.slice(first);
}

/**
 * The approvals the thread's turns asked for, oldest first: each tool result
 * that became an Approval carries its id in its chip.
 */
export async function threadApprovalIds(threadId: string): Promise<string[]> {
  const ids: string[] = [];
  for (const m of await rows(threadId)) {
    if (m.role !== 'tool') continue;
    const id = parse<{ approvalId?: unknown }>(m.meta)?.approvalId;
    if (typeof id === 'string' && id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * The local agent CLI's own session id for this thread (stored on the last
 * assistant message of a turn that ran through `tool`), so the next turn can
 * resume it. `null` for a thread that never ran through that tool.
 */
export async function lastCliSession(
  threadId: string,
  tool: string,
): Promise<string | null> {
  for (const m of (await rows(threadId)).reverse()) {
    if (m.role !== 'assistant') continue;
    const meta = parse<{ cliSession?: { tool?: string; id?: string } }>(m.meta);
    if (meta?.cliSession?.tool === tool && meta.cliSession.id)
      return meta.cliSession.id;
  }
  return null;
}
