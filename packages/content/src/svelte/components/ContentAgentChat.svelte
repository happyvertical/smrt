<script lang="ts">
import { L } from '../i18n.remaining.js';
import { useI18n as useUIText } from '../i18n-context.js';
import {
  type ContentInterfaceMessage,
  contentInterfaceMessage,
  renderContentInterfaceError,
} from '../interface-text.js';

const { t: uiText } = useUIText();

/**
 * ContentAgentChat
 * Renders an AI chat interface alongside a specific piece of content,
 * supporting multiple topics (threads).
 */

import type {
  AgentSessionData,
  ChatMessageData,
  ChatThreadData,
} from '@happyvertical/smrt-chat/svelte';
import { AgentChat } from '@happyvertical/smrt-chat/svelte';
import { Input, Select } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import type {
  ContentEditorAssistantContext,
  ContentEditorAssistantFieldUpdateAllowList,
} from '../../content-editor-assistant';
import {
  contentEditorAssistantContextToChatProps,
  sanitizeContentEditorAssistantFieldUpdates,
} from '../../content-editor-assistant';
import { joinApiUrl } from '../api';
import { M } from '../i18n.editor.js';
import { useI18n } from '../i18n-context.js';

const AI_MODELS = [
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  { id: 'claude-3-5-sonnet-latest', label: 'Claude 3.5 Sonnet' },
  { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' },
  { id: 'gpt-4o', label: 'GPT-4o' },
  { id: 'gpt-4o-mini', label: 'GPT-4o Mini' },
];
const DEFAULT_MODEL_ID = AI_MODELS[0].id;

const { t } = useI18n();

export interface Props {
  /** Base URL for API requests to fetch and update chat sessions. */
  apiBaseUrl?: string;
  /** Context object from the parent editor containing content and editor state. */
  assistantContext?: ContentEditorAssistantContext | null;
  /** Identifier of the content being discussed in the chat. */
  contentId?: string;
  /** Current markdown or structured state of the content editor. */
  currentEditorState?: string;
  /** List of reference or link identifiers mentioned in the content. */
  currentReferenceIds?: string[];
  /** Current form field values to include in AI context. */
  formFields?: Record<string, string>;
  /** Identifier of the profile owner or collaborator in the chat. */
  currentProfileId?: string;
  /** Policy object defining which fields the assistant can modify. */
  assistantFieldAllowList?: ContentEditorAssistantFieldUpdateAllowList;
  /** Fired when the assistant recommends field updates in its response. */
  onapplyfields?: (fields: Record<string, string>) => void;
  /** Fired when the user closes the chat interface. */
  onclose?: () => void;
}

let {
  apiBaseUrl = '/api/v1',
  assistantContext = null,
  contentId = '',
  currentEditorState = '',
  currentReferenceIds = [],
  formFields = {},
  currentProfileId = '',
  assistantFieldAllowList = {},
  onapplyfields = undefined,
  onclose = undefined,
}: Props = $props();

let session = $state<AgentSessionData | null>(null);
let threads = $state<ChatThreadData[]>([]);
let activeThreadId = $state<string | null>(null);
let messages = $state<ChatMessageData[]>([]);

let loadingSession = $state(true);
let loadingMessages = $state(false);
let sendingMessage = $state(false);
let error = $state<string | ContentInterfaceMessage | null>(null);

// New Topic State
let isCreatingTopic = $state(false);
let newTopicTitle = $state('');
let showNewTopicInput = $state(false);

// Active model selected
let selectedModelId = $state(DEFAULT_MODEL_ID);
let allowedModelIds = $state<string[]>([]);
let loadedContentId = $state<string | null>(null);
let loadedApiBaseUrl = $state<string | null>(null);
let sessionProfileId = $state('');
const assistantChatProps = $derived(
  assistantContext
    ? contentEditorAssistantContextToChatProps(assistantContext)
    : null,
);
const resolvedContentId = $derived(assistantChatProps?.contentId ?? contentId);
const resolvedCurrentEditorState = $derived(
  assistantChatProps?.currentEditorState ?? currentEditorState,
);
const resolvedCurrentReferenceIds = $derived(
  assistantChatProps?.currentReferenceIds ?? currentReferenceIds,
);
const resolvedFormFields = $derived(
  assistantChatProps?.formFields ?? formFields,
);
const resolvedCurrentProfileId = $derived(currentProfileId || sessionProfileId);
const availableAIModels = $derived(
  allowedModelIds.length > 0
    ? [
        ...AI_MODELS.filter((model) => allowedModelIds.includes(model.id)),
        ...allowedModelIds
          .filter((id) => !AI_MODELS.some((model) => model.id === id))
          .map((id) => ({ id, label: id })),
      ]
    : AI_MODELS,
);
const canRetrySessionLoad = $derived(
  Boolean(resolvedContentId && resolvedContentId !== 'new'),
);

$effect(() => {
  if (!resolvedContentId) {
    return;
  }

  if (resolvedContentId === 'new') {
    loadedContentId = resolvedContentId;
    loadedApiBaseUrl = apiBaseUrl;
    session = null;
    threads = [];
    activeThreadId = null;
    messages = [];
    loadingSession = false;
    allowedModelIds = [];
    error = contentInterfaceMessage(L['content.content_agent_chat.dynamic_1']);
    return;
  }

  if (
    resolvedContentId === loadedContentId &&
    apiBaseUrl === loadedApiBaseUrl
  ) {
    return;
  }

  loadedContentId = resolvedContentId;
  loadedApiBaseUrl = apiBaseUrl;
  selectedModelId = DEFAULT_MODEL_ID;
  session = null;
  threads = [];
  activeThreadId = null;
  messages = [];
  sessionProfileId = '';
  allowedModelIds = [];
  error = null;
  void loadSession();
});

/**
 * Raw message shape as returned from the chat API before UI normalization.
 * Fields are loosely typed because the wire payload may omit UI-only fields.
 */
interface RawAgentMessage extends Partial<ChatMessageData> {
  created_at?: string | Date;
  [key: string]: unknown;
}

/** Ensure every message has the UI fields that AgentChat.svelte requires */
function normalizeMessage(msg: RawAgentMessage): ChatMessageData {
  return {
    ...msg,
    senderName: msg.senderName || '',
    senderAvatarUrl: msg.senderAvatarUrl || '',
    reactions: msg.reactions || [],
    attachments: msg.attachments
      ? typeof msg.attachments === 'string'
        ? []
        : msg.attachments
      : [],
    createdAt: msg.createdAt || msg.created_at || new Date().toISOString(),
  } as ChatMessageData;
}

type SessionWithContext = AgentSessionData & { sessionContext?: unknown };

function parseSessionContext(
  sessionValue: SessionWithContext | null | undefined,
): Record<string, unknown> {
  const rawContext = sessionValue?.sessionContext;
  if (!rawContext) {
    return {};
  }

  if (typeof rawContext === 'object' && !Array.isArray(rawContext)) {
    return rawContext as Record<string, unknown>;
  }

  if (typeof rawContext !== 'string') {
    return {};
  }

  try {
    const parsed = JSON.parse(rawContext);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

function normalizeAllowedModels(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const seen = new Set<string>();
  const models: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      continue;
    }
    const id = item.trim();
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    models.push(id);
  }
  return models;
}

function applySessionModelPreference(
  sessionValue: SessionWithContext | null | undefined,
): void {
  const ctx = parseSessionContext(sessionValue);
  const sessionAllowedModels = normalizeAllowedModels(ctx.allowedModels);
  allowedModelIds = sessionAllowedModels;

  const sessionModel =
    typeof ctx.model === 'string' && ctx.model.trim() ? ctx.model.trim() : '';
  if (
    sessionModel &&
    (sessionAllowedModels.length === 0 ||
      sessionAllowedModels.includes(sessionModel))
  ) {
    selectedModelId = sessionModel;
    return;
  }

  if (
    sessionAllowedModels.length > 0 &&
    !sessionAllowedModels.includes(selectedModelId)
  ) {
    selectedModelId = sessionAllowedModels[0];
  }
}

async function loadSession() {
  loadingSession = true;
  error = null;
  try {
    const res = await fetch(
      joinApiUrl(apiBaseUrl, `/contents/${resolvedContentId}/chat`),
    );
    if (!res.ok) {
      error = contentInterfaceMessage(
        L['content.content_agent_chat.dynamic_4'],
      );
      return;
    }
    const data = await res.json();

    if (!data.session) {
      // Chat tables not yet provisioned — show a friendly message
      error =
        typeof data.notice === 'string' && data.notice
          ? data.notice
          : contentInterfaceMessage(L['content.content_agent_chat.dynamic_5']);
      return;
    }

    if (typeof data.session.allowedTools === 'string') {
      try {
        data.session.allowedTools = JSON.parse(data.session.allowedTools);
      } catch (e) {
        data.session.allowedTools = [];
      }
    }
    data.session.allowedTools = data.session.allowedTools || [];

    session = data.session;
    sessionProfileId = data.session?.participantProfileId || '';
    applySessionModelPreference(session);
    threads = data.threads || [];

    // Select latest thread if exists
    if (threads.length > 0) {
      await loadThread(threads[0].id);
    } else {
      newTopicTitle = 'General'; // Canonical persisted thread title, not UI chrome.
      await createNewTopic();
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    loadingSession = false;
  }
}

async function loadThread(threadId: string) {
  if (!threadId) {
    return;
  }

  loadingMessages = true;
  activeThreadId = threadId;
  isCreatingTopic = false;
  messages = [];
  error = null;

  try {
    const res = await fetch(
      joinApiUrl(
        apiBaseUrl,
        `/contents/${resolvedContentId}/chat/threads/${threadId}`,
      ),
    );

    if (!res.ok) {
      error = contentInterfaceMessage(L['content.interface.thread_failure'], {
        status: res.status,
      });
      return;
    }

    const data = await res.json();

    messages = (data.messages || []).map(normalizeMessage);

    // Check if there is a saved model preference on the session context
    applySessionModelPreference(session);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    loadingMessages = false;
  }
}

async function createNewTopic() {
  if (!session) return;
  const title = newTopicTitle.trim() || `Topic ${threads.length + 1}`;

  isCreatingTopic = true;
  error = null;
  try {
    const res = await fetch(
      joinApiUrl(apiBaseUrl, `/contents/${resolvedContentId}/chat`),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title,
          sessionId: session.id,
          model: selectedModelId,
          referenceIds: resolvedCurrentReferenceIds,
        }),
      },
    );

    if (!res.ok) {
      error = contentInterfaceMessage(
        L['content.content_agent_chat.dynamic_8'],
      );
      return;
    }
    const data = await res.json();

    threads = [data.thread, ...threads];
    newTopicTitle = '';
    await loadThread(data.thread.id);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    isCreatingTopic = false;
  }
}

