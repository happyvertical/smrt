import { FIRST_UID, LAST_UID } from './limits.ts';

export class UidsExhausted extends Error {
  constructor() {
    super('every child uid has been used');
    this.name = 'UidsExhausted';
  }
}

/**
 * Hands out each uid of a range once, in order. Nothing is ever given back: a
 * uid is used by one child in the supervisor's life, so a process that
 * outlives its child can never share a uid with a later one.
 */
export class UidRange {
  private nextUid: number;
  readonly first: number;
  readonly last: number;

  constructor(first: number = FIRST_UID, last: number = LAST_UID) {
    if (
      !Number.isInteger(first) ||
      !Number.isInteger(last) ||
      first < 1000 ||
      last < first
    )
      throw new RangeError('not a usable uid range');
    this.first = first;
    this.last = last;
    this.nextUid = first;
  }

  next(): number {
    if (this.nextUid > this.last) throw new UidsExhausted();
    return this.nextUid++;
  }

  has(uid: number): boolean {
    return uid >= this.first && uid <= this.last;
  }
}
