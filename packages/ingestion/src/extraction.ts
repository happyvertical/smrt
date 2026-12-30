import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AIInterface, GetAIOptions } from '@happyvertical/ai';
import type { PDFReaderOptions } from '@happyvertical/pdf';
import type { GetTranscriberOptions } from '@happyvertical/speech';
import type { AnalysisOutput } from './dto.js';
import {
  ExtractionFailure,
  emptyExtraction,
  validateExtractionRequest,
  visionChat,
  visionImageLimits,
} from './extraction-providers.js';
import type {
  ExtractionAdapter,
  ExtractionRequest,
  ExtractionResult,
  ProviderIdentity,
  VisionImageLimits,
} from './extraction-types.js';
import { providerIdentity } from './extraction-types.js';
import { normalizeObservedImageRegions } from './observed-regions.js';
import type { AnalysisLease, IngestionService } from './server.js';

export type * from './extraction-types.js';

/** Trusted server configuration. Credentials never enter analysis provenance. */
export interface ExtractionSDKConfiguration {
  pdf?: {
    provider: NonNullable<PDFReaderOptions['provider']>;
    identity: ProviderIdentity;
  };
  ocr?: { identity: ProviderIdentity; options?: Record<string, unknown> };
  speech?: { identity: ProviderIdentity; options: GetTranscriberOptions };
  /** Omit options only when supplying a host-bound visionClient. */
  vision?: { identity: ProviderIdentity; options?: GetAIOptions };
  imageMode?: 'ocr' | 'vision';
  /** Vision derivatives only. Optional bounds may tighten the safe versioned defaults. */
  visionImageLimits?: VisionImageLimits;
  /** Trusted opt-in to advisory image answer-region observations. */
  observeAnswerRegions?: boolean;
  /** Maximum concurrent child processes for this adapter instance (default 1). */
  maxConcurrentProcesses?: number;
  /** An OS-enforced ceiling, or explicitly advisory single-user Mac/Windows
   * budgeting for an isolated photo decoder with a host-bound client. */
  nativeMemoryIsolation:
    | 'host-enforced'
    | {
        enforcement: 'advisory-host-budget';
        memoryLimitBytes: number;
      };
}

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const jpegSignature = Buffer.from('ffd8ff', 'hex');

function matchesImage(format: unknown, data: Buffer) {
  const signature =
    format === 'jpeg'
      ? jpegSignature
      : format === 'png'
        ? pngSignature
        : undefined;
  return signature && data.subarray(0, signature.length).equals(signature);
}

// Reject other native formats before invoking sharp, even if the source MIME was forged.
function supportedPhoto(mime: string, bytes: Uint8Array) {
  const head = Buffer.from(bytes.subarray(0, 12));
  if (mime === 'image/jpeg' || mime === 'image/png')
    return matchesImage(mime.slice(6), head);
  if (mime === 'image/webp')
    return (
      head.toString('latin1', 0, 4) === 'RIFF' &&
      head.toString('latin1', 8) === 'WEBP'
    );
  if (mime === 'image/gif') return /^GIF8[79]a/.test(head.toString('latin1'));
  return mime === 'image/bmp' && head.toString('latin1', 0, 2) === 'BM';
}

/** Production adapter: bounded per-evidence child, terminated on deadline/abort. */
export function createSDKExtractionAdapter(
  configuration: ExtractionSDKConfiguration,
): ExtractionAdapter {
  return createIsolatedAdapter(configuration);
}

/** One prepared photo per host chat. The injected client never enters the child. */
export function createHostVisionExtractionAdapter(
  configuration: ExtractionSDKConfiguration,
  { visionClient }: { visionClient: Pick<AIInterface, 'chat'> },
): ExtractionAdapter {
  if (!visionClient) throw new Error('A host vision client is required');
  return createIsolatedAdapter(configuration, visionClient);
}

