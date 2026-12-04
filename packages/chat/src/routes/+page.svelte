<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import {
  failureFeedback,
  type OwnedFeedback,
  ownedFeedbackText,
} from '../svelte/feedback.js';
import { L } from '../svelte/strings.js';

const i18n = useI18n();
const { t } = i18n;

import { useViewIntent } from '@happyvertical/smrt-svelte';
import {
  createBitGpuInferenceBackend,
  createWebLlmInferenceBackend,
} from '@happyvertical/smrt-svelte/browser-ai';
import { ModelStatusControl } from '@happyvertical/smrt-svelte/browser-ai/svelte';
import { Tabs } from '@happyvertical/smrt-ui';
import {
  createControlInteractionRegistry,
  Form,
  Input,
  Select,
  StagedControlReview,
} from '@happyvertical/smrt-ui/forms';
import {
  ColorSchemeToggle,
  ThemeProvider,
} from '@happyvertical/smrt-ui/themes';
// `ThemeProvider` for a BUILT-IN preset only sets `data-theme` /
// `data-color-scheme` on its wrapper — it deliberately emits no inline
// variables, because built-ins ship their palette as static CSS. Without these
// imports the attributes are present but no `--smrt-color-*` variable exists,
// so every themed surface paints transparent. `all.css` (every preset) matches
// `smrt-workbench/host`, which is the pattern for a host that can switch presets.
import '@happyvertical/smrt-ui/themes/styles/all.css';
import '@happyvertical/smrt-ui/themes/styles/fonts.css';
import { PhotoCutoutSetup } from '@happyvertical/smrt-images/svelte';
import { Button } from '@happyvertical/smrt-ui/ui';
import {
  createInferencePath,
  createRouteInferenceBackend,
  type InferenceBackend,
  InferencePathError,
} from '@happyvertical/smrt-web/ai';
import { createSpeechPlayback } from '@happyvertical/speech/browser';
import { onMount } from 'svelte';
import { createDevCharacterPersistenceClient } from '../dev-character-persistence-client.js';
import { createDevHelperClient } from '../dev-helper-client.js';
import type { HelperSnapshot } from '../helper-preferences.js';
import HelperControlPanel from '../svelte/components/helper/HelperControlPanel.svelte';
import {
  createHappyHelperStyle,
  createHelperStyleRegistry,
  createPhotoCutoutHelperStyle,
} from '../svelte/components/helper/registry.js';
import ChatLayout from '../svelte/components/layout/ChatLayout.svelte';
import RoomHeader from '../svelte/components/layout/RoomHeader.svelte';
import MessageInput from '../svelte/components/messages/MessageInput.svelte';
import MessageList from '../svelte/components/messages/MessageList.svelte';
import type { ChatMessageData, ChatRoomData } from '../svelte/types.js';
import { stageDraftSubjectIntent } from './chat-dev.intents.js';
import CharacterConversation from './components/CharacterConversation.svelte';
import DevPhotoHelperSetup from './components/DevPhotoHelperSetup.svelte';

type DevChatMode = 'ai' | 'local';
type WorkbenchMode = 'text' | 'voice';
/** Which inference backend this workbench pins, or `auto` to let the path pick. */
type InferencePreference = 'auto' | 'bitgpu' | 'local' | 'route';

interface DevVoiceConfig {
  configured: boolean;
  httpUrl: string;
  wsUrl: string;
  token?: string;
  tokenConfigured: boolean;
  tokenExposed: boolean;
  defaultTarget: string;
  sampleRate: number;
  targets: Record<string, Record<string, unknown>>;
  warning?: string;
}

interface VoiceControlFrame {
  type?: string;
  session_id?: string;
  target?: string;
  text?: string;
  turn_id?: string;
  content_type?: string;
  bytes?: number;
  reason?: string;
  error?: string;
}

const currentProfileId = 'profile-dev-user';
const assistantProfileId = 'agent-dev-assistant';
// `bitgpu` publishes a per-model manifest + aux index in its own repo; the Bonsai
// weights stream from the Hub and the tokenizer from the matching ONNX repo.
// The tag here is COUPLED to the installed `bitgpu` version — the engine parses
// this manifest and its offset-based aux tables — which is why chat pins that
// devDependency EXACTLY instead of with a caret: a floating range could fetch a
// newer engine that reads an older tag's layout. Bump both together.
const BITGPU_MODELS =
  'https://cdn.jsdelivr.net/gh/stfurkan/bitgpu@v0.19.1/models/bonsai-1.7b-gguf';
const BITGPU_TOKENS =
  'https://huggingface.co/onnx-community/Bonsai-1.7B-ONNX/resolve/main';
// The dev draft form, and the control an agent may STAGE into. `useViewIntent`
// needs both spelled out, and the intent's declaration names them too.
const DRAFT_FORM_ID = 'chat-dev-draft';
const DRAFT_CONTROL_ID = 'draft-subject';
const VOICE_CAPTURE_WORKLET_NAME = 'smrt-voice-capture';
const VOICE_CAPTURE_WORKLET_SOURCE = `
class SmrtVoiceCaptureProcessor extends AudioWorkletProcessor {
  process(inputs, outputs) {
    const output = outputs[0] && outputs[0][0];
    if (output) output.fill(0);

    const input = inputs[0] && inputs[0][0];
    if (input) {
      const copy = new Float32Array(input.length);
      copy.set(input);
      this.port.postMessage(copy, [copy.buffer]);
    }

    return true;
  }
}

registerProcessor('${VOICE_CAPTURE_WORKLET_NAME}', SmrtVoiceCaptureProcessor);
`;

const seedRooms: ChatRoomData[] = [
  {
    id: 'room-agent-lab',
    name: t(L['chat.page.agent_lab']),
    description: t(L['chat.page.local_agent_chat_workbench']),
    roomType: 'agent',
    topic: t(
      L[
        'chat.page.credential_backed_chat_when_ai_environment_variables_are_present'
      ],
    ),
    participantCount: 2,
    unreadCount: 0,
    isPinned: true,
  },
  {
    id: 'room-product',
    name: 'Product',
    description: 'Package conversation fixture',
    roomType: 'public',
    topic: t(L['chat.page.chat_package_behavior_and_ui_states']),
    participantCount: 5,
    unreadCount: 0,
  },
  {
    id: 'room-direct',
    name: 'Taylor Rowan',
    description: 'Direct message fixture',
    roomType: 'dm',
    topic: '',
    participantCount: 2,
    unreadCount: 0,
  },
];

