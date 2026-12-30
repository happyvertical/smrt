import { LocalProfileError } from './local-contract.js';
import { MAX_ARTIFACT_BYTES } from './local-recovery.js';

const MAX_ENCRYPTED_BYTES = MAX_ARTIFACT_BYTES + 2 * 1024 * 1024;
const kdf = { passes: 3, parallelism: 4, memoryExponent: 16 };

export function assertBackupPassphrase(passphrase: string) {
  if (
    typeof passphrase !== 'string' ||
    passphrase.trim().length < 8 ||
    passphrase.length > 256
  ) {
    throw new LocalProfileError('invalid-passphrase');
  }
}

async function boundedBlob(
  stream: Pick<ReadableStream<Uint8Array>, 'getReader'>,
  limit: number,
) {
  const reader = stream.getReader();
  const parts: Blob[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new LocalProfileError('limit-exceeded');
      parts.push(new Blob([Uint8Array.from(value)]));
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  return new Blob(parts, { type: 'application/octet-stream' });
}

export async function protectRecoveryArtifact(
  artifact: Blob,
  passphrase: string,
): Promise<Blob> {
  assertBackupPassphrase(passphrase);
  if (artifact.size > MAX_ARTIFACT_BYTES)
    throw new LocalProfileError('limit-exceeded');
  try {
    const { createMessage, encrypt, enums } = await import('openpgp');
    const message = await createMessage({ binary: artifact.stream() });
    const protectedStream = await encrypt({
      message,
      passwords: [passphrase],
      format: 'binary',
      config: {
        aeadProtect: true,
        preferredAEADAlgorithm: enums.aead.gcm,
        preferredSymmetricAlgorithm: enums.symmetric.aes256,
        preferredCompressionAlgorithm: enums.compression.uncompressed,
        s2kType: enums.s2k.argon2,
        s2kArgon2Params: kdf,
      },
    });
    return await boundedBlob(protectedStream, MAX_ENCRYPTED_BYTES);
  } catch (error) {
    if (error instanceof LocalProfileError) throw error;
    throw new LocalProfileError('protection-failed');
  }
}

export async function unprotectRecoveryArtifact(
  artifact: Blob,
  passphrase: string,
): Promise<Blob> {
  assertBackupPassphrase(passphrase);
  if (!(artifact instanceof Blob))
    throw new LocalProfileError('invalid-recovery');
  if (artifact.size > MAX_ENCRYPTED_BYTES)
    throw new LocalProfileError('limit-exceeded');
  try {
    const { decrypt, readMessage } = await import('openpgp');
    const message = await readMessage({ binaryMessage: artifact.stream() });
    const { data } = await decrypt({
      message,
      passwords: [passphrase],
      format: 'binary',
      config: {
        allowUnauthenticatedMessages: false,
        allowUnauthenticatedStream: false,
        maxArgon2MemoryExponent: kdf.memoryExponent,
        maxDecompressedMessageSize: MAX_ARTIFACT_BYTES,
      },
    });
    // Consume the authenticated stream in full before making its contents
    // available to the manifest parser or any destination writes.
    return await boundedBlob(data, MAX_ARTIFACT_BYTES);
  } catch (error) {
    if (error instanceof LocalProfileError) throw error;
    throw new LocalProfileError('invalid-recovery');
  }
}