function createIsolatedAdapter(
  configuration: ExtractionSDKConfiguration,
  visionClient?: Pick<AIInterface, 'chat'>,
): ExtractionAdapter {
  try {
    configuration = structuredClone(configuration);
  } catch {
    throw new Error('Serializable SDK configuration required');
  }
  const maximum = configuration.maxConcurrentProcesses ?? 1;
  if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 32)
    throw new Error('Invalid extraction concurrency');
  const imageLimits = visionImageLimits(configuration.visionImageLimits);
  if (
    configuration.observeAnswerRegions !== undefined &&
    typeof configuration.observeAnswerRegions !== 'boolean'
  )
    throw new Error('Invalid observed region configuration');
  let running = 0;
  const isolation = configuration.nativeMemoryIsolation;
  if (
    isolation !== 'host-enforced' &&
    (isolation?.enforcement !== 'advisory-host-budget' ||
      !['darwin', 'win32'].includes(process.platform) ||
      !Number.isSafeInteger(isolation.memoryLimitBytes) ||
      isolation.memoryLimitBytes < 1 ||
      isolation.memoryLimitBytes > totalmem() ||
      maximum !== 1 ||
      !visionClient)
  )
    throw new Error('Native memory isolation is required');
  for (const provider of [
    configuration.pdf,
    configuration.ocr,
    configuration.speech,
    configuration.vision,
  ]) {
    if (provider) provider.identity = providerIdentity(provider.identity);
  }
  if (
    configuration.pdf?.provider === 'auto' ||
    configuration.ocr?.identity.provider === 'auto'
  )
    throw new Error('Pin extraction providers');
  const identity = configuration.vision?.identity;
  if (visionClient) {
    if (
      !identity ||
      identity.model === 'unknown' ||
      typeof visionClient.chat !== 'function' ||
      configuration.imageMode !== 'vision' ||
      configuration.vision?.options !== undefined ||
      configuration.pdf ||
      configuration.ocr ||
      configuration.speech
    )
      throw new Error(
        'Host vision requires a pinned, photo-only configuration without SDK options',
      );
    // Pass only the projected identity and policy to the decoder. Never send
    // SDK options, unknown configuration fields or the client itself over IPC.
    configuration = {
      nativeMemoryIsolation:
        isolation === 'host-enforced'
          ? isolation
          : {
              enforcement: isolation.enforcement,
              memoryLimitBytes: isolation.memoryLimitBytes,
            },
      imageMode: 'vision',
      observeAnswerRegions: configuration.observeAnswerRegions,
      visionImageLimits: imageLimits,
      vision: { identity },
    };
  } else if (configuration.vision && !configuration.vision.options)
    throw new Error('Vision requires SDK options or a host client');
  return {
    async extract(request) {
      let latest = emptyExtraction(request);
      try {
        validateExtractionRequest(request);
      } catch (caught) {
        if (!(caught instanceof ExtractionFailure)) throw caught;
        latest.errors.push({
          category: caught.category,
          location: { kind: 'source' },
        });
        return latest;
      }
      const mime = request.evidence.mediaType
        .split(';')[0]
        .trim()
        .toLowerCase();
      const photo = visionClient && supportedPhoto(mime, request.bytes);
      if (
        mime.startsWith('video/') ||
        (visionClient &&
          !photo &&
          !['text/plain', 'text/html', 'application/json'].includes(mime))
      ) {
        latest.status = 'unsupported';
        latest.errors.push({
          category: 'unsupported_type',
          location: { kind: 'source' },
        });
        return latest;
      }
      if (request.signal?.aborted) {
        latest.errors.push({
          category: 'cancelled',
          location: { kind: 'source' },
        });
        return latest;
      }
      // Admission estimate for the child heap, input/output and two RGBA
      // rasters. Native allocation can exceed this on an advisory desktop.
      const { workerHeapMb, maxPixels, maxOutputBytes } = request.limits;
      if (
        running >= maximum ||
        (isolation !== 'host-enforced' &&
          workerHeapMb * 1024 * 1024 +
            request.bytes.byteLength +
            maxOutputBytes +
            (photo ? 8 * maxPixels : 0) >
            isolation.memoryLimitBytes)
      ) {
        latest.errors.push({ category: 'limit', location: { kind: 'source' } });
        return latest;
      }
      running++;
      return new Promise<ExtractionResult>((resolve) => {
        // A public entry can move shared code into chunks; resolve without loading it.
        const child = fork(
          join(
            dirname(
              fileURLToPath(
                import.meta.resolve('@happyvertical/smrt-ingestion/server'),
              ),
            ),
            'extraction-worker.js',
          ),
          [],
          {
            serialization: 'advanced',
            // Host credentials (including environment credentials) stay in the host.
            env: visionClient
              ? process.platform === 'win32'
                ? { SystemRoot: process.env.SystemRoot }
                : {}
              : process.env,
            stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
            execArgv: [`--max-old-space-size=${request.limits.workerHeapMb}`],
            detached: process.platform !== 'win32',
          },
        );
        let done = false;
        let dispatched = false;
        const controller = new AbortController();
        const stop = () => {
          try {
            if (process.platform !== 'win32' && child.pid)
              process.kill(-child.pid, 'SIGKILL');
            else child.kill('SIGKILL');
          } catch {
            child.kill('SIGKILL');
          }
        };
        const finish = (
          category?:
            | 'timeout'
            | 'cancelled'
            | 'unavailable'
            | 'limit'
            | 'malformed_output',
        ) => {
          if (done) return;
          done = true;
          controller.abort();
          running--;
          clearTimeout(timer);
          request.signal?.removeEventListener('abort', abort);
          stop();
          if (category) {
            latest.errors.push({ category, location: { kind: 'source' } });
            latest.status = latest.segments.length ? 'partial' : 'failed';
            latest.truncated = true;
            const { pages = 0, pageCount = 0 } = latest.usage;
            latest.omitted.push(
              pageCount > pages
                ? { kind: 'pages', startPage: pages + 1, endPage: pageCount }
                : { kind: 'source' },
            );
          }
          resolve(latest);
        };
        const abort = () => finish('cancelled');
        const timer = setTimeout(
          () => finish('timeout'),
          request.limits.timeoutMs,
        );
        request.signal?.addEventListener('abort', abort, { once: true });
        child.on('error', () => finish('unavailable'));
        child.on('exit', () => {
          if (!done) finish('unavailable');
        });
        child.on(
          'message',
          async (message: {
            kind: string;
            id?: number;
            result?: ExtractionResult;
            format?: 'png' | 'jpeg';
            data?: Buffer;
          }) => {
            if (done) return;
            if (message.kind === 'vision') {
              const { format, data } = message;
              if (
                !photo ||
                !identity ||
                !visionClient ||
                dispatched ||
                !format ||
                !Buffer.isBuffer(data) ||
                data.byteLength > imageLimits.maxEncodedBytes ||
                !matchesImage(format, data)
              )
                return finish('malformed_output');
              dispatched = true;
              try {
                await request.beforeProviderCall?.();
              } catch {
                return finish('cancelled');
              }
              if (done) return;
              try {
                const reply = await visionChat(
                  visionClient,
                  { ...request, signal: controller.signal },
                  identity,
                  format,
                  data,
                  configuration.observeAnswerRegions === true,
                );
                if (done) return;
                if (reply?.truncated || reply?.finishReason === 'length')
                  return finish('limit');
                if (
                  reply?.finishReason !== 'stop' ||
                  reply.refusal ||
                  (reply.toolCalls !== undefined &&
                    (!Array.isArray(reply.toolCalls) ||
                      reply.toolCalls.length)) ||
                  (reply.model !== undefined &&
                    reply.model !== identity.model) ||
                  typeof reply.content !== 'string' ||
                  !reply.content.trim()
                )
                  return finish('malformed_output');
                if (Buffer.byteLength(reply.content) > maxOutputBytes)
                  return finish('limit');
                child.send({ kind: 'observation', content: reply.content });
              } catch {
                finish('unavailable');
              }
              return;
            }
            if (
              message.kind === 'authorize' &&
              Number.isSafeInteger(message.id)
            ) {
              try {
                await request.beforeProviderCall?.();
                if (!done) child.send({ kind: 'authorized', id: message.id });
              } catch {
                finish('cancelled');
              }
              return;
            }
            if (
              (message.kind === 'progress' || message.kind === 'result') &&
              message.result
            ) {
              // The child is our trusted normalizer; bound serialized IPC output as well.
              if (
                Buffer.byteLength(JSON.stringify(message.result)) >
                request.limits.maxOutputBytes + 65536
              )
                return finish('limit');
              latest = message.result;
              if (message.kind === 'result') finish();
            } else finish('unavailable');
          },
        );
        const {
          signal: _signal,
          beforeProviderCall: _authorize,
          ...wireRequest
        } = request;
        child.send({ request: wireRequest, configuration }, (error) => {
          if (error) finish('unavailable');
        });
        if (request.signal?.aborted) abort();
      });
    },
  };
}