const seedMessages: Record<string, ChatMessageData[]> = {
  'room-agent-lab': [
    {
      id: 'seed-agent-1',
      roomId: 'room-agent-lab',
      senderProfileId: assistantProfileId,
      senderName: 'Dev Assistant',
      content:
        'The chat workbench is online. Send a message to exercise the package components and local dev endpoint.',
      messageType: 'text',
      role: 'assistant',
      isEdited: false,
      isDeleted: false,
      reactions: [],
      attachments: [],
      createdAt: new Date(Date.now() - 1000 * 60 * 8).toISOString(),
    },
  ],
  'room-product': [
    {
      id: 'seed-product-1',
      roomId: 'room-product',
      senderProfileId: 'profile-taylor',
      senderName: 'Taylor Rowan',
      content:
        'The route should make the message list, room list, and composer easy to test together.',
      messageType: 'text',
      role: 'user',
      isEdited: false,
      isDeleted: false,
      reactions: [{ emoji: 'ok', count: 1, reacted: false, profileIds: [] }],
      attachments: [],
      createdAt: new Date(Date.now() - 1000 * 60 * 15).toISOString(),
    },
  ],
  'room-direct': [
    {
      id: 'seed-direct-1',
      roomId: 'room-direct',
      senderProfileId: 'profile-taylor',
      senderName: 'Taylor Rowan',
      content: 'Can you sanity-check the compact chat state on mobile too?',
      messageType: 'text',
      role: 'user',
      isEdited: false,
      isDeleted: false,
      reactions: [],
      attachments: [],
      createdAt: new Date(Date.now() - 1000 * 60 * 35).toISOString(),
    },
  ],
};

let currentRoomId = $state('room-agent-lab');
let messagesByRoom = $state<Record<string, ChatMessageData[]>>({
  ...seedMessages,
});
let pendingRoomId = $state<string | null>(null);
let statusText = $state<string>(L['chat.page.local_endpoint_ready']);
let backendMode = $state<DevChatMode>('local');
let backendDetail = $state<OwnedFeedback>({
  key: L['chat.page.no_ai_response_yet'],
});
let inferencePreference = $state<InferencePreference>('auto');
let warning = $state<string | null>(null);
let workbenchMode = $state<WorkbenchMode>('text');
let workbenchTab = $state('character');
const workbenchTabs = $derived([
  { id: 'character', label: t(L['chat.page.character_setup']) },
  { id: 'helper', label: t(L['chat.page.helper_settings']) },
  { id: 'conversation', label: t(L['chat.page.character_conversation']) },
  { id: 'chat', label: t(L['chat.page.chat_dev_2']) },
]);
const helperClient = createDevHelperClient();
const helperRegistry = createHelperStyleRegistry([
  createHappyHelperStyle({
    loadRuntime: async () => {
      const [{ default: gsap }, { MorphSVGPlugin }] = await Promise.all([
        import('gsap'),
        import('gsap/MorphSVGPlugin'),
      ]);
      gsap.registerPlugin(MorphSVGPlugin);
      return { gsap, morphSVG: MorphSVGPlugin };
    },
  }),
  createPhotoCutoutHelperStyle({ Setup: DevPhotoHelperSetup }),
]);
let helperSnapshot = $state<HelperSnapshot | undefined>(undefined);
let voiceConfig = $state<DevVoiceConfig | null>(null);
let voiceConfigLoaded = $state(false);
let voiceTarget = $state('echo');
let voiceSessionId = $state<string | null>(null);
let voiceConnected = $state(false);
let voiceStatus = $state<string>(L['chat.page.voice_gateway_not_loaded']);
let voiceTurnState = $state<string>(L['chat.page.idle']);
let voiceTranscript = $state<string | null>(null);
let voiceWarning = $state<OwnedFeedback | null>(null);

