// The bytes between the supervisor and one child. Request: one kind byte, a
// big-endian u32 length, the body. Reply: a u32 length, the body. The
// supervisor only counts these bytes; it never reads what they say.
import { MAX_REPLY_BYTES, RUN_PATH, type RunnerPath } from './wire.ts';

/** The one byte a child writes once its sandbox is warm. */
export const READY = 0x52;
export const KIND_RUN = 0x01;
export const KIND_CHECK = 0x02;

export function requestHead(path: RunnerPath, length: number): Buffer {
  const head = Buffer.alloc(5);
  head[0] = path === RUN_PATH ? KIND_RUN : KIND_CHECK;
  head.writeUInt32BE(length, 1);
  return head;
}

export function replyHead(length: number): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(length);
  return head;
}

/**
 * Collects exactly one reply frame. A length of 0 or over the limit, or one
 * byte past the end, makes it `bad`, and it stays bad.
 */
export class ReplyFrame {
  state: 'more' | 'done' | 'bad' = 'more';
  private readonly head = Buffer.alloc(4);
  private headBytes = 0;
  private expected = 0;
  private received = 0;
  private parts: Buffer[] = [];

  push(chunk: Buffer): this {
    if (!chunk.length || this.state === 'bad') return this;
    if (this.state === 'done') return this.fail();
    let rest = chunk;
    if (this.headBytes < 4) {
      const n = Math.min(4 - this.headBytes, rest.length);
      rest.copy(this.head, this.headBytes, 0, n);
      this.headBytes += n;
      rest = rest.subarray(n);
      if (this.headBytes < 4) return this;
      this.expected = this.head.readUInt32BE();
      if (this.expected < 1 || this.expected > MAX_REPLY_BYTES)
        return this.fail();
    }
    this.received += rest.length;
    if (this.received > this.expected) return this.fail();
    if (rest.length) this.parts.push(rest);
    if (this.received === this.expected) this.state = 'done';
    return this;
  }

  /** The reply's bytes; only when `done`. */
  body(): Buffer[] {
    if (this.state !== 'done') throw new Error('the reply is not complete');
    return this.parts;
  }

  private fail(): this {
    this.state = 'bad';
    this.parts = [];
    return this;
  }
}