function validateAndNormalizeExtractionOutput(
  result: ExtractionResult,
  request: ExtractionRequest,
): void {
  const numeric = (value: number) => Number.isFinite(value) && value >= 0;
  const location = (
    value: ExtractionResult['segments'][number]['location'],
  ) => {
    if (!value || typeof value !== 'object') return false;
    if (value.kind === 'source') return true;
    if (value.kind === 'page')
      return Number.isSafeInteger(value.page) && value.page > 0;
    if (value.kind === 'pages')
      return (
        Number.isSafeInteger(value.startPage) &&
        value.startPage > 0 &&
        Number.isSafeInteger(value.endPage) &&
        value.endPage >= value.startPage
      );
    return (
      value.kind === 'time' &&
      numeric(value.startMs) &&
      numeric(value.endMs) &&
      value.endMs >= value.startMs
    );
  };
  if (
    !result ||
    !['complete', 'partial', 'failed', 'unsupported'].includes(result.status) ||
    result.automaticActionEligible !== false ||
    result.configurationRevision !== request.configurationRevision ||
    !result.evidence ||
    Object.entries(request.evidence).some(
      ([key, value]) =>
        result.evidence[key as keyof typeof result.evidence] !== value,
    ) ||
    typeof result.truncated !== 'boolean' ||
    !Array.isArray(result.capabilities) ||
    result.capabilities.some(
      (capability) =>
        !capability ||
        typeof capability.confidence !== 'boolean' ||
        typeof capability.boxes !== 'boolean' ||
        !['source', 'page', 'time'].includes(capability.location) ||
        !['unknown', 'reported'].includes(capability.truncation) ||
        !['unknown', 'reported'].includes(capability.usage),
    ) ||
    !result.limits ||
    Object.entries(request.limits).some(
      ([key, value]) =>
        result.limits[key as keyof typeof result.limits] !== value,
    ) ||
    (result.imagePreparations !== undefined &&
      (!Array.isArray(result.imagePreparations) ||
        result.imagePreparations.some(
          (image) =>
            image.policy !== 'vision-image-v1' ||
            !location(image.location) ||
            !['source', 'page'].includes(image.location.kind) ||
            !Number.isSafeInteger(image.sourceOrientation) ||
            image.sourceOrientation < 1 ||
            image.sourceOrientation > 8 ||
            !Number.isSafeInteger(image.maxEdge) ||
            image.maxEdge < 256 ||
            image.maxEdge > 2048 ||
            !Number.isSafeInteger(image.maxEncodedBytes) ||
            image.maxEncodedBytes < 1024 ||
            image.maxEncodedBytes > 512 * 1024 ||
            ![
              image.sourceWidth,
              image.sourceHeight,
              image.width,
              image.height,
              image.encodedBytes,
            ].every((value) => Number.isSafeInteger(value) && value > 0) ||
            image.sourceWidth * image.sourceHeight > request.limits.maxPixels ||
            image.width > image.maxEdge ||
            image.height > image.maxEdge ||
            image.encodedBytes > image.maxEncodedBytes ||
            !['jpeg', 'png'].includes(image.format) ||
            (image.format === 'png'
              ? image.quality !== null
              : ![80, 85].includes(image.quality ?? 0)),
        ))) ||
    !Array.isArray(result.segments) ||
    !Array.isArray(result.errors) ||
    !Array.isArray(result.omitted) ||
    (result.status === 'complete' &&
      (result.truncated ||
        result.errors.length > 0 ||
        result.omitted.length > 0)) ||
    result.omitted.some((value) => !location(value)) ||
    result.segments.some(
      (segment) =>
        typeof segment.text !== 'string' ||
        !location(segment.location) ||
        segment.location.kind === 'pages' ||
        (segment.provenance?.provider === 'unlimited-ocr' &&
          (segment.confidence !== null || segment.boxes !== null)) ||
        !segment.provenance ||
        [
          segment.provenance.provider,
          segment.provenance.model,
          segment.provenance.version,
        ].some((value) => typeof value !== 'string' || !value) ||
        (segment.confidence !== null &&
          (!segment.confidence ||
            !numeric(segment.confidence.value) ||
            segment.confidence.value > 1 ||
            segment.confidence.scale !== '0-1' ||
            segment.confidence.calibration !== 'unknown')) ||
        (segment.boxes !== null &&
          (!Array.isArray(segment.boxes) ||
            segment.boxes.some(
              (box) =>
                typeof box.text !== 'string' ||
                ![box.x, box.y, box.width, box.height].every(numeric),
            ))),
    ) ||
    result.errors.some(
      (error) =>
        ![
          'unsupported_type',
          'malformed_output',
          'limit',
          'timeout',
          'unavailable',
          'authentication',
          'cancelled',
          'integrity',
        ].includes(error.category) || !location(error.location),
    ) ||
    !result.usage ||
    Object.values(result.usage).some((value) => !numeric(value))
  )
    throw new Error('Invalid extraction output');
  // Structural typing permits extra host fields. Never persist them as identity.
  for (const segment of result.segments) {
    segment.provenance = providerIdentity(segment.provenance);
    const regions =
      request.evidence.mediaType.trim().toLowerCase().startsWith('image/') &&
      segment.kind === 'observation' &&
      segment.location.kind === 'source'
        ? normalizeObservedImageRegions(segment.observedRegions)
        : undefined;
    delete segment.observedRegions;
    if (regions) segment.observedRegions = regions;
  }
  if (result.imagePreparations)
    result.imagePreparations = result.imagePreparations.map((image) => ({
      policy: image.policy,
      maxEdge: image.maxEdge,
      maxEncodedBytes: image.maxEncodedBytes,
      sourceOrientation: image.sourceOrientation,
      sourceWidth: image.sourceWidth,
      sourceHeight: image.sourceHeight,
      width: image.width,
      height: image.height,
      format: image.format,
      quality: image.quality,
      encodedBytes: image.encodedBytes,
      location:
        image.location.kind === 'page'
          ? { kind: 'page', page: image.location.page }
          : { kind: 'source' },
    }));
  result.capabilities = result.capabilities.map((capability) => ({
    ...providerIdentity(capability),
    confidence: capability.confidence,
    boxes: capability.boxes,
    location: capability.location,
    truncation: capability.truncation,
    usage: capability.usage,
  }));
}