let voiceSocket: WebSocket | null = null;
let voiceStream: MediaStream | null = null;
let voiceAudioContext: AudioContext | null = null;
let voiceSource: MediaStreamAudioSourceNode | null = null;
let voiceProcessor: AudioWorkletNode | null = null;
let activeVoiceAudio: HTMLAudioElement | null = null;
let activeVoiceAudioUrl: string | null = null;
let characterSpeech = createSpeechPlayback();
let characterSpeechGeneration = 0;
async function previewCharacterSpeech(
  text: string,
  options: {
    onLevel: (level: number) => void;
    onStart?: () => void;
    signal: AbortSignal;
  },
) {
  const token = ++characterSpeechGeneration;
  characterSpeech.stop();
  const playback = createSpeechPlayback({
    onLevel: (level) => {
      if (token === characterSpeechGeneration && !options.signal.aborted)
        options.onLevel(
          matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : level,
        );
    },
    onStart: () => {
      if (token === characterSpeechGeneration && !options.signal.aborted)
        options.onStart?.();
    },
  });
  characterSpeech = playback;
  const stale = () =>
    token !== characterSpeechGeneration || options.signal.aborted;
  const stop = () => playback.stop();
  options.signal.addEventListener('abort', stop, { once: true });
  try {
    await playback.prepare();
    if (stale()) return;
    const response = await fetch('/api/dev-character-speech', {
      method: 'POST',
      signal: options.signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (stale()) return;
    if (!response.ok)
      throw new Error(t(L['chat.page.character_speech_is_unavailable']));
    const audio = await response.arrayBuffer();
    if (stale()) return;
    await playback.play({
      audio,
      contentType: response.headers.get('content-type') ?? 'audio/wav',
    });
  } finally {
    options.signal.removeEventListener('abort', stop);
    playback.destroy();
  }
}

// --- Agent-addressable draft form (#2588) ------------------------------------
//
// The workbench has no <Provider>, so the intent binds against an EXPLICIT
// registry rather than resolving one from context — without either, `useViewIntent`
// is a documented silent no-op. `effects: ['read', 'write']` supplies the exposure
// policy the same way: the default is read-only, which would exclude a `stage`.
const draftRegistry = createControlInteractionRegistry();
let draftSubject = $state('');

useViewIntent(stageDraftSubjectIntent, {
  identity: { formId: DRAFT_FORM_ID, controlId: DRAFT_CONTROL_ID },
  controlRegistry: draftRegistry,
  effects: ['read', 'write'],
});

// The workbench's single path to inference. The local backends are listed
// FIRST, so `auto` prefers one whenever it is usable; the route backend is
// always ready, so `auto` always has somewhere to land.
//
// bitgpu leads because its model (Bonsai 1.7B, ~237 MB) is both the better
// answer and the one whose weights are small enough to load repeatedly.
const bitgpuBackend: InferenceBackend = createBitGpuInferenceBackend({
  id: 'bitgpu',
  // `bitgpu` ships a manifest + aux index per model; the GGUF itself streams
  // from the Hub, and the tokenizer comes from the matching ONNX repo (the GGUF
  // repo has no tokenizer.json).
  manifestUrl: `${BITGPU_MODELS}/manifest.json`,
  auxUrl: `${BITGPU_MODELS}/Bonsai-1.7B-Q1_0.aux.bin`,
  dataUrl:
    'https://huggingface.co/prism-ml/Bonsai-1.7B-gguf/resolve/main/Bonsai-1.7B-Q1_0.gguf',
  tokenizerJsonUrl: `${BITGPU_TOKENS}/tokenizer.json`,
  tokenizerConfigUrl: `${BITGPU_TOKENS}/tokenizer_config.json`,
  // A browser cannot resolve a bare specifier, so both optional peers are loaded
  // with STATIC imports here, in app code, where the bundler can rewrite them.
  loadBitGpu: () => import('bitgpu'),
  loadChat: () => import('bitgpu/chat'),
});
const localBackend: InferenceBackend = createWebLlmInferenceBackend({
  id: 'local',
  loadModule: () => import('@mlc-ai/web-llm'),
});
const routeBackend: InferenceBackend = createRouteInferenceBackend({
  id: 'route',
  endpoint: '/api/dev-chat-stream',
});
const inference = createInferencePath({
  backends: [bitgpuBackend, localBackend, routeBackend],
});

/** Reflect the path's current routing in the status panel. */
function describeActiveBackend() {
  try {
    const { backend, reason, requested, skipped } = inference.resolve();
    backendMode = backend.kind === 'local' ? 'local' : 'ai';
    backendDetail =
      reason === 'fallback' && requested !== undefined
        ? {
            key: L['chat.workbench.pinned_backend_fallback'],
            variables: {
              backend: backend.id,
              status: backend.status,
              requested,
              skipped: skipped.join(', '),
            },
          }
        : `${backend.id} / ${backend.status}`;
  } catch (error) {
    backendMode = 'local';
    backendDetail =
      error instanceof InferencePathError
        ? `no usable backend (${error.code})`
        : 'no usable backend';
  }
}

// Keep the panel in step with the path. The preference writes through on
// change, and a backend status transition (model finishes loading, the route
// fails) is what can move `auto` from one backend to the other mid-session.
$effect(() => {
  inference.select(inferencePreference);
  describeActiveBackend();
  return inference.subscribe(describeActiveBackend);
});

const messages = $derived(messagesByRoom[currentRoomId] ?? []);
const pending = $derived(pendingRoomId === currentRoomId);
const voiceTargetNames = $derived(Object.keys(voiceConfig?.targets ?? {}));
const rooms = $derived(
  seedRooms.map((room) => {
    const roomMessages = messagesByRoom[room.id] ?? [];
    const lastMessage = roomMessages.at(-1);

    return {
      ...room,
      lastMessage,
      lastMessageAt: lastMessage?.createdAt ?? room.lastMessageAt ?? null,
      unreadCount: room.id === currentRoomId ? 0 : room.unreadCount,
    };
  }),
);
const currentRoom = $derived(
  rooms.find((room) => room.id === currentRoomId) ?? rooms[0],
);
const totalMessages = $derived(
  Object.values(messagesByRoom).reduce(
    (total, roomMessages) => total + roomMessages.length,
    0,
  ),
);

function createMessageId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function appendMessage(roomId: string, message: ChatMessageData) {
  messagesByRoom = {
    ...messagesByRoom,
    [roomId]: [...(messagesByRoom[roomId] ?? []), message],
  };
}

function createUserMessage(roomId: string, content: string): ChatMessageData {
  return {
    id: createMessageId('user'),
    roomId,
    senderProfileId: currentProfileId,
    senderName: 'You',
    content,
    messageType: 'text',
    role: 'user',
    isEdited: false,
    isDeleted: false,
    reactions: [],
    attachments: [],
    createdAt: new Date().toISOString(),
  };
}

function chatHistoryFor(roomId: string, nextMessage: ChatMessageData) {
  return [...(messagesByRoom[roomId] ?? []), nextMessage].map((message) => ({
    role: message.role,
    content: message.content,
  }));
}

function appendAssistantMessage(
  roomId: string,
  content: string,
  role: ChatMessageData['role'] = 'assistant',
) {
  appendMessage(roomId, {
    id: createMessageId(role === 'system' ? 'system' : 'assistant'),
    roomId,
    senderProfileId: role === 'system' ? 'system' : assistantProfileId,
    senderName: role === 'system' ? 'System' : 'Dev Assistant',
    content,
    messageType: role === 'system' ? 'system' : 'text',
    role,
    isEdited: false,
    isDeleted: false,
    reactions: [],
    attachments: [],
    createdAt: new Date().toISOString(),
  });
}

/** Replace one message's content, for a streamed reply arriving in pieces. */
function replaceMessageContent(
  roomId: string,
  messageId: string,
  content: string,
) {
  messagesByRoom = {
    ...messagesByRoom,
    [roomId]: (messagesByRoom[roomId] ?? []).map((message) =>
      message.id === messageId ? { ...message, content } : message,
    ),
  };
}

/** Drop a message entirely — used to remove a placeholder whose turn failed. */
function removeMessage(roomId: string, messageId: string) {
  messagesByRoom = {
    ...messagesByRoom,
    [roomId]: (messagesByRoom[roomId] ?? []).filter(
      (message) => message.id !== messageId,
    ),
  };
}

async function requestAssistantReply(
  roomId: string,
  userMessage: ChatMessageData,
) {
  pendingRoomId = roomId;
  statusText = L['chat.page.assistant_replying'];
  warning = null;
  describeActiveBackend();

  const history = chatHistoryFor(roomId, userMessage);
  // The reply is rendered as it arrives, so the placeholder is appended before
  // the first token rather than after the last one.
  const placeholderId = createMessageId('assistant');
  appendMessage(roomId, {
    id: placeholderId,
    roomId,
    senderProfileId: assistantProfileId,
    senderName: 'Dev Assistant',
    content: '',
    messageType: 'text',
    role: 'assistant',
    isEdited: false,
    isDeleted: false,
    reactions: [],
    attachments: [],
    createdAt: new Date().toISOString(),
  });

  try {
    let streamed = '';
    for await (const chunk of inference.stream(history)) {
      streamed += chunk;
      replaceMessageContent(roomId, placeholderId, streamed);
    }
    // A backend that answered with nothing is a backend failure, not an empty
    // reply — do not leave a blank assistant bubble behind.
    if (streamed.length === 0) {
      throw new Error(t(L['chat.page.inference_returned_an_empty_reply']));
    }
    describeActiveBackend();
    statusText = L['chat.page.assistant_response_received'];
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : t(L['chat.page.inference_request_failed']);
    statusText = L['chat.page.request_failed'];
    describeActiveBackend();
    warning = message;
    removeMessage(roomId, placeholderId);
    appendAssistantMessage(roomId, message, 'system');
  } finally {
    pendingRoomId = null;
  }
}

function sendMessage(content: string) {
  const roomId = currentRoomId;
  const room = currentRoom;
  const userMessage = createUserMessage(roomId, content);

  appendMessage(roomId, userMessage);

  if (room.roomType === 'agent') {
    void requestAssistantReply(roomId, userMessage);
    return;
  }

  statusText = L['chat.page.message_appended'];
  backendDetail = { key: L['chat.page.no_assistant_in_this_room'] };
}

function handleComposerSend(content: string) {
  if (workbenchMode === 'voice') {
    sendVoiceTextTurn(content);
    return;
  }

  sendMessage(content);
}

function resetConversation() {
  void stopVoiceConversation();
  messagesByRoom = { ...seedMessages };
  currentRoomId = 'room-agent-lab';
  pendingRoomId = null;
  statusText = L['chat.page.local_endpoint_ready'];
  describeActiveBackend();
  warning = null;
  voiceTurnState = L['chat.page.idle'];
  voiceTranscript = null;
  voiceWarning = null;
}

function setWorkbenchMode(mode: WorkbenchMode) {
  workbenchMode = mode;
  if (mode === 'voice' && !voiceConfigLoaded) {
    void loadVoiceConfig();
  }
  if (mode === 'text') {
    void stopVoiceConversation();
  }
}

async function loadVoiceConfig() {
  voiceConfigLoaded = false;
  voiceStatus = L['chat.page.loading_voice_gateway'];
  voiceWarning = null;

  try {
    const response = await fetch('/api/dev-voice/config');
    const config = (await response.json()) as DevVoiceConfig;
    voiceConfig = config;
    voiceConfigLoaded = true;
    voiceWarning = config.warning ?? null;

    const targetNames = Object.keys(config.targets ?? {});
    if (!targetNames.includes(voiceTarget)) {
      voiceTarget = targetNames.includes(config.defaultTarget)
        ? config.defaultTarget
        : targetNames[0] || config.defaultTarget || 'echo';
    }

    if (!config.configured) {
      voiceStatus = L['chat.page.voice_gateway_not_configured'];
    } else if (config.tokenConfigured && !config.tokenExposed) {
      voiceStatus = L['chat.page.voice_token_is_server_side_only'];
    } else {
      voiceStatus = L['chat.page.voice_gateway_ready'];
    }
  } catch (error) {
    voiceConfigLoaded = true;
    voiceStatus = L['chat.page.voice_config_failed'];
    voiceWarning = failureFeedback(
      error,
      L['chat.page.voice_config_request_failed'],
    );
  }
}

function voiceSocketUrl(config: DevVoiceConfig): string {
  const url = new URL(config.wsUrl);
  if (config.token) {
    url.searchParams.set('token', config.token);
  }
  return url.toString();
}

function downsampleToPcm16(
  input: Float32Array,
  inputSampleRate: number,
  outputSampleRate: number,
): ArrayBuffer {
  const ratio = inputSampleRate / outputSampleRate;
  const length = Math.max(1, Math.floor(input.length / ratio));
  const output = new Int16Array(length);

  for (let outputIndex = 0; outputIndex < length; outputIndex += 1) {
    const start = Math.floor(outputIndex * ratio);
    const end = Math.min(input.length, Math.floor((outputIndex + 1) * ratio));
    let total = 0;
    let count = 0;

    for (let inputIndex = start; inputIndex < end; inputIndex += 1) {
      total += input[inputIndex] ?? 0;
      count += 1;
    }

    const sample = Math.max(-1, Math.min(1, count ? total / count : 0));
    output[outputIndex] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }

  return output.buffer;
}

async function createVoiceCaptureProcessor(
  audioContext: AudioContext,
  config: DevVoiceConfig,
  socket: WebSocket,
): Promise<AudioWorkletNode> {
  if (!audioContext.audioWorklet) {
    throw new Error(
      t(L['chat.page.this_browser_does_not_support_audioworklet_capture']),
    );
  }

  const workletUrl = URL.createObjectURL(
    new Blob([VOICE_CAPTURE_WORKLET_SOURCE], { type: 'text/javascript' }),
  );
  try {
    await audioContext.audioWorklet.addModule(workletUrl);
  } finally {
    URL.revokeObjectURL(workletUrl);
  }

  const processor = new AudioWorkletNode(
    audioContext,
    VOICE_CAPTURE_WORKLET_NAME,
    {
      channelCount: 1,
      channelCountMode: 'explicit',
      numberOfInputs: 1,
      numberOfOutputs: 1,
    },
  );

  processor.port.onmessage = (event: MessageEvent<Float32Array>) => {
    if (socket.readyState !== WebSocket.OPEN) {
      return;
    }
    const pcm = downsampleToPcm16(
      event.data,
      audioContext.sampleRate,
      config.sampleRate,
    );
    socket.send(pcm);
  };

  return processor;
}

function stopActiveVoiceAudio() {
  if (activeVoiceAudio) {
    activeVoiceAudio.pause();
    activeVoiceAudio.src = '';
    activeVoiceAudio = null;
  }
  if (activeVoiceAudioUrl) {
    URL.revokeObjectURL(activeVoiceAudioUrl);
    activeVoiceAudioUrl = null;
  }
}

async function playVoiceAudio(data: ArrayBuffer | Blob) {
  stopActiveVoiceAudio();
  const blob =
    data instanceof Blob ? data : new Blob([data], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);

  activeVoiceAudio = audio;
  activeVoiceAudioUrl = url;
  audio.onended = stopActiveVoiceAudio;
  audio.onerror = () => {
    voiceWarning = { key: L['chat.page.voice_audio_playback_failed'] };
    stopActiveVoiceAudio();
  };

  try {
    await audio.play();
  } catch (error) {
    voiceWarning = failureFeedback(
      error,
      L['chat.page.voice_audio_playback_failed'],
    );
  }
}

function handleVoiceControlFrame(frame: VoiceControlFrame) {
  switch (frame.type) {
    case 'ready':
      voiceSessionId = frame.session_id ?? voiceSessionId;
      voiceStatus = L['chat.page.voice_socket_ready'];
      break;
    case 'started':
      voiceConnected = true;
      voiceSessionId = frame.session_id ?? voiceSessionId;
      voiceTarget = frame.target ?? voiceTarget;
      voiceStatus = L['chat.page.listening'];
      voiceTurnState = L['chat.page.listening'];
      break;
    case 'transcribing':
      voiceStatus = L['chat.page.transcribing'];
      voiceTurnState = frame.reason
        ? t(L['chat.workbench.transcribing'], { reason: frame.reason })
        : t(L['chat.page.transcribing']);
      break;
    case 'transcript':
      if (frame.text) {
        voiceTranscript = frame.text;
        appendMessage(
          currentRoomId,
          createUserMessage(currentRoomId, frame.text),
        );
      }
      voiceStatus = L['chat.page.transcript_received'];
      voiceTurnState = L['chat.page.waiting_for_response'];
      break;
    case 'response_text':
      if (frame.text) {
        appendAssistantMessage(currentRoomId, frame.text);
      }
      backendMode = 'ai';
      backendDetail = {
        key: L['chat.workbench.voice_gateway'],
        variables: { target: voiceTarget },
      };
      statusText = L['chat.page.voice_response_received'];
      voiceStatus = L['chat.page.response_received'];
      voiceTurnState = L['chat.page.synthesizing_audio'];
      break;
    case 'audio':
      voiceStatus = L['chat.page.playing_voice_response'];
      voiceTurnState =
        typeof frame.bytes === 'number'
          ? t(L['chat.workbench.playing_kb_audio'], {
              size: new Intl.NumberFormat(i18n.locale).format(
                Math.round(frame.bytes / 1024),
              ),
            })
          : t(L['chat.page.playing_audio']);
      break;
    case 'done':
      voiceStatus = L['chat.page.listening'];
      voiceTurnState = L['chat.page.listening'];
      break;
    case 'clear_buffer':
      stopActiveVoiceAudio();
      voiceStatus = L['chat.page.barge_in_detected'];
      voiceTurnState = L['chat.page.listening'];
      break;
    case 'error':
      voiceWarning = frame.error ?? { key: L['chat.page.voice_gateway_error'] };
      voiceStatus = L['chat.page.voice_error'];
      voiceTurnState = L['chat.page.error'];
      break;
    default:
      break;
  }
}

function handleVoiceSocketMessage(
  event: MessageEvent<string | ArrayBuffer | Blob>,
) {
  if (typeof event.data === 'string') {
    try {
      handleVoiceControlFrame(JSON.parse(event.data) as VoiceControlFrame);
    } catch {
      voiceWarning = { key: L['chat.page.voice_gateway_sent_invalid_json'] };
    }
    return;
  }

  void playVoiceAudio(event.data);
}

function cleanupVoiceCapture() {
  voiceProcessor?.port.close();
  voiceProcessor?.disconnect();
  voiceProcessor = null;
  voiceSource?.disconnect();
  voiceSource = null;
  voiceStream?.getTracks().forEach((track) => {
    track.stop();
  });
  voiceStream = null;

  if (voiceAudioContext && voiceAudioContext.state !== 'closed') {
    void voiceAudioContext.close();
  }
  voiceAudioContext = null;
}

async function startVoiceConversation() {
  if (voiceConnected) return;
  if (!voiceConfigLoaded) {
    await loadVoiceConfig();
  }

  const config = voiceConfig;
  if (!config?.configured) {
    voiceWarning = { key: L['chat.page.voice_gateway_is_not_configured'] };
    voiceStatus = L['chat.page.voice_gateway_not_configured'];
    return;
  }
  if (config.tokenConfigured && !config.tokenExposed) {
    voiceWarning = { key: L['chat.workbench.voice_token_server_only'] };
    voiceStatus = L['chat.page.voice_token_unavailable'];
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    voiceWarning = {
      key: L['chat.page.this_browser_does_not_support_microphone_capture'],
    };
    voiceStatus = L['chat.page.microphone_unavailable'];
    return;
  }

  voiceWarning = null;
  voiceStatus = L['chat.page.opening_microphone'];

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        autoGainControl: true,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
    });
    const audioContext = new AudioContext();
    await audioContext.resume();
    const source = audioContext.createMediaStreamSource(stream);
    const socket = new WebSocket(voiceSocketUrl(config));

    voiceStream = stream;
    voiceAudioContext = audioContext;
    voiceSource = source;
    voiceSocket = socket;
    socket.binaryType = 'arraybuffer';

    const processor = await createVoiceCaptureProcessor(
      audioContext,
      config,
      socket,
    );
    voiceProcessor = processor;

    source.connect(processor);
    processor.connect(audioContext.destination);

    socket.onmessage = handleVoiceSocketMessage;
    socket.onclose = () => {
      voiceConnected = false;
      voiceStatus = L['chat.page.voice_disconnected'];
      voiceTurnState = L['chat.page.idle'];
      cleanupVoiceCapture();
    };
    socket.onerror = () => {
      voiceWarning = { key: L['chat.page.voice_socket_connection_failed'] };
      voiceStatus = L['chat.page.voice_socket_failed'];
    };
    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          type: 'start',
          target: voiceTarget,
          session_id: voiceSessionId ?? undefined,
          actor: 'chat-dev',
          audio: { sample_rate: config.sampleRate, encoding: 'pcm_s16le' },
        }),
      );
      voiceConnected = true;
      voiceStatus = L['chat.page.starting_voice_session'];
      voiceTurnState = L['chat.page.listening'];
    };
  } catch (error) {
    cleanupVoiceCapture();
    voiceSocket?.close();
    voiceSocket = null;
    voiceConnected = false;
    voiceStatus = L['chat.page.voice_start_failed'];
    voiceWarning = failureFeedback(
      error,
      L['chat.page.voice_conversation_failed'],
    );
  }
}

