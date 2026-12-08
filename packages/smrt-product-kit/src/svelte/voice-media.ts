import type { SupportAttachmentMimeType } from '@happyvertical/smrt-support-contract';
import type { SupportMedia } from './api.js';
import { blobToBase64 } from './diagnostics.js';

export const SUPPORT_AUDIO_TYPES = [
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
] as const satisfies readonly SupportAttachmentMimeType[];

export const RECORDING_LIMIT_MS = 60_000;
// With an 8 MiB screenshot this permits 13⅓ MiB of base64, leaving room
// for the rest of the report in the relay's 14 MiB JSON envelope.
export const SUPPORT_VOICE_MAX_BYTES = 2 * 1024 * 1024;

export async function voiceMedia(clip: Blob): Promise<SupportMedia> {
  return { mimeType: clip.type, base64: await blobToBase64(clip) };
}