/** Current access is rechecked on read and fenced publication by the foundation.
 * The host already allocated the immutable input/config revision and lease. */
export async function extractAnalysis(
  service: IngestionService,
  lease: AnalysisLease,
  adapter: ExtractionAdapter,
  options: Pick<
    ExtractionRequest,
    'limits' | 'configurationRevision' | 'signal'
  >,
): Promise<boolean> {
  const snapshot = await service.getAnalysisInput(lease);
  const persisted = snapshot.configuration.extraction as
    | { configurationRevision?: unknown; limits?: Record<string, unknown> }
    | undefined;
  if (
    !persisted ||
    persisted.configurationRevision !== options.configurationRevision ||
    !persisted.limits ||
    Object.keys(options.limits).some(
      (key) =>
        persisted.limits?.[key] !==
        options.limits[key as keyof typeof options.limits],
    ) ||
    Object.keys(persisted.limits).length !== Object.keys(options.limits).length
  )
    throw new Error('Extraction configuration mismatch');
  const evidence = snapshot.evidence;
  const boundOptions = { ...options, limits: structuredClone(options.limits) };
  const results: ExtractionResult[] = [];
  let limited = false;
  const publication = (reserve = false): AnalysisOutput => {
    const allComplete =
      !limited &&
      results.length === evidence.length &&
      results.every((result) => result.status === 'complete');
    const firstError =
      limited || reserve
        ? 'limit'
        : results.flatMap((result) => result.errors)[0]?.category;
    return {
      status: reserve
        ? 'needs_attention'
        : allComplete
          ? 'completed'
          : results.some((result) => result.segments.length)
            ? 'partial'
            : 'needs_attention',
      provider: 'smrt-ingestion-extraction',
      model: 'none',
      version: '1',
      output: {
        configurationRevision: options.configurationRevision,
        results,
        ...(limited || reserve
          ? {
              truncated: true,
              omittedEvidenceCount: evidence.length - results.length,
            }
          : {}),
      },
      usage: {},
      ...(firstError ? { error: firstError } : {}),
    };
  };
  // Canonical persistence sorts keys but uses identical JSON value encoding/size.
  const fits = (output: AnalysisOutput) =>
    Buffer.byteLength(JSON.stringify(output)) <= snapshot.maxOutputBytes;
  const minimum: AnalysisOutput = {
    status: 'needs_attention',
    provider: 'smrt-ingestion-extraction',
    model: 'none',
    version: '1',
    output: {},
    usage: {},
    error: 'limit',
  };
  if (!fits(minimum)) return service.failAnalysis(lease, 'limit');
  if (!fits(publication(true))) return service.completeAnalysis(lease, minimum);
  for (const part of evidence) {
    await service.getAnalysisInput(lease);
    const bytes = await service.readEvidence(lease.itemId, part.id);
    await service.getAnalysisInput(lease);
    const request = { ...boundOptions, evidence: part, bytes };
    const result = await adapter.extract({
      ...request,
      evidence: { ...part },
      limits: { ...request.limits },
      bytes: bytes.slice(),
      beforeProviderCall: async () => {
        await service.getAnalysisInput(lease);
      },
    });
    validateAndNormalizeExtractionOutput(result, request);
    results.push(result);
    if (!fits(publication(true))) {
      limited = true;
      // Preserve earlier parts and the largest prefix of complete segments that fits.
      result.status = 'partial';
      result.truncated = true;
      result.errors.push({ category: 'limit', location: { kind: 'source' } });
      while (result.segments.length && !fits(publication(true))) {
        const removed = result.segments.pop();
        if (removed) result.omitted.push(removed.location);
      }
      // Diagnostics are indivisible: omit this result rather than erase known gaps.
      if (!fits(publication(true))) results.pop();
    }
    // Revalidation after an external call prevents returning/publishing revoked evidence.
    await service.getAnalysisInput(lease);
    if (limited || options.signal?.aborted) break;
  }
  return service.completeAnalysis(lease, publication());
}