async function stopVoiceConversation() {
  stopActiveVoiceAudio();
  if (voiceSocket?.readyState === WebSocket.OPEN) {
    voiceSocket.send(JSON.stringify({ type: 'stop' }));
  }
  voiceSocket?.close();
  voiceSocket = null;
  cleanupVoiceCapture();
  voiceConnected = false;
  voiceStatus = voiceConfigLoaded
    ? t(L['chat.page.voice_stopped'])
    : t(L['chat.page.voice_gateway_not_loaded']);
  voiceTurnState = L['chat.page.idle'];
}

function sendVoiceTextTurn(content: string) {
  if (!voiceSocket || voiceSocket.readyState !== WebSocket.OPEN) {
    voiceWarning = {
      key: L['chat.page.start_voice_conversation_before_sending_a_voice_turn'],
    };
    voiceStatus = L['chat.page.voice_is_not_connected'];
    return;
  }

  appendMessage(currentRoomId, createUserMessage(currentRoomId, content));
  voiceSocket.send(JSON.stringify({ type: 'text_turn', text: content }));
  voiceTranscript = content;
  voiceStatus = L['chat.page.voice_text_turn_sent'];
  voiceTurnState = L['chat.page.waiting_for_response'];
}

onMount(() => {
  void loadVoiceConfig();
  void helperClient
    .load()
    .then((snapshot) => (helperSnapshot = snapshot))
    .catch(() => {
      // The panel reports the opt-in local persistence boundary when opened.
    });
  return () => {
    void stopVoiceConversation();
  };
});
</script>