async function handleSendMessage(content: string) {
  if (!session || !activeThreadId) return;

  error = null;
  const tempId = `temp-${Date.now()}`;
  const tempMessage = {
    id: tempId,
    content,
    role: 'user',
    messageType: 'text',
    createdAt: new Date(),
  } as ChatMessageData;
  messages = [...messages, tempMessage];

  sendingMessage = true;
  try {
    const res = await fetch(
      joinApiUrl(
        apiBaseUrl,
        `/contents/${resolvedContentId}/chat/threads/${activeThreadId}`,
      ),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content,
          sessionId: session.id,
          model: selectedModelId,
          currentEditorState: resolvedCurrentEditorState,
          referenceIds: resolvedCurrentReferenceIds,
          formFields: resolvedFormFields,
        }),
      },
    );

    if (!res.ok) throw new Error(L['content.content_agent_chat.dynamic_9']);
    const data = await res.json();

    messages = messages.filter((m) => m.id !== tempId);
    messages = [
      ...messages,
      normalizeMessage(data.userMessage),
      normalizeMessage(data.agentMessage),
    ];

    // Auto-apply: extract JSON field update blocks from the AI response
    if (onapplyfields && data.agentMessage?.content) {
      const jsonBlockRegex = /```\s*json\s*\r?\n([\s\S]*?)```/gi;
      let match: RegExpExecArray | null = jsonBlockRegex.exec(
        data.agentMessage.content,
      );
      while (match !== null) {
        try {
          const parsed = JSON.parse(match[1].trim());
          const fields = sanitizeContentEditorAssistantFieldUpdates(
            parsed.fields,
            assistantFieldAllowList,
          );
          if (Object.keys(fields).length > 0) {
            onapplyfields(fields);
          }
        } catch (e) {}
        match = jsonBlockRegex.exec(data.agentMessage.content);
      }
    }
  } catch {
    messages = messages.filter((m) => m.id !== tempId);
    error = contentInterfaceMessage(L['content.content_agent_chat.dynamic_10']);
  } finally {
    sendingMessage = false;
  }
}
</script>