/**
 * A split's page groups failed the group check (empty, unknown or repeated
 * page, unordered). Generated splits that fail it are dropped (#4288); the
 * message is a fixed phrase, never page numbers.
 */
export class SplitGroupError extends Error {}
/** Side-effect-free, versioned split proposal. Original evidence is not replaced. */
export function proposeDocumentSplits(
  result: ExtractionResult,
  revision: number,
  groups: number[][],
) {
  if (!Number.isSafeInteger(revision) || revision < 1 || !groups.length)
    throw new Error('Invalid split revision');
  const available = new Set(
    result.segments.flatMap((segment) =>
      segment.location.kind === 'page' ? [segment.location.page] : [],
    ),
  );
  const seen = new Set<number>();
  for (const group of groups) {
    if (!group.length) throw new SplitGroupError('Empty split');
    for (const page of group) {
      if (!Number.isSafeInteger(page) || !available.has(page) || seen.has(page))
        throw new SplitGroupError('Invalid split page');
      seen.add(page);
    }
    if (group.some((page, index) => index > 0 && page <= group[index - 1]))
      throw new SplitGroupError('Unordered split');
  }
  const proposal = {
    revision,
    evidenceId: result.evidence.id,
    inputHash: result.evidence.contentHash,
    configurationRevision: result.configurationRevision,
    groups: groups.map((pages) => ({ pages: [...pages] })),
    status: 'proposed' as const,
  };
  return {
    ...proposal,
    digest: createHash('sha256').update(JSON.stringify(proposal)).digest('hex'),
  };
}