<svelte:head>
  <title>{t(L['chat.page.chat_dev'])}</title>
</svelte:head>

<ThemeProvider colorScheme="system" persist={true}>
  <Tabs
    tabs={workbenchTabs}
    active={workbenchTab}
    onchange={(id) => (workbenchTab = id)}
    aria-label={t(L['chat.page.development_workbenches'])}
  >
  <div hidden={workbenchTab !== 'character'}>
  <PhotoCutoutSetup
    speechPreview={previewCharacterSpeech}
    saveSetup={createDevCharacterPersistenceClient().save}
    loadSetup={createDevCharacterPersistenceClient().load}
  />
  </div>
  <div hidden={workbenchTab !== 'helper'}>
    <HelperControlPanel
      client={helperClient}
      registry={helperRegistry}
      loadPayload={async (offering) => {
        if (offering.styleId === 'happy') return null;
        if (!offering.assetId) throw new Error(t(L['chat.page.saved_helper_is_unavailable']));
        const setup = await createDevCharacterPersistenceClient().load(offering.assetId);
        if (!setup) throw new Error(t(L['chat.page.saved_helper_is_unavailable']));
        const source = await fetch(setup.pngDataUrl);
        return { rig: setup.rig, image: await source.blob() };
      }}
      snapshot={helperSnapshot}
      onchanged={(snapshot) => (helperSnapshot = snapshot)}
      oncustomsaved={() => undefined}
    />
  </div>
  <div hidden={workbenchTab !== 'conversation'}>
    <CharacterConversation
      active={workbenchTab === 'conversation'}
      helperSnapshot={helperSnapshot}
      helperRegistry={helperRegistry}
      loadHelperPayload={async (offering) => {
        if (offering.styleId === 'happy') return null;
        if (!offering.assetId) throw new Error(t(L['chat.page.saved_helper_is_unavailable']));
        const setup = await createDevCharacterPersistenceClient().load(offering.assetId);
        if (!setup) throw new Error(t(L['chat.page.saved_helper_is_unavailable']));
        const source = await fetch(setup.pngDataUrl);
        return { rig: setup.rig, image: await source.blob() };
      }}
      workbenchAction={{
      navigate: (section) => (workbenchTab = section),
      stageDraft: (value) => (draftSubject = value),
      draftSubject: () => draftSubject,
      section: () => workbenchTab,
      }}
    />
  </div>
  <div hidden={workbenchTab !== 'chat'}>
  <div class="smrt-chat-page__root" data-smrt-part="body">
    <header class="smrt-chat-page__topbar" data-smrt-part="header">
      <div class="smrt-chat-page__title-block" data-smrt-part="header">
        <p class="smrt-chat-page__eyebrow" data-smrt-part="label">{t(L['chat.page.happyvertical_smrt_chat'])}</p>
        <h1>{t(L['chat.page.chat_dev'])}</h1>
      </div>

      <nav class="smrt-chat-page__topbar-actions" data-smrt-part="actions" aria-label={t(L['chat.page.chat_dev_navigation'])}>
        <div class="smrt-chat-page__mode-toggle" data-smrt-part="actions" role="group" aria-label={t(L['chat.page.input_mode'])}>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            class={workbenchMode === 'text' ? 'smrt-chat-page__mode-button smrt-chat-page__mode-button--active' : 'smrt-chat-page__mode-button'}
            aria-pressed={workbenchMode === 'text'}
            onclick={() => setWorkbenchMode('text')}
          >
            {t(L['chat.page.text'])}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            class={workbenchMode === 'voice' ? 'smrt-chat-page__mode-button smrt-chat-page__mode-button--active' : 'smrt-chat-page__mode-button'}
            aria-pressed={workbenchMode === 'voice'}
            onclick={() => setWorkbenchMode('voice')}
          >
            {t(L['chat.page.voice'])}
          </Button>
        </div>
        <a class="smrt-chat-page__preview-link" data-smrt-part="action" href="/previews">{t(L['chat.page.previews'])}</a>
        <Button variant="ghost" size="sm" type="button" onclick={resetConversation}>
          {t(L['chat.page.reset'])}
        </Button>
        <ColorSchemeToggle />
      </nav>
    </header>

    <main class="smrt-chat-page__workspace" data-smrt-part="body">
      <section class="smrt-chat-page__chat" data-smrt-part="body" aria-label={t(L['chat.page.chat_workbench'])}>
        <ChatLayout
          {rooms}
          {currentRoomId}
          {currentProfileId}
          onselectroom={(roomId) => (currentRoomId = roomId)}
        >
          <RoomHeader room={currentRoom} participantCount={currentRoom.participantCount} />
          <div class="smrt-chat-page__transcript" data-smrt-part="body">
            <MessageList
              {messages}
              {currentProfileId}
              onreply={() => undefined}
              onreact={() => undefined}
            />
            {#if pending}
              <div class="smrt-chat-page__typing" data-smrt-part="status" role="status">{t(L['chat.page.assistant_is_replying'])}</div>
            {/if}
            {#if workbenchMode === 'voice' && voiceConnected}
              <div class="smrt-chat-page__typing" data-smrt-part="status" role="status">{t(voiceTurnState)}</div>
            {/if}
          </div>
          <MessageInput
            onsend={handleComposerSend}
            disabled={Boolean(pendingRoomId) || (workbenchMode === 'voice' && !voiceConnected)}
            placeholder={t(L[workbenchMode === 'voice' ? 'chat.workbench.voice_message_placeholder' : currentRoom.roomType === 'agent' ? 'chat.workbench.agent_message_placeholder' : 'chat.workbench.room_message_placeholder'])}
          />
        </ChatLayout>
      </section>

      <aside class="smrt-chat-page__status-panel" data-smrt-part="meta" aria-label={t(L['chat.page.dev_chat_status'])}>
        <div class="smrt-chat-page__status-row" data-smrt-part="row">
          <span class="smrt-chat-page__status-label" data-smrt-part="label">{t(L['chat.page.input'])}</span>
          <strong>{workbenchMode === 'voice' ? t(L['chat.workbench.voice_conversation']) : t(L['chat.page.text_chat'])}</strong>
        </div>
        <div class="smrt-chat-page__status-row" data-smrt-part="row">
          <span class="smrt-chat-page__status-label" data-smrt-part="label">{t(L['chat.page.mode'])}</span>
          <strong>{backendMode === 'ai' ? 'AI' : t(L['chat.page.local'])}</strong>
        </div>
        <div class="smrt-chat-page__status-row" data-smrt-part="row">
          <span class="smrt-chat-page__status-label" data-smrt-part="label">{t(L['chat.page.backend'])}</span>
          <strong>{ownedFeedbackText(backendDetail, t)}</strong>
        </div>
        <div class="smrt-chat-page__status-row" data-smrt-part="row">
          <span class="smrt-chat-page__status-label" data-smrt-part="label">{t(L['chat.page.status'])}</span>
          <strong>{t(statusText)}</strong>
        </div>
        <div class="smrt-chat-page__status-row" data-smrt-part="row">
          <span class="smrt-chat-page__status-label" data-smrt-part="label">{t(L['chat.page.messages'])}</span>
          <strong>{totalMessages}</strong>
        </div>

        {#if workbenchMode === 'text'}
          <section class="smrt-chat-page__side-panel" data-smrt-part="panel" aria-label={t(L['chat.page.inference_backend_controls'])}>
            <label class="smrt-chat-page__side-field" data-smrt-part="field">
              <span class="smrt-chat-page__status-label" data-smrt-part="label">{t(L['chat.page.inference'])}</span>
              <Select bind:value={inferencePreference} class="smrt-chat-page__voice-select">
                <option value="auto">{t(L['chat.page.auto'])}</option>
                <option value="bitgpu">{t(L['chat.page.bonsai_1_7b_bitgpu'])}</option>
                <option value="local">{t(L['chat.page.on_device_model'])}</option>
                <option value="route">{t(L['chat.page.server_route'])}</option>
              </Select>
            </label>
            <ModelStatusControl backend={bitgpuBackend} label={t(L['chat.page.bonsai_1_7b_bitgpu_2'])} />
            <ModelStatusControl backend={localBackend} label={t(L['chat.page.on_device_model_webllm'])} />
          </section>

          <section class="smrt-chat-page__side-panel" data-smrt-part="panel" aria-label={t(L['chat.page.agent_addressable_draft_form'])}>
            <span class="smrt-chat-page__status-label" data-smrt-part="label">{t(L['chat.page.draft_form_agent_addressable'])}</span>
            <Form formId={DRAFT_FORM_ID} interactionRegistry={draftRegistry}>
              <label class="smrt-chat-page__side-field" data-smrt-part="field">
                <span class="smrt-chat-page__status-label" data-smrt-part="label">{t(L['chat.page.draft_subject'])}</span>
                <Input
                  id={DRAFT_CONTROL_ID}
                  bind:value={draftSubject}
                  placeholder={t(L['chat.page.nothing_staged_yet'])}
                  interaction={{
                    id: DRAFT_CONTROL_ID,
                    writable: true,
                    sensitivity: 'public',
                    description: 'Subject line for the dev draft',
                  }}
                />
              </label>
            </Form>
            <StagedControlReview registry={draftRegistry} formId={DRAFT_FORM_ID} />
          </section>
        {/if}

        {#if workbenchMode === 'voice'}
          <section class="smrt-chat-page__side-panel" data-smrt-part="panel" aria-label={t(L['chat.page.voice_conversation_controls'])}>
            <label class="smrt-chat-page__side-field" data-smrt-part="field">
              <span class="smrt-chat-page__status-label" data-smrt-part="label">{t(L['chat.page.voice_target'])}</span>
              <Select bind:value={voiceTarget} disabled={voiceConnected} class="smrt-chat-page__voice-select">
                {#each voiceTargetNames as target (target)}
                  <option value={target}>{target}</option>
                {/each}
              </Select>
            </label>

            <div class="smrt-chat-page__voice-actions" data-smrt-part="actions">
              {#if voiceConnected}
                <Button variant="danger" size="sm" type="button" class="smrt-chat-page__voice-button" onclick={stopVoiceConversation}>
                  {t(L['chat.page.stop'])}
                </Button>
              {:else}
                <Button variant="primary" size="sm" type="button" class="smrt-chat-page__voice-button" onclick={startVoiceConversation}>
                  {t(L['chat.page.start'])}
                </Button>
              {/if}
              <Button variant="secondary" size="sm" type="button" class="smrt-chat-page__voice-button" onclick={loadVoiceConfig} disabled={voiceConnected}>
                {t(L['chat.page.reload'])}
              </Button>
            </div>

            <div class="smrt-chat-page__voice-readout" data-smrt-part="indicator">
              <span class:smrt-chat-page__active={voiceConnected} aria-hidden="true" data-smrt-part="indicator"></span>
              <strong>{t(voiceStatus)}</strong>
            </div>

            <div class="smrt-chat-page__voice-meta" data-smrt-part="meta">
              <span class="smrt-chat-page__status-label" data-smrt-part="label">{t(L['chat.page.session'])}</span>
              <strong>{voiceSessionId ?? t(L['chat.page.not_started'])}</strong>
            </div>
            <div class="smrt-chat-page__voice-meta" data-smrt-part="meta">
              <span class="smrt-chat-page__status-label" data-smrt-part="label">{t(L['chat.page.transcript'])}</span>
              <strong>{voiceTranscript ?? t(L['chat.page.no_voice_transcript_yet'])}</strong>
            </div>

            {#if voiceWarning}
              <p class="smrt-chat-page__warning" data-smrt-part="description">{ownedFeedbackText(voiceWarning, t)}</p>
            {/if}
          </section>
        {/if}

        {#if warning}
          <p class="smrt-chat-page__warning" data-smrt-part="description">{warning}</p>
        {/if}
      </aside>
    </main>
  </div>
  </div>
  </Tabs>
</ThemeProvider>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  :global(body) {
    margin: 0;
    min-height: 100vh;
  }
  .smrt-chat-page__root {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    min-height: 100vh;
  }
  .smrt-chat-page__topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.8rem 1rem;
  }
  .smrt-chat-page__title-block {
    min-width: 0;
  }
  .smrt-chat-page__eyebrow {
    margin: 0 0 0.15rem;
  }
  h1 {
    margin: 0;
  }
  .smrt-chat-page__topbar-actions {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .smrt-chat-page__mode-toggle {
    display: inline-flex;
    padding: 0.16rem;
  }
  .smrt-chat-page__mode-toggle :global(.smrt-chat-page__mode-button) {
    min-height: 2rem;
    padding: 0 0.68rem;
  }
  .smrt-chat-page__preview-link {
    display: inline-flex;
    align-items: center;
    min-height: 2rem;
    padding: 0 0.7rem;
  }
  .smrt-chat-page__workspace {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 17rem;
    gap: 1rem;
    min-height: 0;
    padding: 1rem;
  }
  .smrt-chat-page__chat {
    min-width: 0;
    min-height: 32rem;
    height: calc(100vh - 5.1rem);
    overflow: hidden;
  }
  .smrt-chat-page__transcript {
    display: flex;
    flex: 1;
    min-height: 0;
    flex-direction: column;
  }
  .smrt-chat-page__typing {
    margin: 0 1rem 0.75rem;
    padding: 0.55rem 0.7rem;
    align-self: flex-start;
  }
  .smrt-chat-page__status-panel {
    display: grid;
    align-content: start;
    gap: 0.75rem;
    height: max-content;
    padding: 0.9rem;
  }
  .smrt-chat-page__status-row {
    display: grid;
    gap: 0.2rem;
    padding-bottom: 0.65rem;
  }
  .smrt-chat-page__status-row:last-of-type {
    padding-bottom: 0;
  }
  .smrt-chat-page__status-panel strong {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .smrt-chat-page__side-panel {
    display: grid;
    gap: 0.75rem;
    padding-top: 0.15rem;
  }
  .smrt-chat-page__side-field {
    display: grid;
    gap: 0.35rem;
  }
  .smrt-chat-page__side-field :global(.smrt-chat-page__voice-select) {
    min-height: 2.2rem;
  }
  .smrt-chat-page__voice-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.55rem;
  }
  .smrt-chat-page__voice-actions :global(.smrt-chat-page__voice-button) {
    width: 100%;
    min-height: 2rem;
  }
  .smrt-chat-page__voice-readout {
    display: flex;
    align-items: center;
    gap: 0.45rem;
  }
  .smrt-chat-page__voice-readout span {
    width: 0.6rem;
    height: 0.6rem;
    flex: 0 0 auto;
  }
  .smrt-chat-page__voice-meta {
    display: grid;
    gap: 0.2rem;
  }
  .smrt-chat-page__warning {
    margin: 0;
    padding: 0.7rem;
  }
  @media (max-width: 820px) {
    .smrt-chat-page__workspace {
      grid-template-columns: 1fr;
    }
    .smrt-chat-page__chat {
      height: 36rem;
    }
  }
  @media (max-width: 600px) {
    .smrt-chat-page__topbar {
      align-items: flex-start;
    }
    .smrt-chat-page__topbar-actions {
      max-width: 12rem;
    }
    .smrt-chat-page__workspace {
      padding: 0.75rem;
    }
    .smrt-chat-page__chat {
      height: 34rem;
      min-height: 28rem;
    }
  }
}

@layer smrt.theme {
  :global(a) {
    color: inherit;
  }
  .smrt-chat-page__root {
    background: var(--smrt-color-background);
    color: var(--smrt-color-on-background);
    font-family: var(--smrt-font-family);
  }
  .smrt-chat-page__topbar {
    border-bottom: var(--smrt-hairline);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
  }
  .smrt-chat-page__eyebrow {
    font-size: var(--smrt-typography-label-medium-size, 0.75rem);
    color: var(--smrt-color-on-surface-variant);
  }
  h1 {
    font-size: var(--smrt-typography-title-medium-size, 1rem);
    line-height: var(--smrt-typography-title-medium-line-height, 1.5);
    letter-spacing: 0;
  }
  .smrt-chat-page__mode-toggle {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-md);
    background: var(--smrt-color-surface-container-high);
  }
  .smrt-chat-page__mode-toggle :global(.smrt-chat-page__mode-button) {
    border: 0;
    border-radius: var(--smrt-radius-sm);
    background: transparent;
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-label-large-size, 0.875rem);
    font-weight: var(--smrt-typography-weight-bold, 700);
  }
  .smrt-chat-page__mode-toggle :global(.smrt-chat-page__mode-button.smrt-chat-page__mode-button--active) {
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
  }
  .smrt-chat-page__preview-link {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-md);
    background: var(--smrt-color-surface-container-lowest);
    color: var(--smrt-color-on-surface);
    text-decoration: none;
    font-size: var(--smrt-typography-label-large-size, 0.875rem);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-chat-page__preview-link:hover {
    background: var(--smrt-color-surface-container-low);
  }
  .smrt-chat-page__chat {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-md);
    background: var(--smrt-color-surface);
  }
  .smrt-chat-page__transcript {
    background: var(--smrt-color-surface-container-low);
  }
  .smrt-chat-page__typing {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-md);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
  }
  .smrt-chat-page__status-panel {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-md);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
  }
  .smrt-chat-page__status-row {
    border-bottom: var(--smrt-hairline);
  }
  .smrt-chat-page__status-row:last-of-type {
    border-bottom: 0;
  }
  .smrt-chat-page__status-label {
    font-size: var(--smrt-typography-label-medium-size, 0.75rem);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-chat-page__status-panel strong {
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
  }
  .smrt-chat-page__side-field :global(.smrt-chat-page__voice-select) {
    background-color: var(--smrt-color-surface-container-lowest);
  }
  .smrt-chat-page__voice-readout span {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-outline);
  }
  .smrt-chat-page__voice-readout span.smrt-chat-page__active {
    background: var(--smrt-color-success);
  }
  .smrt-chat-page__warning {
    border: 1px solid var(--smrt-color-warning);
    border-radius: var(--smrt-radius-md);
    background: var(--smrt-color-warning-container);
    color: var(--smrt-color-on-warning-container);
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    line-height: 1.45;
  }
}

</style>