<div class="smrt-content-agent-chat__root" data-smrt-component="ContentAgentChat">
  {#if loadingSession && !threads.length}
    <div class="smrt-content-agent-chat__loading-state" data-smrt-part="status">{t(M['content.content_agent_chat.loading_ai_assistant'])}</div>
  {:else if error && !session}
    <div class="smrt-content-agent-chat__error-state" data-smrt-part="error">
      <p>{renderContentInterfaceError(error, uiText)}</p>
      {#if canRetrySessionLoad}
        <Button variant="primary" type="button" onclick={loadSession}>{uiText(L["content.content_agent_chat.copy_1"])}</Button>
      {/if}
    </div>
  {:else if session}
    {#if error}
      <div class="smrt-content-agent-chat__error-alert" data-smrt-part="error" role="alert">
        <p>{renderContentInterfaceError(error, uiText)}</p>
      </div>
    {/if}
    <div class="smrt-content-agent-chat__model-bar" data-smrt-part="actions">
      <Select class="smrt-select model-select" bind:value={selectedModelId}>
        {#each availableAIModels as model}
          <option value={model.id}>{model.label}</option>
        {/each}
      </Select>
    </div>
    
    <div class="smrt-content-agent-chat__main" data-smrt-part="body">
      <div class="smrt-content-agent-chat__host" data-smrt-part="body">
        {#if loadingMessages || isCreatingTopic}
           <div class="smrt-content-agent-chat__loading-state" data-smrt-part="status">
             <span class="smrt-content-agent-chat__spinner" data-smrt-part="spinner"></span> {t(M['content.content_agent_chat.loading_topic'])}
           </div>
        {:else}
          {#if !resolvedCurrentProfileId}
            <div class="smrt-content-agent-chat__loading-state" data-smrt-part="status">{t(M['content.content_agent_chat.loading_participant'])}</div>
          {:else}
          <AgentChat 
            session={{ ...session, agentName: session.agentName || uiText(L['content.content_agent_chat.dynamic_6']) }}
            messages={messages.map((message) => ({ ...message, senderName: message.senderName || uiText(L[message.role === 'user' ? 'content.content_agent_chat.dynamic_2' : 'content.content_agent_chat.dynamic_3']) }))}
            currentProfileId={resolvedCurrentProfileId}
            loading={sendingMessage}
            onsend={handleSendMessage}
            onclose={onclose}
          />
          {/if}
        {/if}
      </div>
    </div>

    <div class="smrt-content-agent-chat__footer" data-smrt-part="footer">
      {#if showNewTopicInput}
        <div class="smrt-content-agent-chat__new-topic-row" data-smrt-part="row">
          <Input
            class="new-topic-input"
            type="text"
            placeholder={t(M['content.content_agent_chat.topic_name_placeholder'])}
            bind:value={newTopicTitle}
            onkeydown={(e: KeyboardEvent) => { if (e.key === 'Enter') { createNewTopic(); showNewTopicInput = false; } }}
          />
          <Button variant="ghost" size="sm" type="button" class="topic-action-btn" onclick={() => { createNewTopic(); showNewTopicInput = false; }} disabled={isCreatingTopic}>
            {isCreatingTopic ? '...' : uiText(L["content.content_agent_chat.dynamic_11"])}
          </Button>
          <Button variant="ghost" size="sm" type="button" class="topic-action-btn topic-cancel-btn" onclick={() => { showNewTopicInput = false; }} aria-label={t(M['content.content_agent_chat.cancel'])} title={t(M['content.content_agent_chat.cancel'])}>✕</Button>
        </div>
      {:else}
        <Select
          class="smrt-select topic-select"
          value={activeThreadId ?? ''}
          onchange={(e: Event) => loadThread((e.currentTarget as HTMLSelectElement).value)}
          disabled={!threads.length}
        >
          {#if !threads.length}
            <option value="" disabled>{t(M['content.content_agent_chat.no_topics'])}</option>
          {/if}
          {#each threads as thread}
            <option value={thread.id}>{thread.title || t(M['content.content_agent_chat.untitled_topic'])}</option>
          {/each}
        </Select>
        <Button variant="ghost" size="sm" type="button" class="topic-action-btn" onclick={() => { showNewTopicInput = true; newTopicTitle = ''; }} title={t(M['content.content_agent_chat.new_topic'])}>
          <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
          {t(M['content.content_agent_chat.new'])}
        </Button>
      {/if}
    </div>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-content-agent-chat__root {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }
  .smrt-content-agent-chat__loading-state, .smrt-content-agent-chat__error-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    padding: 2rem;
  }
  .smrt-content-agent-chat__error-alert {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-content-agent-chat__spinner {
    display: inline-block;
    width: 16px;
    height: 16px;
    margin-right: var(--smrt-spacing-2);
  }
  .smrt-content-agent-chat__model-bar {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-content-agent-chat__root :global(.smrt-select) {
    width: 100%;
    padding: var(--smrt-spacing-1) var(--smrt-spacing-2);
    cursor: pointer;
  }
  .smrt-content-agent-chat__root :global(.smrt-select:disabled) {
    cursor: not-allowed;
  }
  .smrt-content-agent-chat__main {
    flex: 1;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .smrt-content-agent-chat__host {
    flex: 1;
    overflow: hidden;
    position: relative;
  }
  .smrt-content-agent-chat__host > :global(*) {
    height: 100%;
  }
  .smrt-content-agent-chat__footer {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-content-agent-chat__footer :global(.smrt-select) {
    flex: 1;
  }
  .smrt-content-agent-chat__footer :global(.topic-action-btn) {
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-1);
    padding: var(--smrt-spacing-1) var(--smrt-spacing-2);
    cursor: pointer;
    white-space: nowrap;
  }
  .smrt-content-agent-chat__footer :global(.topic-cancel-btn) {
    padding: var(--smrt-spacing-1) var(--smrt-spacing-2);
  }
  .smrt-content-agent-chat__new-topic-row {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    width: 100%;
  }
  .smrt-content-agent-chat__new-topic-row :global(.new-topic-input) {
    flex: 1;
    padding: var(--smrt-spacing-1) var(--smrt-spacing-2);
  }
}

@layer smrt.theme {
  .smrt-content-agent-chat__root {
    background: var(--smrt-color-surface);
  }
  .smrt-content-agent-chat__loading-state, .smrt-content-agent-chat__error-state {
    text-align: center;
    color: var(--smrt-color-outline);
  }
  .smrt-content-agent-chat__error-alert {
    background: var(--smrt-color-error-container);
    color: var(--smrt-color-on-error-container);
  }
  .smrt-content-agent-chat__spinner {
    border: 2px solid var(--smrt-color-outline-variant);
    border-top-color: var(--smrt-color-primary);
    border-radius: var(--smrt-radius-full);
    animation: spin 1s linear infinite;
    vertical-align: middle;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .smrt-content-agent-chat__model-bar {
    background: var(--smrt-color-surface-container-lowest);
  }
  .smrt-content-agent-chat__root :global(.smrt-select) {
    border-radius: var(--smrt-radius-md);
    border: none;
    background: var(--smrt-color-surface-container-low);
    color: var(--smrt-color-on-surface);
    font-size: var(--smrt-typography-body-medium-size, 0.8125rem);
    outline: none;
  }
  .smrt-content-agent-chat__root :global(.smrt-select:disabled) {
    background: var(--smrt-color-surface-container);
    color: var(--smrt-color-on-surface-variant);
    opacity: 0.7;
  }
  .smrt-content-agent-chat__root :global(.smrt-select:focus) {
    background: var(--smrt-color-surface-variant);
  }
  .smrt-content-agent-chat__footer {
    background: var(--smrt-color-surface-container-lowest);
  }
  .smrt-content-agent-chat__footer :global(.topic-action-btn) {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-sm);
    background: none;
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-label-medium-size, 0.75rem);
    transition: background 0.15s;
  }
  .smrt-content-agent-chat__footer :global(.topic-action-btn:hover:not(:disabled)) {
    background: var(--smrt-color-surface-variant);
    color: var(--smrt-color-primary);
  }
  .smrt-content-agent-chat__footer :global(.topic-cancel-btn) {
    border: none;
    color: var(--smrt-color-outline);
  }
  .smrt-content-agent-chat__new-topic-row :global(.new-topic-input) {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-sm);
    font-size: var(--smrt-typography-body-medium-size, 0.8125rem);
    outline: none;
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
  }
  .smrt-content-agent-chat__new-topic-row :global(.new-topic-input:focus) {
    border-color: var(--smrt-color-primary);
  }
}

</style>
